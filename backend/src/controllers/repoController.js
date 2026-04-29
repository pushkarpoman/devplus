/**
 * controllers/repoController.js
 *
 * Request handling for repository CRUD and analysis triggering.
 * ENHANCED:
 *   - Re-analysis passes forceRefresh=true → clears GitHub cache
 *   - Auto-staleness check: if last_analyzed >24h, auto-queue re-analysis
 *   - GET /repos/:id includes score explanations + error state
 *   - GET /repos/:id/history → health score trend data (Wow Feature C)
 *   - Error messages surfaced to client from last_error column
 *
 * DATA FLOW:
 *   POST /repos         → validate URL → GitHub verify → INSERT → queue job
 *   GET  /repos/:id     → DB fetch (repo + analysis + contributors + files)
 *                       → staleness check → optional auto-requeue
 *                       → return full analysis including score explanations
 *   GET  /repos/:id/history → health_score_history ordered by recorded_at
 *   POST /repos/:id/analyze → forceRefresh=true → invalidate cache → queue
 */
const { validationResult } = require('express-validator');
const { query } = require('../config/db');
const { analysisQueue, getOrSet, invalidate } = require('../config/redis');
const githubService = require('../services/githubService');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 24 hours

// ─── POST /api/repos ──────────────────────────────────────────────────────────
const addRepository = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ success: false, errors: errors.array() });
    }

    const { github_url } = req.body;
    let owner, repo;
    try {
      ({ owner, repo } = githubService.parseRepoUrl(github_url));
    } catch {
      throw new AppError('Invalid GitHub URL. Expected: https://github.com/owner/repo', 400);
    }
    const full_name = `${owner}/${repo}`;

    // Check duplicate
    const existing = await query(
      'SELECT id, status FROM repositories WHERE user_id = $1 AND full_name = $2',
      [req.user.id, full_name]
    );
    if (existing.rows.length) {
      const ex = existing.rows[0];
      if (ex.status === 'completed' || ex.status === 'processing') {
        return res.status(409).json({
          success: false,
          error:   `Repository already ${ex.status}. Use re-analyze to refresh.`,
          repoId:  ex.id,
        });
      }
    }

    // Verify repo on GitHub
    let repoInfo;
    try {
      repoInfo = await githubService.getRepoInfo(owner, repo);
    } catch (err) {
      if (err.name === 'GitHubNotFoundError') throw new AppError(err.message, 404);
      if (err.name === 'GitHubRateLimitError') throw new AppError(err.message, 429);
      throw new AppError(`Could not reach GitHub: ${err.message}`, 502);
    }

    const { rows } = await query(
      `INSERT INTO repositories
         (user_id, github_url, owner, name, full_name, description, language,
          stars, forks, open_issues, default_branch, is_private)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (user_id, full_name)
       DO UPDATE SET status = 'pending', last_error = NULL, updated_at = NOW()
       RETURNING *`,
      [
        req.user.id, github_url, owner, repo, full_name,
        repoInfo.description, repoInfo.language, repoInfo.stars,
        repoInfo.forks, repoInfo.open_issues, repoInfo.default_branch, repoInfo.is_private,
      ]
    );

    const repoRecord = rows[0];
    const job = await analysisQueue.add('analyze', {
      repoId: repoRecord.id, owner, repo,
      userId: req.user.id, forceRefresh: false,
    });

    logger.info(`Queued analysis job ${job.id} for ${full_name}`);
    res.status(201).json({
      success: true,
      message: 'Repository added. Analysis started in background.',
      repo:    repoRecord,
      jobId:   job.id,
    });
  } catch (err) { next(err); }
};

// ─── GET /api/repos ───────────────────────────────────────────────────────────
const listRepositories = async (req, res, next) => {
  try {
    const cacheKey = `repos:user:${req.user.id}`;
    const data = await getOrSet(cacheKey, async () => {
      const { rows } = await query(
        `SELECT r.*,
                ar.health_score, ar.devops_score, ar.qa_score,
                ar.activity_score, ar.risk_level, ar.analyzed_at
         FROM repositories r
         LEFT JOIN analysis_results ar ON ar.repo_id = r.id
         WHERE r.user_id = $1
         ORDER BY r.created_at DESC`,
        [req.user.id]
      );
      return rows;
    }, 60); // 60s cache for list

    res.json({ success: true, repos: data });
  } catch (err) { next(err); }
};

// ─── GET /api/repos/:id ───────────────────────────────────────────────────────
const getRepository = async (req, res, next) => {
  try {
    const { id } = req.params;
    const cacheKey = `repo:${id}:full`;

    const data = await getOrSet(cacheKey, async () => {
      const repoRes = await query(
        'SELECT * FROM repositories WHERE id = $1 AND user_id = $2',
        [id, req.user.id]
      );
      if (!repoRes.rows.length) throw new AppError('Repository not found', 404);
      const repo = repoRes.rows[0];

      const [analysisRes, contributorsRes, fileMetricsRes] = await Promise.all([
        query(
          `SELECT * FROM analysis_results WHERE repo_id = $1
           ORDER BY analyzed_at DESC LIMIT 1`,
          [id]
        ),
        query(
          'SELECT * FROM contributors WHERE repo_id = $1 ORDER BY commit_count DESC LIMIT 20',
          [id]
        ),
        query(
          'SELECT * FROM file_metrics WHERE repo_id = $1 ORDER BY change_count DESC LIMIT 50',
          [id]
        ),
      ]);

      return {
        repo,
        analysis:     analysisRes.rows[0] || null,
        contributors: contributorsRes.rows,
        file_metrics: fileMetricsRes.rows,
      };
    }, 120); // 2 min cache

    // ── Staleness check: auto-requeue if >24h old and completed ────────────
    const { repo, analysis } = data;
    if (
      repo.status === 'completed' &&
      analysis?.analyzed_at &&
      Date.now() - new Date(analysis.analyzed_at).getTime() > STALE_THRESHOLD_MS
    ) {
      logger.info(`[RepoController] Auto-requeue stale analysis for ${repo.full_name}`);
      await query(
        "UPDATE repositories SET status = 'pending' WHERE id = $1",
        [id]
      );
      await analysisQueue.add('analyze', {
        repoId: repo.id, owner: repo.owner, repo: repo.name,
        userId: req.user.id, forceRefresh: true,
      });
      data.repo = { ...data.repo, status: 'pending' };
      data.stale_requeued = true;
    }

    res.json({ success: true, ...data });
  } catch (err) { next(err); }
};

// ─── POST /api/repos/:id/analyze ─────────────────────────────────────────────
const reanalyzeRepository = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows } = await query(
      'SELECT * FROM repositories WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (!rows.length) throw new AppError('Repository not found', 404);
    const repo = rows[0];

    if (repo.status === 'processing') {
      return res.status(409).json({
        success: false,
        error:   'Analysis already in progress. Please wait.',
      });
    }

    await query(
      "UPDATE repositories SET status = 'pending', last_error = NULL WHERE id = $1",
      [id]
    );

    // Invalidate result cache (GitHub cache cleared by worker via forceRefresh)
    await invalidate(`repo:${id}*`);
    await invalidate(`repos:user:${req.user.id}*`);

    const job = await analysisQueue.add('analyze', {
      repoId: repo.id, owner: repo.owner, repo: repo.name,
      userId: req.user.id, forceRefresh: true,  // ← clears GitHub cache
    });

    logger.info(`Re-analysis queued: job ${job.id} for ${repo.full_name}`);
    res.json({
      success: true,
      message: 'Re-analysis started. GitHub cache cleared for fresh data.',
      jobId:   job.id,
    });
  } catch (err) { next(err); }
};

// ─── DELETE /api/repos/:id ────────────────────────────────────────────────────
const deleteRepository = async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await query(
      'DELETE FROM repositories WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, req.user.id]
    );
    if (!result.rows.length) throw new AppError('Repository not found', 404);
    await invalidate(`repo:${id}*`);
    await invalidate(`repos:user:${req.user.id}*`);
    res.json({ success: true, message: 'Repository deleted' });
  } catch (err) { next(err); }
};

// ─── GET /api/repos/:id/status ────────────────────────────────────────────────
const getAnalysisStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows } = await query(
      'SELECT status, last_analyzed, last_error FROM repositories WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (!rows.length) throw new AppError('Repository not found', 404);
    res.json({ success: true, ...rows[0] });
  } catch (err) { next(err); }
};

// ─── GET /api/repos/:id/history ── WOW FEATURE C: Health Score Trend ──────────
const getHealthHistory = async (req, res, next) => {
  try {
    const { id } = req.params;

    // Verify ownership
    const ownerCheck = await query(
      'SELECT id FROM repositories WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (!ownerCheck.rows.length) throw new AppError('Repository not found', 404);

    const cacheKey = `repo:${id}:history`;
    const data = await getOrSet(cacheKey, async () => {
      const { rows } = await query(
        `SELECT health_score, devops_score, qa_score, activity_score,
                total_commits, recorded_at
         FROM health_score_history
         WHERE repo_id = $1
         ORDER BY recorded_at ASC
         LIMIT 50`,
        [id]
      );
      return rows;
    }, 300); // 5 min cache

    res.json({ success: true, history: data });
  } catch (err) { next(err); }
};

module.exports = {
  addRepository,
  listRepositories,
  getRepository,
  reanalyzeRepository,
  deleteRepository,
  getAnalysisStatus,
  getHealthHistory,
};
