/**
 * tests/integration/api.test.js
 *
 * Integration tests for all API endpoints.
 * All DB, Redis, and GitHub dependencies are mocked.
 */
const request = require('supertest');
const app     = require('../../src/server');

// ─── Module mocks ─────────────────────────────────────────────────────────────
jest.mock('../../src/config/db', () => ({
  query:           jest.fn(),
  testConnection:  jest.fn().mockResolvedValue(true),
  withTransaction: jest.fn(),
  pool:            { end: jest.fn() },
}));

jest.mock('../../src/config/redis', () => ({
  redis:          { get: jest.fn(), setex: jest.fn(), keys: jest.fn().mockResolvedValue([]), del: jest.fn() },
  analysisQueue:  { add: jest.fn() },
  getOrSet:       jest.fn(),
  invalidate:     jest.fn(),
  createConnection: jest.fn(),
}));

// Mock githubService — expose Error classes from real module for isinstance checks
jest.mock('../../src/services/githubService', () => {
  // We need the real error classes so controller instanceof checks work
  class GitHubRateLimitError extends Error {
    constructor(resetAt) {
      super(`GitHub API rate limit exceeded. Resets at ${resetAt}`);
      this.name = 'GitHubRateLimitError';
      this.isOperational = true;
      this.statusCode = 429;
    }
  }
  class GitHubNotFoundError extends Error {
    constructor(owner, repo) {
      super(`Repository ${owner}/${repo} not found or is private`);
      this.name = 'GitHubNotFoundError';
      this.isOperational = true;
      this.statusCode = 404;
    }
  }
  const mock = {
    parseRepoUrl:    jest.fn().mockReturnValue({ owner: 'facebook', repo: 'react' }),
    getRepoInfo:     jest.fn(),
    invalidateCache: jest.fn().mockResolvedValue(true),
    GitHubRateLimitError,
    GitHubNotFoundError,
  };
  return mock;
});

const { query }                       = require('../../src/config/db');
const { getOrSet, analysisQueue }     = require('../../src/config/redis');
const githubService                   = require('../../src/services/githubService');
const { GitHubRateLimitError, GitHubNotFoundError } = githubService;

const MOCK_REPO_INFO = {
  full_name: 'facebook/react', description: 'React', language: 'JavaScript',
  stars: 200000, forks: 40000, open_issues: 800,
  default_branch: 'main', is_private: false,
  github_created: '2013-05-24T00:00:00Z', github_updated: '2024-01-10T00:00:00Z',
};

// Reset mocks before each test to prevent state leakage
beforeEach(() => {
  jest.clearAllMocks();
  analysisQueue.add.mockResolvedValue({ id: 'job-123' });
  githubService.getRepoInfo.mockResolvedValue(MOCK_REPO_INFO);
  getOrSet.mockImplementation(async (_key, fn) => fn());
});

// ─── Helper: sign up and return JWT ──────────────────────────────────────────
const signupAndGetToken = async () => {
  query
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: 'user-1', email: 'test@example.com', username: 'tester',
      role: 'user', created_at: new Date(),
    }] });
  const res = await request(app).post('/api/auth/signup').send({
    email: 'test@example.com', username: 'tester', password: 'password123',
  });
  expect(res.status).toBe(201);
  return res.body.token;
};

// Mock user lookup for authenticated requests
const mockAuthUser = () =>
  query.mockResolvedValueOnce({ rows: [{
    id: 'user-1', email: 'test@example.com', username: 'tester', role: 'user',
  }] });

// ─── Health Check ─────────────────────────────────────────────────────────────
describe('GET /health', () => {
  test('returns 200 status ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('DevPulse API');
  });
});

// ─── Auth ─────────────────────────────────────────────────────────────────────
describe('POST /api/auth/signup', () => {
  test('rejects invalid email', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ email: 'bad', username: 'user', password: 'password123' });
    expect(res.status).toBe(422);
  });

  test('rejects password < 8 chars', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ email: 'x@y.com', username: 'user', password: '12345' });
    expect(res.status).toBe(422);
  });

  test('rejects username < 3 chars', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ email: 'x@y.com', username: 'ab', password: 'password123' });
    expect(res.status).toBe(422);
  });

  test('creates user with valid payload → 201 + token', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1', email: 'test@example.com', username: 'tester', role: 'user', created_at: new Date() }] });
    const res = await request(app).post('/api/auth/signup')
      .send({ email: 'test@example.com', username: 'tester', password: 'password123' });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.email).toBe('test@example.com');
  });

  test('returns 409 when email already taken', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 'existing' }] });
    const res = await request(app).post('/api/auth/signup')
      .send({ email: 'taken@example.com', username: 'taken', password: 'password123' });
    expect(res.status).toBe(409);
  });
});

describe('POST /api/auth/login', () => {
  test('rejects invalid email format → 422', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'bad', password: 'password123' });
    expect(res.status).toBe(422);
  });

  test('returns 401 for unknown user', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'password123' });
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Invalid');
  });

  test('returns 401 for wrong password', async () => {
    const bcrypt = require('bcryptjs');
    const hash   = await bcrypt.hash('correct', 12);
    query.mockResolvedValueOnce({ rows: [{ id: 'u1', email: 'x@y.com', username: 'x', password_hash: hash, role: 'user' }] });
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'x@y.com', password: 'wrong' });
    expect(res.status).toBe(401);
  });
});

// ─── Repo routes – unauthenticated ────────────────────────────────────────────
describe('Repo routes (unauthenticated)', () => {
  test.each([
    ['GET',    '/api/repos'],
    ['POST',   '/api/repos'],
    ['GET',    '/api/repos/some-id'],
    ['DELETE', '/api/repos/some-id'],
    ['GET',    '/api/repos/some-id/history'],
    ['GET',    '/api/repos/some-id/status'],
  ])('%s %s → 401', async (method, path) => {
    const res = await request(app)[method.toLowerCase()](path);
    expect(res.status).toBe(401);
  });
});

// ─── POST /api/repos ──────────────────────────────────────────────────────────
describe('POST /api/repos (authenticated)', () => {
  test('rejects non-URL body → 422', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    const res = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ github_url: 'not-a-url' });
    expect(res.status).toBe(422);
  });

  test('adds repo → 201 with jobId', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query
      .mockResolvedValueOnce({ rows: [] }) // duplicate check
      .mockResolvedValueOnce({ rows: [{ id: 'repo-1', full_name: 'facebook/react', status: 'pending', owner: 'facebook', name: 'react' }] }); // insert
    const res = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ github_url: 'https://github.com/facebook/react' });
    expect(res.status).toBe(201);
    expect(res.body.jobId).toBe('job-123');
  });

  test('returns 409 if repo already completed', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [{ id: 'repo-1', status: 'completed' }] });
    const res = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ github_url: 'https://github.com/facebook/react' });
    expect(res.status).toBe(409);
    expect(res.body.repoId).toBe('repo-1');
  });

  test('returns 404 when GitHub repo not found', async () => {
    githubService.getRepoInfo.mockRejectedValueOnce(new GitHubNotFoundError('bad', 'repo'));
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ github_url: 'https://github.com/nobody/norepo' });
    expect(res.status).toBe(404);
    expect(res.body.error).toContain('not found');
  });

  test('returns 429 on GitHub rate limit', async () => {
    githubService.getRepoInfo.mockRejectedValueOnce(new GitHubRateLimitError('2024-12-01T00:00:00Z'));
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ github_url: 'https://github.com/facebook/react' });
    expect(res.status).toBe(429);
    expect(res.body.error).toContain('rate limit');
  });
});

// ─── POST /api/repos/:id/analyze ──────────────────────────────────────────────
describe('POST /api/repos/:id/analyze', () => {
  test('returns 404 for non-existent repo', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [] }); // repo not found
    const res = await request(app)
      .post('/api/repos/nonexistent/analyze')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  test('returns 409 if already processing', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [{ id: 'r1', status: 'processing', owner: 'fb', name: 'react', full_name: 'fb/react' }] });
    const res = await request(app)
      .post('/api/repos/r1/analyze')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('progress');
  });

  test('queues re-analysis with forceRefresh=true', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query
      .mockResolvedValueOnce({ rows: [{ id: 'r1', status: 'completed', owner: 'facebook', name: 'react', full_name: 'facebook/react' }] })
      .mockResolvedValueOnce({ rows: [] }); // UPDATE
    const res = await request(app)
      .post('/api/repos/r1/analyze')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.jobId).toBeDefined();
    expect(res.body.message).toContain('cache cleared');
    expect(analysisQueue.add).toHaveBeenCalledWith(
      'analyze',
      expect.objectContaining({ forceRefresh: true, repoId: 'r1' })
    );
  });
});

// ─── GET /api/repos/:id/history ───────────────────────────────────────────────
describe('GET /api/repos/:id/history', () => {
  test('returns 404 for repo not owned by user', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [] }); // ownership check fails
    const res = await request(app)
      .get('/api/repos/bad-id/history')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  test('returns sorted history array', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    const historyRows = [
      { health_score: 60, devops_score: 40, qa_score: 20, activity_score: 65, total_commits: 20, recorded_at: '2024-01-01T00:00:00Z' },
      { health_score: 75, devops_score: 60, qa_score: 40, activity_score: 75, total_commits: 40, recorded_at: '2024-01-08T00:00:00Z' },
      { health_score: 85, devops_score: 75, qa_score: 60, activity_score: 85, total_commits: 60, recorded_at: '2024-01-15T00:00:00Z' },
    ];
    query
      .mockResolvedValueOnce({ rows: [{ id: 'repo-1' }] }) // ownership check
      .mockResolvedValueOnce({ rows: historyRows });         // history query
    const res = await request(app)
      .get('/api/repos/repo-1/history')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.history).toHaveLength(3);
    expect(res.body.history[2].health_score).toBe(85);
  });
});

// ─── GET /api/repos/:id/status ────────────────────────────────────────────────
describe('GET /api/repos/:id/status', () => {
  test('returns status, last_analyzed and last_error', async () => {
    const token = await signupAndGetToken();
    mockAuthUser();
    query.mockResolvedValueOnce({ rows: [{
      status: 'failed', last_analyzed: null, last_error: 'GitHub rate limit hit.',
    }] });
    const res = await request(app)
      .get('/api/repos/repo-1/status')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('failed');
    expect(res.body.last_error).toContain('rate limit');
  });
});

// ─── Unknown routes ───────────────────────────────────────────────────────────
describe('Unknown routes', () => {
  test('GET unknown → 404', async () => {
    const res = await request(app).get('/api/nonexistent');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  test('POST unknown → 404', async () => {
    const res = await request(app).post('/api/unknown-route');
    expect(res.status).toBe(404);
  });
});
