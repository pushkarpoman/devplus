/**
 * services/riskEngine.js
 *
 * Rule-based risk and health scoring engine.
 * ENHANCED: now returns full explainability breakdown alongside scores.
 *
 * DATA FLOW:
 *   Worker → riskEngine.analyze({ repoInfo, metrics, fileMetrics })
 *          → apply weighted rules → compute health_score (0–100)
 *          → scoreExplainer.explainRisk() → breakdown with per-factor impact
 *          → return { health_score, risk_level, risk_flags, score_explanation, ... }
 */
const logger = require('../utils/logger');
const { explainRisk } = require('../utils/scoreExplainer');

class RiskAnalysisEngine {
  analyze({ repoInfo, metrics, fileMetrics }) {
    logger.info('Running risk analysis engine...');

    const flags = [];
    let score   = 100;

    // ── 1. Activity Checks ──────────────────────────────────────────────────
    const daysSinceLastCommit = repoInfo.github_updated
      ? Math.floor((Date.now() - new Date(repoInfo.github_updated)) / 86400000)
      : 999;

    if (daysSinceLastCommit > 365) {
      score -= 25;
      flags.push({
        type: 'INACTIVE_PROJECT', severity: 'critical',
        message: 'No commits in over a year — project may be abandoned.',
        detail: `${daysSinceLastCommit} days since last commit. Projects inactive >365 days score -25.`,
      });
    } else if (daysSinceLastCommit > 90) {
      score -= 15;
      flags.push({
        type: 'LOW_ACTIVITY', severity: 'high',
        message: `Last commit was ${daysSinceLastCommit} days ago. Project activity is low.`,
        detail: 'Projects inactive 90–365 days score -15.',
      });
    } else if (daysSinceLastCommit > 30) {
      score -= 5;
      flags.push({
        type: 'MODERATE_INACTIVITY', severity: 'medium',
        message: `Last commit was ${daysSinceLastCommit} days ago.`,
        detail: 'Projects inactive 30–90 days score -5.',
      });
    }

    // ── 2. Contributor Checks ───────────────────────────────────────────────
    if (metrics.total_contributors === 1) {
      score -= 15;
      flags.push({
        type: 'BUS_FACTOR', severity: 'high',
        message: 'Single contributor — high bus factor risk. Project depends on one person.',
        detail: 'Single-contributor projects lose 15 points due to knowledge concentration risk.',
      });
    } else if (metrics.total_contributors < 3) {
      score -= 8;
      flags.push({
        type: 'LOW_CONTRIBUTORS', severity: 'medium',
        message: `Only ${metrics.total_contributors} contributors. Consider broadening participation.`,
        detail: '<3 contributors score -8.',
      });
    }

    if (metrics.active_contributors === 0) {
      score -= 10;
      flags.push({
        type: 'NO_ACTIVE_CONTRIBUTORS', severity: 'high',
        message: 'No contributors active in the last 30 days.',
        detail: 'Zero 30-day active contributors score -10.',
      });
    }

    // ── 3. Commit Volume Checks ─────────────────────────────────────────────
    if (metrics.total_commits < 10) {
      score -= 10;
      flags.push({
        type: 'VERY_FEW_COMMITS', severity: 'medium',
        message: 'Very few commits — project may be early-stage or under-maintained.',
        detail: '<10 total commits score -10.',
      });
    }

    if (metrics.avg_commits_per_week < 0.5 && metrics.total_commits > 20) {
      score -= 8;
      flags.push({
        type: 'LOW_COMMIT_FREQUENCY', severity: 'medium',
        message: `Low commit frequency (${metrics.avg_commits_per_week} commits/week avg).`,
        detail: '<0.5 commits/week average (for repos with >20 commits total) score -8.',
      });
    }

    // ── 4. High-Risk Files ──────────────────────────────────────────────────
    const highChangeThreshold = Math.max(metrics.avg_commits_per_file * 3, 5);
    const highRiskFiles = fileMetrics.filter(
      (f) => !f.is_test_file && f.change_count >= highChangeThreshold
    );

    if (highRiskFiles.length > 0) {
      const deduction = Math.min(highRiskFiles.length * 3, 15);
      score -= deduction;
      flags.push({
        type: 'HIGH_CHURN_FILES', severity: 'high',
        message: `${highRiskFiles.length} file(s) have very high change frequency — possible instability.`,
        detail: `Threshold: ${Math.round(highChangeThreshold)} changes. Each high-churn file scores -3 (max -15). Deducted: -${deduction}.`,
        files: highRiskFiles.slice(0, 5).map((f) => f.path),
        threshold: Math.round(highChangeThreshold),
      });
    }

    // ── 5. Large Repo Without Docs ──────────────────────────────────────────
    if (metrics.total_files > 100 && !repoInfo.has_readme) {
      score -= 5;
      flags.push({
        type: 'MISSING_README', severity: 'medium',
        message: 'Large repository with no README — poor documentation.',
        detail: 'Repos with >100 files and no README score -5.',
      });
    }

    // ── 6. Open Issues ──────────────────────────────────────────────────────
    if (repoInfo.open_issues > 100) {
      score -= 10;
      flags.push({
        type: 'HIGH_ISSUE_COUNT', severity: 'high',
        message: `${repoInfo.open_issues} open issues — potential maintenance backlog.`,
        detail: '>100 open issues score -10.',
      });
    } else if (repoInfo.open_issues > 30) {
      score -= 4;
      flags.push({
        type: 'MODERATE_ISSUE_COUNT', severity: 'medium',
        message: `${repoInfo.open_issues} open issues need attention.`,
        detail: '30–100 open issues score -4.',
      });
    }

    score = Math.max(0, Math.min(100, score));
    const riskLevel = score >= 75 ? 'low' : score >= 50 ? 'medium' : score >= 25 ? 'high' : 'critical';

    const enrichedFiles = fileMetrics.map((f) => ({
      ...f,
      risk_level: f.change_count >= highChangeThreshold ? 'high'
        : f.change_count >= highChangeThreshold * 0.5 ? 'medium' : 'low',
    }));

    const activityScore = this._calcActivityScore(metrics, daysSinceLastCommit);

    // ── Explainability ──────────────────────────────────────────────────────
    const scoreExplanation = explainRisk({
      repoInfo, metrics, fileMetrics,
      riskResult: { health_score: score, high_risk_files: highRiskFiles.length },
    });

    return {
      health_score:      parseFloat(score.toFixed(2)),
      risk_level:        riskLevel,
      risk_flags:        flags,
      high_risk_files:   highRiskFiles.length,
      enriched_files:    enrichedFiles,
      activity_score:    activityScore,
      score_explanation: scoreExplanation,  // ← NEW: full explainability
    };
  }

  _calcActivityScore(metrics, daysSinceLastCommit) {
    let s = 100;
    if (daysSinceLastCommit > 90)  s -= 30;
    else if (daysSinceLastCommit > 30) s -= 15;
    if (metrics.avg_commits_per_week < 1) s -= 20;
    if (metrics.active_contributors === 0) s -= 20;
    return Math.max(0, Math.min(100, s));
  }
}

module.exports = new RiskAnalysisEngine();
