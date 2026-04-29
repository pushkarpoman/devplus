const logger = require('../utils/logger');

class AIInsightsGenerator {
  /**
   * Generate human-readable insights from analysis results
   */
  generate({ repoInfo, metrics, riskAnalysis, devopsAnalysis, qaAnalysis }) {
    logger.info('Generating AI insights...');

    const insights = [];

    // ── Activity Insights ───────────────────────────────────────────────────
    if (metrics.avg_commits_per_week >= 10) {
      insights.push({
        category: 'activity',
        type: 'positive',
        icon: '🔥',
        title: 'Highly Active Project',
        message: `This project averages ${metrics.avg_commits_per_week} commits/week — indicating strong engineering velocity.`,
      });
    } else if (metrics.avg_commits_per_week < 1) {
      insights.push({
        category: 'activity',
        type: 'warning',
        icon: '⏳',
        title: 'Low Commit Activity',
        message: 'Commit frequency is very low. This may indicate a stale project or infrequent releases.',
      });
    }

    if (metrics.recent_commits_30d > metrics.total_commits * 0.4) {
      insights.push({
        category: 'activity',
        type: 'positive',
        icon: '📈',
        title: 'Accelerating Development',
        message: 'Over 40% of all commits occurred in the last 30 days — the project is ramping up quickly.',
      });
    }

    // ── Contributor Insights ─────────────────────────────────────────────────
    if (metrics.total_contributors === 1) {
      insights.push({
        category: 'team',
        type: 'danger',
        icon: '⚠️',
        title: 'Single Point of Failure',
        message: 'Only one contributor. If they step away, project maintenance would halt. Onboard more contributors.',
      });
    }

    const topContributor = metrics.contributor_breakdown[0];
    if (topContributor && metrics.total_contributors > 2) {
      const dominance = Math.round((topContributor.commits / metrics.total_commits) * 100);
      if (dominance > 70) {
        insights.push({
          category: 'team',
          type: 'warning',
          icon: '👤',
          title: 'Contributor Concentration',
          message: `${topContributor.login} authored ${dominance}% of all commits. Consider distributing ownership.`,
        });
      }
    }

    // ── DevOps Insights ──────────────────────────────────────────────────────
    if (!devopsAnalysis.has_dockerfile && !devopsAnalysis.has_cicd) {
      insights.push({
        category: 'devops',
        type: 'danger',
        icon: '🐳',
        title: 'No Containerization or CI/CD',
        message: 'No Dockerfile or CI/CD pipeline found. Add these to enable reliable automated deployments.',
      });
    } else if (devopsAnalysis.has_dockerfile && devopsAnalysis.has_cicd) {
      insights.push({
        category: 'devops',
        type: 'positive',
        icon: '🚀',
        title: 'Good DevOps Foundation',
        message: 'Dockerfile and CI/CD pipeline detected. This project has solid automation infrastructure.',
      });
    }

    if (devopsAnalysis.has_k8s) {
      insights.push({
        category: 'devops',
        type: 'positive',
        icon: '☸️',
        title: 'Kubernetes Ready',
        message: 'Kubernetes manifests detected — this project is production-grade for cloud deployments.',
      });
    }

    // ── QA Insights ──────────────────────────────────────────────────────────
    if (qaAnalysis.test_files_count === 0) {
      insights.push({
        category: 'qa',
        type: 'danger',
        icon: '🧪',
        title: 'No Tests Detected',
        message: 'No test files found. Testing is critical for code reliability and safe refactoring. Add unit tests immediately.',
      });
    } else if (qaAnalysis.test_coverage_estimate < 30) {
      insights.push({
        category: 'qa',
        type: 'warning',
        icon: '🧪',
        title: 'Low Test Coverage',
        message: `Estimated test coverage is ~${qaAnalysis.test_coverage_estimate}%. Aim for at least 70% to ensure stability.`,
      });
    } else if (qaAnalysis.test_coverage_estimate >= 70) {
      insights.push({
        category: 'qa',
        type: 'positive',
        icon: '✅',
        title: 'Strong Test Coverage',
        message: `Estimated ~${qaAnalysis.test_coverage_estimate}% test coverage — well above the 70% best-practice threshold.`,
      });
    }

    // ── Risk Insights ────────────────────────────────────────────────────────
    if (riskAnalysis.high_risk_files > 0) {
      insights.push({
        category: 'risk',
        type: 'warning',
        icon: '⚠️',
        title: 'High-Churn Files Detected',
        message: `${riskAnalysis.high_risk_files} file(s) are changed very frequently. These are likely hotspots for bugs — consider refactoring or adding tests.`,
      });
    }

    if (riskAnalysis.health_score >= 80) {
      insights.push({
        category: 'overall',
        type: 'positive',
        icon: '💚',
        title: 'Healthy Project',
        message: `Project health score is ${riskAnalysis.health_score}/100. This project shows good engineering practices.`,
      });
    } else if (riskAnalysis.health_score < 40) {
      insights.push({
        category: 'overall',
        type: 'danger',
        icon: '🚨',
        title: 'Project Needs Attention',
        message: `Health score is ${riskAnalysis.health_score}/100. Multiple risk factors detected — review the risk flags immediately.`,
      });
    }

    // ── Generate Summary ─────────────────────────────────────────────────────
    const summary = this._generateSummary({ metrics, riskAnalysis, devopsAnalysis, qaAnalysis, repoInfo });

    return { insights, summary };
  }

  _generateSummary({ metrics, riskAnalysis, devopsAnalysis, qaAnalysis, repoInfo }) {
    const parts = [];

    parts.push(`${repoInfo.name || 'This repository'} has ${metrics.total_commits} total commits from ${metrics.total_contributors} contributor(s).`);

    if (riskAnalysis.health_score >= 75) {
      parts.push(`With a health score of ${riskAnalysis.health_score}/100, the project is in good shape.`);
    } else {
      parts.push(`The project health score of ${riskAnalysis.health_score}/100 indicates areas that need improvement.`);
    }

    if (devopsAnalysis.has_dockerfile && devopsAnalysis.has_cicd) {
      parts.push('DevOps practices are solid, with containerization and CI/CD in place.');
    } else {
      parts.push(`DevOps readiness score is ${devopsAnalysis.devops_score}/100 — consider adding ${!devopsAnalysis.has_dockerfile ? 'a Dockerfile' : 'CI/CD workflows'}.`);
    }

    if (qaAnalysis.test_files_count > 0) {
      parts.push(`Testing infrastructure exists with ${qaAnalysis.test_files_count} test file(s) and ~${qaAnalysis.test_coverage_estimate}% estimated coverage.`);
    } else {
      parts.push('No test files were detected — adding tests should be the top priority.');
    }

    return parts.join(' ');
  }
}

module.exports = new AIInsightsGenerator();
