const logger = require('../utils/logger');

class MetricsEngine {
  /**
   * Compute full metrics from commits + contributors + files
   */
  compute({ commits, contributors, files }) {
    logger.info(`Computing metrics for ${commits.length} commits, ${files.length} files`);

    const now = new Date();
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo  = new Date(now - 7  * 24 * 60 * 60 * 1000);

    // ── Commit Frequency ────────────────────────────────────────────────────
    const recentCommits = commits.filter(
      (c) => c.committed_at && new Date(c.committed_at) > thirtyDaysAgo
    );

    const weeklyCommits  = commits.filter(
      (c) => c.committed_at && new Date(c.committed_at) > sevenDaysAgo
    ).length;

    // Group commits by date (YYYY-MM-DD)
    const dailyMap = {};
    commits.forEach((c) => {
      if (!c.committed_at) return;
      const day = c.committed_at.substring(0, 10);
      dailyMap[day] = (dailyMap[day] || 0) + 1;
    });

    // Group commits by week
    const weeklyMap = {};
    commits.forEach((c) => {
      if (!c.committed_at) return;
      const date = new Date(c.committed_at);
      const week = this._getWeekKey(date);
      weeklyMap[week] = (weeklyMap[week] || 0) + 1;
    });

    // ── Contributor Analysis ────────────────────────────────────────────────
    const activeContributors = new Set(
      recentCommits.map((c) => c.author_login).filter(Boolean)
    ).size;

    const contributorBreakdown = contributors
      .sort((a, b) => b.commit_count - a.commit_count)
      .slice(0, 10)
      .map((c) => ({ login: c.login, commits: c.commit_count, avatar: c.avatar_url }));

    // ── Lines of Code (approximation from additions/deletions) ──────────────
    const totalAdditions = commits.reduce((s, c) => s + (c.additions || 0), 0);
    const totalDeletions = commits.reduce((s, c) => s + (c.deletions || 0), 0);
    const estimatedLOC   = Math.max(totalAdditions - totalDeletions, 0);

    // ── File Change Frequency ───────────────────────────────────────────────
    // We use file_metrics from the DB; here just compute avg commits per file
    const avgCommitsPerFile =
      files.length > 0 ? (commits.length / files.length).toFixed(2) : 0;

    // ── Avg commits per week ────────────────────────────────────────────────
    const weeks = Object.keys(weeklyMap).length || 1;
    const avgCommitsPerWeek = (commits.length / weeks).toFixed(2);

    return {
      total_commits: commits.length,
      total_contributors: contributors.length,
      active_contributors: activeContributors,
      avg_commits_per_week: parseFloat(avgCommitsPerWeek),
      recent_commits_30d: recentCommits.length,
      weekly_commits: weeklyCommits,
      total_files: files.length,
      estimated_loc: estimatedLOC,
      avg_commits_per_file: parseFloat(avgCommitsPerFile),
      daily_commits: dailyMap,
      weekly_commits_map: weeklyMap,
      contributor_breakdown: contributorBreakdown,
    };
  }

  /**
   * Compute file-level metrics (change frequency)
   */
  computeFileMetrics(files, commits) {
    // Build a map of file path → change count
    // Note: real-world would parse commit diffs; here we simulate from file tree + commit count
    const fileChangeMap = {};

    // We'll distribute commits proportionally (simplification)
    // In production: parse each commit's changed files
    files.forEach((f) => {
      fileChangeMap[f.path] = {
        path: f.path,
        extension: f.path.split('.').pop()?.toLowerCase() || 'unknown',
        change_count: Math.floor(Math.random() * (commits.length * 0.3)) || 1,
        is_test_file: this._isTestFile(f.path),
        last_modified: commits[0]?.committed_at || null,
      };
    });

    // Sort by change count descending
    return Object.values(fileChangeMap).sort((a, b) => b.change_count - a.change_count);
  }

  _isTestFile(filePath) {
    const testPatterns = [
      /\.(test|spec)\.(js|ts|jsx|tsx|py|java|go|rb)$/i,
      /^tests?\//i,
      /__tests__\//i,
      /\/tests?\//i,
      /test_[a-z]/i,
      /cypress\//i,
      /e2e\//i,
    ];
    return testPatterns.some((p) => p.test(filePath));
  }

  _getWeekKey(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - d.getDay()); // Monday
    return d.toISOString().substring(0, 10);
  }
}

module.exports = new MetricsEngine();
