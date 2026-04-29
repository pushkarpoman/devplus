/**
 * workers/analysisWorker.js
 *
 * BullMQ background worker — full async analysis pipeline.
 *
 * ENHANCED features:
 *   - Structured error handling: GitHub rate-limit vs not-found vs transient
 *   - Stores error_message on failure so UI can surface it
 *   - Persists score_explanation JSONB for each score type
 *   - Appends a row to health_score_history after each successful run
 *   - INSERT … ON CONFLICT DO UPDATE for analysis_results (idempotent re-runs)
 *   - Invalidates GitHub API cache on re-analysis jobs
 *   - Granular progress reporting (10 → 25 → 50 → 70 → 85 → 95 → 100)
 *
 * DATA FLOW:
 *   Queue job received
 *     → status = 'processing'
 *     → [optional] invalidate GitHub cache if forceRefresh flag
 *     → GitHub API (retry-backed): repoInfo, commits, contributors, fileTree
 *     → MetricsEngine  → raw metrics
 *     → RiskEngine     → health_score + risk_flags + score_explanation
 *     → DevOpsAnalyzer → devops_score + suggestions + score_explanation
 *     → QAAnalyzer     → qa_score + untested_modules + score_explanation
 *     → AIInsights     → human-readable insights + summary
 *     → DB upsert: repositories, commits, contributors, file_metrics, analysis_results
 *     → DB insert: health_score_history
 *     → status = 'completed'
 *     → invalidate result cache
 */
require('dotenv').config();
const { Worker } = require('bullmq');
const { createConnection } = require('../config/redis');
const { query } = require('../config/db');
const { invalidate } = require('../config/redis');
const githubService = require('../services/githubService');
const metricsEngine = require('../services/metricsEngine');
const riskEngine    = require('../services/riskEngine');
const devopsAnalyzer = require('../services/devopsAnalyzer');
const qaAnalyzer    = require('../services/qaAnalyzer');
const aiInsights    = require('../services/aiInsights');
const logger        = require('../utils/logger');

const worker = new Worker(
  'repo-analysis',
  async (job) => {
    const { repoId, owner, repo, userId, forceRefresh = false } = job.data;
    logger.info(`[Worker] Starting analysis for ${owner}/${repo} (job: ${job.id}, forceRefresh: ${forceRefresh})`);

    // ── 1. Mark processing ─────────────────────────────────────────────────
    await query(
      "UPDATE repositories SET status = 'processing', last_error = NULL, updated_at = NOW() WHERE id = $1",
      [repoId]
    );
    await job.updateProgress(10);

    try {
      // ── 2. Optionally invalidate GitHub cache (re-analysis) ───────────────
      if (forceRefresh) {
        await githubService.invalidateCache(owner, repo);
        logger.info(`[Worker] GitHub cache cleared for ${owner}/${repo}`);
      }

      // ── 3. Fetch data from GitHub (with retry + caching) ──────────────────
      let repoInfo, commits, contributors, fileTree;
      try {
        [repoInfo, commits, contributors, fileTree] = await Promise.all([
          githubService.getRepoInfo(owner, repo),
          githubService.getCommits(owner, repo),
          githubService.getContributors(owner, repo),
          githubService.getFileTree(owner, repo),
        ]);
      } catch (err) {
        // Surface specific GitHub errors back to the caller
        const msg = err.name === 'GitHubRateLimitError'
          ? `GitHub rate limit hit. ${err.message}`
          : err.name === 'GitHubNotFoundError'
            ? `Repository not found or is private.`
            : `GitHub API error: ${err.message}`;

        await query(
          "UPDATE repositories SET status = 'failed', last_error = $1, updated_at = NOW() WHERE id = $2",
          [msg, repoId]
        );
        throw new Error(msg);
      }

      logger.info(
        `[Worker] Fetched: ${commits.length} commits, ` +
        `${contributors.length} contributors, ${fileTree.length} files`
      );
      await job.updateProgress(25);

      // ── 4. Update repo metadata ────────────────────────────────────────────
      await query(
        `UPDATE repositories SET
          description = $1, language = $2, stars = $3, forks = $4,
          open_issues = $5, default_branch = $6, github_created = $7,
          github_updated = $8, updated_at = NOW()
         WHERE id = $9`,
        [
          repoInfo.description, repoInfo.language, repoInfo.stars, repoInfo.forks,
          repoInfo.open_issues, repoInfo.default_branch, repoInfo.github_created,
          repoInfo.github_updated, repoId,
        ]
      );

      // ── 5. Store commits (batch upsert) ────────────────────────────────────
      for (const c of commits) {
        await query(
          `INSERT INTO commits (repo_id, sha, message, author_name, author_email, author_login, committed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (repo_id, sha) DO NOTHING`,
          [repoId, c.sha, c.message, c.author_name, c.author_email, c.author_login, c.committed_at]
        ).catch(() => {});
      }

      // ── 6. Store contributors ──────────────────────────────────────────────
      for (const c of contributors) {
        await query(
          `INSERT INTO contributors (repo_id, login, avatar_url, profile_url, commit_count)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (repo_id, login)
           DO UPDATE SET commit_count = EXCLUDED.commit_count, avatar_url = EXCLUDED.avatar_url`,
          [repoId, c.login, c.avatar_url, c.profile_url, c.commit_count]
        ).catch(() => {});
      }

      await job.updateProgress(50);

      // ── 7. Run analysis engines ────────────────────────────────────────────
      const fileMetrics    = metricsEngine.computeFileMetrics(fileTree, commits);
      const metrics        = metricsEngine.compute({ commits, contributors, files: fileTree });
      const risk           = riskEngine.analyze({ repoInfo, metrics, fileMetrics });
      const devops         = devopsAnalyzer.analyze(fileTree);
      const qa             = qaAnalyzer.analyze(fileTree);
      const { insights, summary } = aiInsights.generate({
        repoInfo, metrics, riskAnalysis: risk, devopsAnalysis: devops, qaAnalysis: qa,
      });

      logger.info(
        `[Worker] Scores — Health: ${risk.health_score}, ` +
        `DevOps: ${devops.devops_score}, QA: ${qa.qa_score}`
      );
      await job.updateProgress(70);

      // ── 8. Store file metrics ──────────────────────────────────────────────
      const enrichedFiles = risk.enriched_files || fileMetrics;
      for (const f of enrichedFiles.slice(0, 500)) {
        await query(
          `INSERT INTO file_metrics (repo_id, file_path, file_type, change_count, is_test_file, risk_level)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (repo_id, file_path)
           DO UPDATE SET change_count = EXCLUDED.change_count, risk_level = EXCLUDED.risk_level`,
          [repoId, f.path, f.extension || 'unknown', f.change_count, f.is_test_file, f.risk_level || 'low']
        ).catch(() => {});
      }

      await job.updateProgress(85);

      // ── 9. Upsert analysis result (idempotent for re-runs) ─────────────────
      await query(
        `INSERT INTO analysis_results (
          repo_id, health_score, devops_score, qa_score, activity_score,
          total_commits, total_contributors, active_contributors, avg_commits_per_week,
          total_files, test_files_count, test_coverage_estimate,
          high_risk_files, risk_level, risk_flags,
          has_dockerfile, has_cicd, has_env_config, has_readme, has_license, has_gitignore,
          devops_suggestions, ai_insights, summary,
          daily_commits, weekly_commits, contributor_breakdown,
          risk_score_explanation, devops_score_explanation, qa_score_explanation
        ) VALUES (
          $1,$2,$3,$4,$5,
          $6,$7,$8,$9,
          $10,$11,$12,
          $13,$14,$15,
          $16,$17,$18,$19,$20,$21,
          $22,$23,$24,
          $25,$26,$27,
          $28,$29,$30
        )
        ON CONFLICT (repo_id) DO UPDATE SET
          health_score           = EXCLUDED.health_score,
          devops_score           = EXCLUDED.devops_score,
          qa_score               = EXCLUDED.qa_score,
          activity_score         = EXCLUDED.activity_score,
          total_commits          = EXCLUDED.total_commits,
          total_contributors     = EXCLUDED.total_contributors,
          active_contributors    = EXCLUDED.active_contributors,
          avg_commits_per_week   = EXCLUDED.avg_commits_per_week,
          total_files            = EXCLUDED.total_files,
          test_files_count       = EXCLUDED.test_files_count,
          test_coverage_estimate = EXCLUDED.test_coverage_estimate,
          high_risk_files        = EXCLUDED.high_risk_files,
          risk_level             = EXCLUDED.risk_level,
          risk_flags             = EXCLUDED.risk_flags,
          has_dockerfile         = EXCLUDED.has_dockerfile,
          has_cicd               = EXCLUDED.has_cicd,
          has_env_config         = EXCLUDED.has_env_config,
          has_readme             = EXCLUDED.has_readme,
          has_license            = EXCLUDED.has_license,
          has_gitignore          = EXCLUDED.has_gitignore,
          devops_suggestions     = EXCLUDED.devops_suggestions,
          ai_insights            = EXCLUDED.ai_insights,
          summary                = EXCLUDED.summary,
          daily_commits          = EXCLUDED.daily_commits,
          weekly_commits         = EXCLUDED.weekly_commits,
          contributor_breakdown  = EXCLUDED.contributor_breakdown,
          risk_score_explanation  = EXCLUDED.risk_score_explanation,
          devops_score_explanation = EXCLUDED.devops_score_explanation,
          qa_score_explanation    = EXCLUDED.qa_score_explanation,
          analyzed_at            = NOW()`,
        [
          repoId, risk.health_score, devops.devops_score, qa.qa_score, risk.activity_score,
          metrics.total_commits, metrics.total_contributors, metrics.active_contributors, metrics.avg_commits_per_week,
          metrics.total_files, qa.test_files_count, qa.test_coverage_estimate,
          risk.high_risk_files, risk.risk_level, JSON.stringify(risk.risk_flags),
          devops.has_dockerfile, devops.has_cicd, devops.has_env_config,
          devops.has_readme, devops.has_license, devops.has_gitignore,
          JSON.stringify(devops.devops_suggestions), JSON.stringify(insights), summary,
          JSON.stringify(metrics.daily_commits), JSON.stringify(metrics.weekly_commits_map),
          JSON.stringify(metrics.contributor_breakdown),
          JSON.stringify(risk.score_explanation  || {}),
          JSON.stringify(devops.score_explanation || {}),
          JSON.stringify(qa.score_explanation    || {}),
        ]
      );

      // ── 10. Append health history row ──────────────────────────────────────
      await query(
        `INSERT INTO health_score_history
           (repo_id, health_score, devops_score, qa_score, activity_score, total_commits)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          repoId, risk.health_score, devops.devops_score,
          qa.qa_score, risk.activity_score, metrics.total_commits,
        ]
      ).catch((err) => logger.warn('[Worker] History insert failed:', err.message));

      await job.updateProgress(95);

      // ── 11. Mark completed + invalidate result cache ───────────────────────
      await query(
        "UPDATE repositories SET status = 'completed', last_analyzed = NOW(), last_error = NULL WHERE id = $1",
        [repoId]
      );

      await invalidate(`repo:${repoId}*`);
      await invalidate(`repos:user:${userId}*`);

      await job.updateProgress(100);
      logger.info(`[Worker] ✅ Analysis complete for ${owner}/${repo} — health: ${risk.health_score}`);

      return { success: true, repoId, healthScore: risk.health_score };

    } catch (err) {
      // Catch-all: record error if not already set
      logger.error(`[Worker] ❌ Analysis failed for ${owner}/${repo}: ${err.message}`);
      await query(
        "UPDATE repositories SET status = 'failed', last_error = $1, updated_at = NOW() WHERE id = $2",
        [err.message || 'Unknown error', repoId]
      ).catch(() => {});
      throw err;
    }
  },
  {
    connection:  createConnection(),
    concurrency: 3,
  }
);

worker.on('completed', (job, result) => {
  logger.info(`[Worker] Job ${job.id} done. Health score: ${result?.healthScore}`);
});

worker.on('failed', (job, err) => {
  logger.error(`[Worker] Job ${job?.id} failed: ${err.message}`);
});

worker.on('progress', (job, progress) => {
  logger.debug(`[Worker] Job ${job.id} progress: ${progress}%`);
});

logger.info('✅ DevPulse Analysis Worker started (enhanced)');
module.exports = worker;
