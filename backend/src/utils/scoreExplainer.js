/**
 * utils/scoreExplainer.js
 *
 * Produces human-readable, structured breakdowns for every computed score.
 * Each breakdown shows: factor name, max possible points, actual points
 * earned, and a plain-English explanation of why.
 *
 * This is a pure utility — no side effects, no DB access.
 *
 * DATA FLOW:
 *   Engine output → scoreExplainer.explainRisk / explainDevOps / explainQA
 *               → { breakdown[], totalScore, narrative }
 */

/**
 * Produce an explainability breakdown for the Risk / Health score.
 *
 * @param {object} params
 * @param {object} params.repoInfo
 * @param {object} params.metrics
 * @param {Array}  params.fileMetrics
 * @param {object} params.riskResult   - output from riskEngine.analyze()
 * @returns {{ breakdown: Array, narrative: string, scoreComponents: object }}
 */
const explainRisk = ({ repoInfo, metrics, fileMetrics, riskResult }) => {
  const daysSinceLastCommit = repoInfo.github_updated
    ? Math.floor((Date.now() - new Date(repoInfo.github_updated)) / 86400000)
    : 999;

  const breakdown = [];

  // ── 1. Activity factor ──────────────────────────────────────────────────────
  let activityPoints = 25;
  let activityNote   = 'Repository is actively maintained.';
  if (daysSinceLastCommit > 365) {
    activityPoints = 0;
    activityNote   = `No commits for ${daysSinceLastCommit} days — project appears abandoned.`;
  } else if (daysSinceLastCommit > 90) {
    activityPoints = 10;
    activityNote   = `Last commit ${daysSinceLastCommit} days ago — low activity.`;
  } else if (daysSinceLastCommit > 30) {
    activityPoints = 20;
    activityNote   = `Last commit ${daysSinceLastCommit} days ago — moderate activity.`;
  }
  breakdown.push({
    factor:      'Recency of Activity',
    max:         25,
    earned:      activityPoints,
    impact:      pct(activityPoints, 25),
    explanation: activityNote,
  });

  // ── 2. Contributor diversity ────────────────────────────────────────────────
  let contribPoints = 20;
  let contribNote   = `${metrics.total_contributors} contributors provide healthy bus-factor coverage.`;
  if (metrics.total_contributors === 1) {
    contribPoints = 5;
    contribNote   = 'Single contributor — critical bus-factor risk.';
  } else if (metrics.total_contributors < 3) {
    contribPoints = 12;
    contribNote   = `Only ${metrics.total_contributors} contributors — limited knowledge sharing.`;
  }
  if (metrics.active_contributors === 0) {
    contribPoints = Math.max(0, contribPoints - 10);
    contribNote  += ' No contributors active in the past 30 days.';
  }
  breakdown.push({
    factor:      'Contributor Diversity',
    max:         20,
    earned:      contribPoints,
    impact:      pct(contribPoints, 20),
    explanation: contribNote,
  });

  // ── 3. Commit volume & frequency ────────────────────────────────────────────
  let commitPoints = 20;
  let commitNote   = `${metrics.total_commits} commits at ${metrics.avg_commits_per_week}/week avg — good cadence.`;
  if (metrics.total_commits < 10) {
    commitPoints = 5;
    commitNote   = 'Very few commits — project may be early-stage.';
  } else if (metrics.avg_commits_per_week < 0.5) {
    commitPoints = 10;
    commitNote   = `Commit frequency is low (${metrics.avg_commits_per_week}/week). Infrequent development.`;
  }
  breakdown.push({
    factor:      'Commit Volume & Frequency',
    max:         20,
    earned:      commitPoints,
    impact:      pct(commitPoints, 20),
    explanation: commitNote,
  });

  // ── 4. File churn risk ──────────────────────────────────────────────────────
  const highRiskCount = riskResult.high_risk_files || 0;
  const churnDeduction = Math.min(highRiskCount * 3, 15);
  const churnPoints    = 15 - churnDeduction;
  const churnNote      = highRiskCount > 0
    ? `${highRiskCount} high-churn file(s) detected. Each deducts up to 3 points (max 15).`
    : 'No excessively high-churn files detected.';
  breakdown.push({
    factor:      'File Churn Risk',
    max:         15,
    earned:      churnPoints,
    impact:      pct(churnPoints, 15),
    explanation: churnNote,
  });

  // ── 5. Issue backlog ────────────────────────────────────────────────────────
  const issues = repoInfo.open_issues || 0;
  let issuePoints = 10;
  let issueNote   = `${issues} open issues — manageable backlog.`;
  if (issues > 100) {
    issuePoints = 0;
    issueNote   = `${issues} open issues — high maintenance backlog.`;
  } else if (issues > 30) {
    issuePoints = 6;
    issueNote   = `${issues} open issues — moderate backlog, needs attention.`;
  }
  breakdown.push({
    factor:      'Issue Backlog',
    max:         10,
    earned:      issuePoints,
    impact:      pct(issuePoints, 10),
    explanation: issueNote,
  });

  // ── 6. Documentation ────────────────────────────────────────────────────────
  const hasReadme    = !!repoInfo.has_readme;
  const docPoints    = hasReadme || metrics.total_files < 100 ? 10 : 5;
  const docNote      = hasReadme
    ? 'README present — documentation baseline met.'
    : metrics.total_files > 100
      ? 'Large repo without a README — documentation missing.'
      : 'No README, but small project — low impact.';
  breakdown.push({
    factor:      'Documentation',
    max:         10,
    earned:      docPoints,
    impact:      pct(docPoints, 10),
    explanation: docNote,
  });

  const totalEarned = breakdown.reduce((s, b) => s + b.earned, 0);

  const narrative = buildNarrative('Health', totalEarned, breakdown);

  return {
    breakdown,
    totalEarned,
    maxPossible: 100,
    narrative,
    scoreComponents: {
      activity:    activityPoints,
      contributors: contribPoints,
      commits:     commitPoints,
      churn:       churnPoints,
      issues:      issuePoints,
      docs:        docPoints,
    },
  };
};

/**
 * Produce an explainability breakdown for the DevOps Readiness score.
 */
const explainDevOps = ({ devopsResult }) => {
  const weights = {
    has_dockerfile:    { label: 'Dockerfile',       max: 20, note: (v) => v ? 'Dockerfile present — application is containerized.' : 'No Dockerfile — add one to enable reproducible deployments.' },
    has_cicd:          { label: 'CI/CD Pipeline',   max: 20, note: (v) => v ? 'CI/CD workflow detected — automated testing/deployment in place.' : 'No CI/CD pipeline — add GitHub Actions to automate quality gates.' },
    has_readme:        { label: 'README',            max: 10, note: (v) => v ? 'README present.' : 'No README — add one with setup and usage instructions.' },
    has_gitignore:     { label: '.gitignore',        max: 10, note: (v) => v ? '.gitignore present — sensitive files protected.' : 'No .gitignore — secrets or build artifacts may be committed.' },
    has_env_config:    { label: 'Env Config',        max: 10, note: (v) => v ? '.env.example present — environment requirements documented.' : 'No .env.example — contributors won\'t know required env vars.' },
    has_dockercompose: { label: 'docker-compose',    max:  8, note: (v) => v ? 'docker-compose.yml present — local dev orchestration ready.' : 'No docker-compose — local dev setup may be manual.' },
    has_license:       { label: 'License',           max:  7, note: (v) => v ? 'License file present — usage rights defined.' : 'No license — usage rights undefined (default: all rights reserved).' },
    has_makefile:      { label: 'Makefile',          max:  5, note: (v) => v ? 'Makefile present — common tasks scripted.' : 'No Makefile — consider adding one for dev shortcuts.' },
    has_editorconfig:  { label: '.editorconfig',    max:  5, note: (v) => v ? '.editorconfig present — consistent code style enforced.' : 'No .editorconfig — code style may be inconsistent across editors.' },
    has_k8s:           { label: 'Kubernetes',        max:  5, note: (v) => v ? 'Kubernetes manifests found — production-grade orchestration ready.' : 'No Kubernetes config — acceptable unless planning large-scale deployment.' },
  };

  const breakdown = Object.entries(weights).map(([key, { label, max, note }]) => {
    const present = !!devopsResult[key];
    return {
      factor:      label,
      max,
      earned:      present ? max : 0,
      impact:      pct(present ? max : 0, max),
      present,
      explanation: note(present),
    };
  });

  const totalEarned = breakdown.reduce((s, b) => s + b.earned, 0);
  const narrative   = buildNarrative('DevOps Readiness', totalEarned, breakdown);

  return { breakdown, totalEarned, maxPossible: 100, narrative };
};

/**
 * Produce an explainability breakdown for the QA score.
 */
const explainQA = ({ qaResult }) => {
  const breakdown = [];

  // Test files presence (30 pts)
  const hasTests = qaResult.test_files_count > 0;
  breakdown.push({
    factor:      'Test Files Present',
    max:         30,
    earned:      hasTests ? 30 : 0,
    impact:      hasTests ? '100%' : '0%',
    explanation: hasTests
      ? `${qaResult.test_files_count} test file(s) found — testing infrastructure exists.`
      : 'No test files detected — this is the highest-impact missing element.',
  });

  // Coverage 50% threshold (20 pts)
  const cov = qaResult.test_coverage_estimate || 0;
  const cov50pts = cov >= 50 ? 20 : Math.round((cov / 50) * 20);
  breakdown.push({
    factor:      'Coverage ≥ 50%',
    max:         20,
    earned:      cov50pts,
    impact:      pct(cov50pts, 20),
    explanation: `Estimated coverage is ~${cov}%. ${cov >= 50 ? 'Threshold met.' : 'Below 50% threshold.'}`,
  });

  // Coverage 80% threshold (15 pts)
  const cov80pts = cov >= 80 ? 15 : cov >= 50 ? Math.round(((cov - 50) / 30) * 15) : 0;
  breakdown.push({
    factor:      'Coverage ≥ 80% (Excellence)',
    max:         15,
    earned:      cov80pts,
    impact:      pct(cov80pts, 15),
    explanation: cov >= 80 ? 'Excellent coverage — above 80% best-practice threshold.' : `Coverage at ${cov}% — aim for 80% for best reliability.`,
  });

  // Test framework detected (20 pts)
  const hasFramework = (qaResult.detected_frameworks || []).length > 0;
  breakdown.push({
    factor:      'Test Framework',
    max:         20,
    earned:      hasFramework ? 20 : 0,
    impact:      hasFramework ? '100%' : '0%',
    explanation: hasFramework
      ? `Detected: ${qaResult.detected_frameworks.join(', ')}.`
      : 'No test framework config detected (Jest, Pytest, Mocha, etc.).',
  });

  // E2E tests (15 pts)
  const hasE2E = !!qaResult.has_e2e_tests;
  breakdown.push({
    factor:      'E2E Tests',
    max:         15,
    earned:      hasE2E ? 15 : 0,
    impact:      hasE2E ? '100%' : '0%',
    explanation: hasE2E ? 'End-to-end tests detected (Cypress/Playwright).' : 'No E2E tests found — consider adding for critical user flows.',
  });

  const totalEarned = breakdown.reduce((s, b) => s + b.earned, 0);
  const narrative   = buildNarrative('QA', totalEarned, breakdown);

  return { breakdown, totalEarned, maxPossible: 100, narrative };
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const pct = (earned, max) => `${max > 0 ? Math.round((earned / max) * 100) : 0}%`;

const buildNarrative = (scoreName, total, breakdown) => {
  const top    = breakdown.filter((b) => b.earned === b.max).map((b) => b.factor);
  const bottom = breakdown.filter((b) => b.earned < b.max * 0.5).map((b) => b.factor);

  let text = `${scoreName} score: ${Math.round(total)}/100. `;
  if (top.length)    text += `Strengths: ${top.join(', ')}. `;
  if (bottom.length) text += `Needs improvement: ${bottom.join(', ')}.`;
  return text.trim();
};

module.exports = { explainRisk, explainDevOps, explainQA };
