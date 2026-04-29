/**
 * services/githubService.js
 *
 * GitHub REST API integration with:
 *   - Exponential backoff retry (via utils/retry)
 *   - Redis-backed caching (TTL: 1h for API data)
 *   - Rate limit detection and informative errors
 *   - Paginated commit fetching
 *   - Fallback strategies (main → master branch)
 *
 * DATA FLOW:
 *   Worker → githubService.getXxx()
 *          → checkCache → [HIT: return] / [MISS: octokit → cache → return]
 *          → on transient failure: retryGitHub() → backoff → retry
 *          → on rate limit: throw GitHubRateLimitError with reset time
 */
const { Octokit } = require('@octokit/rest');
const logger = require('../utils/logger');
const { retryGitHub } = require('../utils/retry');

// Lazy-load redis to avoid import cycles in tests
let _redis = null;
const getRedis = () => {
  if (!_redis) _redis = require('../config/redis').redis;
  return _redis;
};

// ─── Custom Error Types ───────────────────────────────────────────────────────
class GitHubRateLimitError extends Error {
  constructor(resetAt) {
    super(`GitHub API rate limit exceeded. Resets at ${resetAt}`);
    this.name = 'GitHubRateLimitError';
    this.resetAt = resetAt;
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

// ─── Cache Helpers ────────────────────────────────────────────────────────────
const CACHE_TTL = {
  repoInfo:     3600,
  commits:      3600,
  contributors: 3600,
  fileTree:     3600,
};

const cacheGet = async (key) => {
  try {
    const val = await getRedis().get(key);
    return val ? JSON.parse(val) : null;
  } catch { return null; }
};

const cacheSet = async (key, value, ttl) => {
  try { await getRedis().setex(key, ttl, JSON.stringify(value)); } catch {}
};

const cacheDel = async (pattern) => {
  try {
    const keys = await getRedis().keys(pattern);
    if (keys.length) await getRedis().del(...keys);
  } catch {}
};

// ─── GitHubService ────────────────────────────────────────────────────────────
class GitHubService {
  constructor() {
    this.octokit = new Octokit({
      auth:      process.env.GITHUB_TOKEN,
      userAgent: 'DevPulse/2.0.0',
    });
  }

  parseRepoUrl(url) {
    const match = url.match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/.*)?$/);
    if (!match) throw new Error('Invalid GitHub repository URL');
    return { owner: match[1], repo: match[2].replace('.git', '') };
  }

  async getRateLimit() {
    try {
      const { data } = await this.octokit.rateLimit.get();
      return data.rate;
    } catch { return null; }
  }

  _handleError(err, owner, repo) {
    if (err instanceof GitHubRateLimitError || err instanceof GitHubNotFoundError) throw err;
    if (err.status === 404) throw new GitHubNotFoundError(owner || '?', repo || '?');
    if (err.status === 403 || err.status === 429) {
      const resetEpoch = err.response?.headers?.['x-ratelimit-reset'];
      const resetAt = resetEpoch
        ? new Date(parseInt(resetEpoch, 10) * 1000).toISOString()
        : 'unknown';
      throw new GitHubRateLimitError(resetAt);
    }
    throw err;
  }

  async getRepoInfo(owner, repo) {
    const cacheKey = `gh:repo:${owner}:${repo}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      logger.debug(`[GitHub] Cache HIT: repoInfo ${owner}/${repo}`);
      return cached;
    }

    const data = await retryGitHub(async () => {
      try {
        const { data } = await this.octokit.repos.get({ owner, repo });
        return data;
      } catch (err) { this._handleError(err, owner, repo); }
    }, `getRepoInfo:${owner}/${repo}`);

    const result = {
      full_name:      data.full_name,
      description:    data.description,
      language:       data.language,
      stars:          data.stargazers_count,
      forks:          data.forks_count,
      open_issues:    data.open_issues_count,
      default_branch: data.default_branch,
      is_private:     data.private,
      github_created: data.created_at,
      github_updated: data.updated_at,
      homepage:       data.homepage,
      topics:         data.topics || [],
      size_kb:        data.size,
    };

    await cacheSet(cacheKey, result, CACHE_TTL.repoInfo);
    return result;
  }

  async getCommits(owner, repo, maxPages = 5) {
    const cacheKey = `gh:commits:${owner}:${repo}:p${maxPages}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      logger.debug(`[GitHub] Cache HIT: commits ${owner}/${repo} (${cached.length})`);
      return cached;
    }

    logger.info(`[GitHub] Fetching commits for ${owner}/${repo} (max ${maxPages * 100})...`);
    const commits = [];

    for (let page = 1; page <= maxPages; page++) {
      const pageData = await retryGitHub(async () => {
        try {
          const { data } = await this.octokit.repos.listCommits({
            owner, repo, per_page: 100, page,
          });
          return data;
        } catch (err) {
          if (err.status === 409) return []; // Empty repo
          this._handleError(err, owner, repo);
        }
      }, `getCommits:${owner}/${repo}:page${page}`);

      if (!pageData || !pageData.length) break;

      commits.push(...pageData.map((c) => ({
        sha:           c.sha,
        message:       (c.commit.message || '').substring(0, 500),
        author_name:   c.commit.author?.name,
        author_email:  c.commit.author?.email,
        author_login:  c.author?.login,
        committed_at:  c.commit.author?.date,
        additions:     0,
        deletions:     0,
        files_changed: 0,
      })));

      if (pageData.length < 100) break;
    }

    logger.info(`[GitHub] Fetched ${commits.length} commits for ${owner}/${repo}`);
    await cacheSet(cacheKey, commits, CACHE_TTL.commits);
    return commits;
  }

  async getContributors(owner, repo) {
    const cacheKey = `gh:contributors:${owner}:${repo}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      logger.debug(`[GitHub] Cache HIT: contributors ${owner}/${repo}`);
      return cached;
    }

    const result = await retryGitHub(async () => {
      try {
        const { data } = await this.octokit.repos.listContributors({
          owner, repo, per_page: 100,
        });
        return data.map((c) => ({
          login:        c.login,
          avatar_url:   c.avatar_url,
          profile_url:  c.html_url,
          commit_count: c.contributions,
        }));
      } catch (err) {
        if (err.status === 204) return [];
        this._handleError(err, owner, repo);
      }
    }, `getContributors:${owner}/${repo}`).catch((err) => {
      logger.warn(`[GitHub] getContributors degraded (${err.message}), returning []`);
      return [];
    });

    await cacheSet(cacheKey, result, CACHE_TTL.contributors);
    return result;
  }

  async getFileTree(owner, repo, branch = 'main') {
    const cacheKey = `gh:filetree:${owner}:${repo}:${branch}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      logger.debug(`[GitHub] Cache HIT: fileTree ${owner}/${repo}`);
      return cached;
    }

    const tryBranch = async (branchName) => {
      try {
        const { data } = await this.octokit.git.getTree({
          owner, repo, tree_sha: branchName, recursive: '1',
        });
        return data.tree
          .filter((f) => f.type === 'blob')
          .map((f) => ({ path: f.path, size: f.size || 0, sha: f.sha }))
          .slice(0, 2000);
      } catch (err) {
        if (err.status === 404 || err.status === 422) return null;
        this._handleError(err, owner, repo);
      }
    };

    let result = await retryGitHub(() => tryBranch(branch), `getFileTree:${owner}/${repo}`);
    if (!result && branch === 'main') {
      logger.debug('[GitHub] main not found, trying master');
      result = await retryGitHub(() => tryBranch('master'), `getFileTree:master`).catch(() => []);
    }

    const files = result || [];
    logger.info(`[GitHub] Fetched ${files.length} files for ${owner}/${repo}`);
    await cacheSet(cacheKey, files, CACHE_TTL.fileTree);
    return files;
  }

  async invalidateCache(owner, repo) {
    await Promise.all([
      cacheDel(`gh:repo:${owner}:${repo}`),
      cacheDel(`gh:commits:${owner}:${repo}:*`),
      cacheDel(`gh:contributors:${owner}:${repo}`),
      cacheDel(`gh:filetree:${owner}:${repo}:*`),
    ]);
    logger.info(`[GitHub] Cache invalidated for ${owner}/${repo}`);
  }

  async checkFilePresence(owner, repo, files) {
    const results = {};
    await Promise.allSettled(
      files.map(async (file) => {
        try {
          await this.octokit.repos.getContent({ owner, repo, path: file });
          results[file] = true;
        } catch { results[file] = false; }
      })
    );
    return results;
  }
}

const instance = new GitHubService();
module.exports = instance;
module.exports.GitHubRateLimitError = GitHubRateLimitError;
module.exports.GitHubNotFoundError  = GitHubNotFoundError;
