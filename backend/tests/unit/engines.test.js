/**
 * tests/unit/engines.test.js
 *
 * Unit tests for all analysis engines and utilities.
 * Covers: normal cases + edge cases (empty repo, single contributor,
 * large repo, API failures, retry logic, scoring correctness).
 */
const metricsEngine  = require('../../src/services/metricsEngine');
const riskEngine     = require('../../src/services/riskEngine');
const devopsAnalyzer = require('../../src/services/devopsAnalyzer');
const qaAnalyzer     = require('../../src/services/qaAnalyzer');
const aiInsights     = require('../../src/services/aiInsights');
const { explainRisk, explainDevOps, explainQA } = require('../../src/utils/scoreExplainer');
const { retry, sleep } = require('../../src/utils/retry');

// ─── Fixtures ──────────────────────────────────────────────────────────────────
const makeCommits = (n, daysAgo = 0, login = 'alice') =>
  Array.from({ length: n }, (_, i) => ({
    sha:          `sha${i}`,
    message:      `commit ${i}`,
    author_login: login,
    author_name:  'Test User',
    committed_at: new Date(Date.now() - (daysAgo + i) * 86400000).toISOString(),
    additions:    50,
    deletions:    10,
  }));

const mockContributors = [
  { login: 'alice', commit_count: 30, avatar_url: 'https://example.com/a.png' },
  { login: 'bob',   commit_count: 15, avatar_url: 'https://example.com/b.png' },
  { login: 'carol', commit_count: 5,  avatar_url: 'https://example.com/c.png' },
];

const mockFiles = [
  { path: 'src/index.js',              size: 1000 },
  { path: 'src/utils/helpers.js',      size: 500  },
  { path: 'src/__tests__/index.test.js', size: 200 },
  { path: 'tests/helpers.spec.js',     size: 150  },
  { path: 'Dockerfile',                size: 300  },
  { path: '.github/workflows/ci.yml',  size: 400  },
  { path: '.env.example',              size: 100  },
  { path: 'README.md',                 size: 800  },
  { path: '.gitignore',                size: 50   },
  { path: 'package.json',              size: 600  },
];

const mockRepoInfo = {
  name:           'test-repo',
  full_name:      'alice/test-repo',
  description:    'A test repository',
  language:       'JavaScript',
  stars:          42,
  forks:          8,
  open_issues:    5,
  default_branch: 'main',
  github_updated: new Date(Date.now() - 5 * 86400000).toISOString(),
};

// ─── MetricsEngine ─────────────────────────────────────────────────────────────
describe('MetricsEngine – normal case', () => {
  const commits = makeCommits(50);
  let metrics;
  beforeAll(() => {
    metrics = metricsEngine.compute({ commits, contributors: mockContributors, files: mockFiles });
  });

  test('computes total commits', () => expect(metrics.total_commits).toBe(50));
  test('computes total contributors', () => expect(metrics.total_contributors).toBe(3));
  test('avg_commits_per_week is a positive number', () => {
    expect(typeof metrics.avg_commits_per_week).toBe('number');
    expect(metrics.avg_commits_per_week).toBeGreaterThan(0);
  });
  test('total_files matches input', () => expect(metrics.total_files).toBe(10));
  test('generates non-empty daily_commits map', () => {
    expect(Object.keys(metrics.daily_commits).length).toBeGreaterThan(0);
  });
  test('contributor_breakdown sorted descending', () => {
    expect(metrics.contributor_breakdown[0].login).toBe('alice');
  });
});

describe('MetricsEngine – EDGE: empty repository (0 commits)', () => {
  let metrics;
  beforeAll(() => {
    metrics = metricsEngine.compute({ commits: [], contributors: [], files: [] });
  });

  test('total_commits is 0', () => expect(metrics.total_commits).toBe(0));
  test('total_contributors is 0', () => expect(metrics.total_contributors).toBe(0));
  test('active_contributors is 0', () => expect(metrics.active_contributors).toBe(0));
  test('avg_commits_per_week is 0', () => expect(metrics.avg_commits_per_week).toBe(0));
  test('daily_commits is empty object', () => expect(Object.keys(metrics.daily_commits).length).toBe(0));
  test('total_files is 0', () => expect(metrics.total_files).toBe(0));
});

describe('MetricsEngine – EDGE: single contributor', () => {
  const commits = makeCommits(10, 0, 'solo');
  const contributors = [{ login: 'solo', commit_count: 10, avatar_url: '' }];
  let metrics;
  beforeAll(() => {
    metrics = metricsEngine.compute({ commits, contributors, files: mockFiles });
  });

  test('total_contributors is 1', () => expect(metrics.total_contributors).toBe(1));
  test('contributor_breakdown has one entry', () => {
    expect(metrics.contributor_breakdown).toHaveLength(1);
    expect(metrics.contributor_breakdown[0].login).toBe('solo');
  });
});

describe('MetricsEngine – EDGE: large repository (1000 commits, 500 files)', () => {
  const bigCommits = makeCommits(1000);
  const bigFiles   = Array.from({ length: 500 }, (_, i) => ({ path: `src/file${i}.js`, size: 100 }));
  let metrics;
  beforeAll(() => {
    metrics = metricsEngine.compute({ commits: bigCommits, contributors: mockContributors, files: bigFiles });
  });

  test('handles 1000 commits without error', () => expect(metrics.total_commits).toBe(1000));
  test('handles 500 files without error', () => expect(metrics.total_files).toBe(500));
  test('avg_commits_per_week is reasonable', () => expect(metrics.avg_commits_per_week).toBeGreaterThan(0));
  test('contributor_breakdown capped at 10', () => {
    expect(metrics.contributor_breakdown.length).toBeLessThanOrEqual(10);
  });
});

describe('MetricsEngine – _isTestFile()', () => {
  test.each([
    ['src/__tests__/foo.test.js', true],
    ['tests/helpers.spec.ts',     true],
    ['test_utils.py',             true],
    ['cypress/e2e/login.spec.js', true],
    ['src/index.js',              false],
    ['src/controllers/auth.js',   false],
  ])('%s → %s', (path, expected) => {
    expect(metricsEngine._isTestFile(path)).toBe(expected);
  });
});

// ─── RiskEngine ────────────────────────────────────────────────────────────────
describe('RiskEngine – normal case', () => {
  const metrics = {
    total_commits: 50, total_contributors: 3, active_contributors: 2,
    avg_commits_per_week: 5, avg_commits_per_file: 2, recent_commits_30d: 20,
    contributor_breakdown: [{ login: 'alice', commits: 30 }],
  };
  const fileMetrics = mockFiles.map((f) => ({ path: f.path, change_count: 2, is_test_file: false }));
  let result;
  beforeAll(() => {
    result = riskEngine.analyze({ repoInfo: mockRepoInfo, metrics, fileMetrics });
  });

  test('health_score in range [0,100]', () => {
    expect(result.health_score).toBeGreaterThanOrEqual(0);
    expect(result.health_score).toBeLessThanOrEqual(100);
  });
  test('risk_level is valid', () => {
    expect(['low','medium','high','critical']).toContain(result.risk_level);
  });
  test('risk_flags is array', () => expect(Array.isArray(result.risk_flags)).toBe(true));
  test('healthy project scores above 50', () => expect(result.health_score).toBeGreaterThan(50));
  test('score_explanation is returned', () => {
    expect(result.score_explanation).toBeDefined();
    expect(Array.isArray(result.score_explanation.breakdown)).toBe(true);
  });
  test('score_explanation breakdown sums ≤ 100', () => {
    const total = result.score_explanation.breakdown.reduce((s, b) => s + b.max, 0);
    expect(total).toBeLessThanOrEqual(100);
  });
});

describe('RiskEngine – EDGE: inactive project (>365 days)', () => {
  const staleRepoInfo = {
    ...mockRepoInfo,
    github_updated: '2020-01-01T00:00:00Z',
    open_issues:    0,
  };
  const metrics = {
    total_commits: 5, total_contributors: 1, active_contributors: 0,
    avg_commits_per_week: 0.1, avg_commits_per_file: 1, recent_commits_30d: 0,
    contributor_breakdown: [{ login: 'ghost', commits: 5 }],
  };
  let result;
  beforeAll(() => {
    result = riskEngine.analyze({ repoInfo: staleRepoInfo, metrics, fileMetrics: [] });
  });

  test('has INACTIVE_PROJECT flag', () => {
    expect(result.risk_flags.find((f) => f.type === 'INACTIVE_PROJECT')).toBeDefined();
  });
  test('has BUS_FACTOR flag', () => {
    expect(result.risk_flags.find((f) => f.type === 'BUS_FACTOR')).toBeDefined();
  });
  test('health_score is critically low', () => {
    expect(result.health_score).toBeLessThanOrEqual(40);
  });
  test('risk_level is high or critical', () => {
    expect(['high','critical']).toContain(result.risk_level);
  });
  test('each flag has detail field', () => {
    result.risk_flags.forEach((f) => {
      expect(f.detail).toBeDefined();
      expect(typeof f.detail).toBe('string');
    });
  });
});

describe('RiskEngine – EDGE: single contributor', () => {
  const metrics = {
    total_commits: 30, total_contributors: 1, active_contributors: 1,
    avg_commits_per_week: 2, avg_commits_per_file: 2, recent_commits_30d: 10,
    contributor_breakdown: [{ login: 'solo', commits: 30 }],
  };
  test('BUS_FACTOR flag present', () => {
    const r = riskEngine.analyze({ repoInfo: mockRepoInfo, metrics, fileMetrics: [] });
    expect(r.risk_flags.find((f) => f.type === 'BUS_FACTOR')).toBeDefined();
  });
});

describe('RiskEngine – EDGE: score clamped at 0 minimum', () => {
  const worstCase = {
    ...mockRepoInfo,
    github_updated: '2018-01-01T00:00:00Z',
    open_issues:    500,
  };
  const metrics = {
    total_commits: 1, total_contributors: 1, active_contributors: 0,
    avg_commits_per_week: 0, avg_commits_per_file: 1, recent_commits_30d: 0,
    contributor_breakdown: [],
  };
  test('score never goes below 0', () => {
    const r = riskEngine.analyze({ repoInfo: worstCase, metrics, fileMetrics: [] });
    expect(r.health_score).toBeGreaterThanOrEqual(0);
  });
});

// ─── DevOpsAnalyzer ────────────────────────────────────────────────────────────
describe('DevOpsAnalyzer – fully configured repo', () => {
  let result;
  beforeAll(() => { result = devopsAnalyzer.analyze(mockFiles); });

  test('detects Dockerfile',   () => expect(result.has_dockerfile).toBe(true));
  test('detects CI/CD',        () => expect(result.has_cicd).toBe(true));
  test('detects README',       () => expect(result.has_readme).toBe(true));
  test('detects .gitignore',   () => expect(result.has_gitignore).toBe(true));
  test('detects .env.example', () => expect(result.has_env_config).toBe(true));
  test('devops_score in [0,100]', () => {
    expect(result.devops_score).toBeGreaterThanOrEqual(0);
    expect(result.devops_score).toBeLessThanOrEqual(100);
  });
  test('well-configured scores > 60', () => expect(result.devops_score).toBeGreaterThan(60));
  test('score_explanation returned', () => {
    expect(result.score_explanation).toBeDefined();
    expect(Array.isArray(result.score_explanation.breakdown)).toBe(true);
  });
  test('each suggestion has impact field', () => {
    result.devops_suggestions.forEach((s) => expect(s.impact).toBeDefined());
  });
});

describe('DevOpsAnalyzer – EDGE: empty repository', () => {
  let result;
  beforeAll(() => { result = devopsAnalyzer.analyze([]); });

  test('devops_score is 0', () => expect(result.devops_score).toBe(0));
  test('suggestions include Dockerfile', () => {
    expect(result.devops_suggestions.some((s) => s.text.includes('Dockerfile'))).toBe(true);
  });
  test('suggestions are prioritized', () => {
    const highPri = result.devops_suggestions.filter((s) => s.priority === 'high');
    expect(highPri.length).toBeGreaterThan(0);
  });
});

// ─── QAAnalyzer ────────────────────────────────────────────────────────────────
describe('QAAnalyzer – repo with tests', () => {
  let result;
  beforeAll(() => { result = qaAnalyzer.analyze(mockFiles); });

  test('detects test files',       () => expect(result.test_files_count).toBeGreaterThan(0));
  test('qa_score in [0,100]',      () => {
    expect(result.qa_score).toBeGreaterThanOrEqual(0);
    expect(result.qa_score).toBeLessThanOrEqual(100);
  });
  test('score_explanation returned', () => {
    expect(result.score_explanation).toBeDefined();
    expect(result.score_explanation.breakdown).toHaveLength(5);
  });
  test('has_e2e_tests field exists', () => expect(typeof result.has_e2e_tests).toBe('boolean'));
});

describe('QAAnalyzer – EDGE: no test files', () => {
  const noTestFiles = [
    { path: 'src/index.js', size: 100 },
    { path: 'src/utils.js', size: 200 },
  ];
  let result;
  beforeAll(() => { result = qaAnalyzer.analyze(noTestFiles); });

  test('test_files_count is 0', () => expect(result.test_files_count).toBe(0));
  test('qa_score is 0',         () => expect(result.qa_score).toBe(0));
  test('test_coverage_estimate is 0', () => expect(result.test_coverage_estimate).toBe(0));
  test('untested_modules lists src files', () => {
    expect(result.untested_modules.length).toBeGreaterThan(0);
  });
});

describe('QAAnalyzer – EDGE: large repo (100 source, 50 test files)', () => {
  const bigFiles = [
    ...Array.from({ length: 100 }, (_, i) => ({ path: `src/module${i}.js`, size: 100 })),
    ...Array.from({ length: 50 },  (_, i) => ({ path: `tests/module${i}.test.js`, size: 50 })),
    { path: 'jest.config.js', size: 30 },
  ];
  test('handles large file list without error', () => {
    const result = qaAnalyzer.analyze(bigFiles);
    expect(result.test_files_count).toBe(50);
    expect(result.qa_score).toBeGreaterThan(0);
  });
});

// ─── ScoreExplainer ────────────────────────────────────────────────────────────
describe('ScoreExplainer – explainRisk', () => {
  const metrics = {
    total_commits: 50, total_contributors: 3, active_contributors: 2,
    avg_commits_per_week: 5, avg_commits_per_file: 2, recent_commits_30d: 20,
    total_files: 10, contributor_breakdown: [{ login: 'alice', commits: 30 }],
  };
  let expl;
  beforeAll(() => {
    expl = explainRisk({
      repoInfo: mockRepoInfo, metrics,
      fileMetrics: [],
      riskResult: { health_score: 80, high_risk_files: 0 },
    });
  });

  test('returns breakdown array', () => expect(Array.isArray(expl.breakdown)).toBe(true));
  test('each breakdown item has required fields', () => {
    expl.breakdown.forEach((b) => {
      expect(b.factor).toBeDefined();
      expect(typeof b.max).toBe('number');
      expect(typeof b.earned).toBe('number');
      expect(b.explanation).toBeDefined();
      expect(b.impact).toMatch(/\d+%/);
    });
  });
  test('earned never exceeds max per factor', () => {
    expl.breakdown.forEach((b) => expect(b.earned).toBeLessThanOrEqual(b.max));
  });
  test('narrative is a non-empty string', () => {
    expect(typeof expl.narrative).toBe('string');
    expect(expl.narrative.length).toBeGreaterThan(10);
  });
});

describe('ScoreExplainer – explainDevOps', () => {
  test('empty repo → all earned=0', () => {
    const result = devopsAnalyzer.analyze([]);
    const expl   = explainDevOps({ devopsResult: result });
    expl.breakdown.forEach((b) => expect(b.earned).toBe(0));
    expect(expl.totalEarned).toBe(0);
  });

  test('full repo → high total', () => {
    const result = devopsAnalyzer.analyze(mockFiles);
    const expl   = explainDevOps({ devopsResult: result });
    expect(expl.totalEarned).toBeGreaterThan(60);
  });
});

describe('ScoreExplainer – explainQA', () => {
  test('no tests → all earned=0', () => {
    const qaResult = { test_files_count: 0, test_coverage_estimate: 0, detected_frameworks: [], has_e2e_tests: false };
    const expl = explainQA({ qaResult });
    expect(expl.totalEarned).toBe(0);
  });

  test('breakdown has exactly 5 factors', () => {
    const qaResult = { test_files_count: 5, test_coverage_estimate: 75, detected_frameworks: ['jest'], has_e2e_tests: true };
    const expl = explainQA({ qaResult });
    expect(expl.breakdown).toHaveLength(5);
  });
});

// ─── AIInsights ────────────────────────────────────────────────────────────────
describe('AIInsights – EDGE: empty repo', () => {
  test('generates insights without crashing on 0 commits', () => {
    const metrics = {
      total_commits: 0, total_contributors: 0, active_contributors: 0,
      avg_commits_per_week: 0, recent_commits_30d: 0,
      contributor_breakdown: [],
    };
    const riskAnalysis   = { health_score: 10, high_risk_files: 0, risk_flags: [] };
    const devopsAnalysis = { has_dockerfile: false, has_cicd: false, has_k8s: false, devops_score: 0 };
    const qaAnalysis     = { test_files_count: 0, test_coverage_estimate: 0 };
    const result = aiInsights.generate({
      repoInfo: mockRepoInfo, metrics, riskAnalysis, devopsAnalysis, qaAnalysis,
    });
    expect(Array.isArray(result.insights)).toBe(true);
    expect(typeof result.summary).toBe('string');
  });
});

describe('AIInsights – single contributor detects bus factor', () => {
  const metrics = {
    total_commits: 50, total_contributors: 1, active_contributors: 0,
    avg_commits_per_week: 0.5, recent_commits_30d: 2,
    contributor_breakdown: [{ login: 'alice', commits: 50 }],
  };
  const riskAnalysis   = { health_score: 45, high_risk_files: 3, risk_flags: [] };
  const devopsAnalysis = { has_dockerfile: false, has_cicd: false, has_k8s: false, devops_score: 10 };
  const qaAnalysis     = { test_files_count: 0, test_coverage_estimate: 0 };

  test('Single Point of Failure insight present', () => {
    const result = aiInsights.generate({
      repoInfo: mockRepoInfo, metrics, riskAnalysis, devopsAnalysis, qaAnalysis,
    });
    const flag = result.insights.find((i) => i.title === 'Single Point of Failure');
    expect(flag).toBeDefined();
  });

  test('No Tests Detected insight present', () => {
    const result = aiInsights.generate({
      repoInfo: mockRepoInfo, metrics, riskAnalysis, devopsAnalysis, qaAnalysis,
    });
    expect(result.insights.find((i) => i.title === 'No Tests Detected')).toBeDefined();
  });
});

// ─── Retry Utility ─────────────────────────────────────────────────────────────
describe('retry() utility', () => {
  test('returns value on first success', async () => {
    const fn = jest.fn().mockResolvedValue('ok');
    const result = await retry(fn, { attempts: 3, baseDelayMs: 1 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('retries on transient network error then succeeds', async () => {
    const networkErr = Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' });
    const fn = jest.fn()
      .mockRejectedValueOnce(networkErr)
      .mockResolvedValueOnce('recovered');
    const result = await retry(fn, { attempts: 3, baseDelayMs: 1 });
    expect(result).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test('retries on 500 server error', async () => {
    const serverErr = Object.assign(new Error('Server Error'), { status: 500 });
    const fn = jest.fn()
      .mockRejectedValueOnce(serverErr)
      .mockRejectedValueOnce(serverErr)
      .mockResolvedValueOnce('ok');
    const result = await retry(fn, { attempts: 3, baseDelayMs: 1 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  test('does NOT retry on 404 client error', async () => {
    const clientErr = Object.assign(new Error('Not Found'), { status: 404 });
    const fn = jest.fn().mockRejectedValue(clientErr);
    await expect(retry(fn, { attempts: 3, baseDelayMs: 1 })).rejects.toThrow('Not Found');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('does NOT retry on 401 auth error', async () => {
    const authErr = Object.assign(new Error('Unauthorized'), { status: 401 });
    const fn = jest.fn().mockRejectedValue(authErr);
    await expect(retry(fn, { attempts: 3, baseDelayMs: 1 })).rejects.toThrow('Unauthorized');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('retries on 429 rate limit', async () => {
    const rateLimitErr = Object.assign(new Error('Rate limited'), { status: 429 });
    const fn = jest.fn()
      .mockRejectedValueOnce(rateLimitErr)
      .mockResolvedValueOnce('ok after wait');
    const result = await retry(fn, { attempts: 3, baseDelayMs: 1 });
    expect(result).toBe('ok after wait');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test('throws after exhausting all attempts', async () => {
    const err = Object.assign(new Error('Persistent failure'), { status: 503 });
    const fn = jest.fn().mockRejectedValue(err);
    await expect(retry(fn, { attempts: 3, baseDelayMs: 1 })).rejects.toThrow('Persistent failure');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  test('passes attempt number to fn', async () => {
    const fn = jest.fn().mockResolvedValue('ok');
    await retry(fn, { attempts: 2, baseDelayMs: 1 });
    expect(fn).toHaveBeenCalledWith(1); // first attempt
  });
});

describe('sleep()', () => {
  test('resolves after approximately the given delay', async () => {
    const start = Date.now();
    await sleep(50);
    expect(Date.now() - start).toBeGreaterThanOrEqual(40);
  });
});
