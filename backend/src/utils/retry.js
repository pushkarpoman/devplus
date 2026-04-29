/**
 * utils/retry.js
 *
 * Production-grade retry helper with exponential backoff.
 * Used for GitHub API calls and any external I/O that can transiently fail.
 *
 * DATA FLOW:
 *   caller → retry() → fn() → [success | retryable error → wait → fn() → ...]
 *                                         → non-retryable error → throw immediately
 */
const logger = require('./logger');

/**
 * Retry an async function with exponential backoff.
 *
 * @param {Function} fn          - async function to execute
 * @param {object}   opts
 * @param {number}   opts.attempts    - max total attempts (default 3)
 * @param {number}   opts.baseDelayMs - initial delay in ms (default 1000)
 * @param {number}   opts.maxDelayMs  - cap for delay (default 30 000)
 * @param {Function} opts.isRetryable - (err) => boolean; defaults to HTTP 429/5xx + network
 * @param {string}   opts.label       - context string for logging
 * @returns {Promise<any>}
 */
const retry = async (fn, opts = {}) => {
  const {
    attempts    = 3,
    baseDelayMs = 1000,
    maxDelayMs  = 30_000,
    isRetryable = defaultIsRetryable,
    label       = 'operation',
  } = opts;

  let lastErr;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;

      // Detect GitHub rate-limit reset header
      const retryAfterSec = err?.response?.headers?.['retry-after'];
      const isRateLimit    = err?.status === 429 || err?.status === 403;
      const retryable      = isRetryable(err);

      if (!retryable || attempt === attempts) {
        logger.warn(`[retry] ${label} – giving up after ${attempt} attempt(s): ${err.message}`);
        throw err;
      }

      // Use Retry-After header if GitHub sends one
      let delayMs = retryAfterSec
        ? parseInt(retryAfterSec, 10) * 1000
        : Math.min(baseDelayMs * Math.pow(2, attempt - 1), maxDelayMs);

      // Add jitter ±20% to avoid thundering herd
      delayMs = delayMs * (0.8 + Math.random() * 0.4);

      logger.warn(
        `[retry] ${label} – attempt ${attempt}/${attempts} failed (${err.message}). ` +
        `${isRateLimit ? 'Rate limited.' : ''} Retrying in ${Math.round(delayMs)}ms…`
      );

      await sleep(delayMs);
    }
  }

  throw lastErr;
};

/**
 * Default retryability check:
 *   - Network errors (ECONNRESET, ETIMEDOUT, ENOTFOUND)
 *   - HTTP 429 (rate limit) and 5xx server errors
 *   - NOT retried: 4xx client errors (except 429), auth errors
 */
const defaultIsRetryable = (err) => {
  const networkCodes = ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN'];
  if (networkCodes.includes(err.code)) return true;

  const status = err.status || err.response?.status;
  if (!status) return true; // Unknown error → retry
  if (status === 429) return true;
  if (status >= 500) return true;
  return false; // 4xx (except 429) → don't retry
};

/**
 * Retry specifically for GitHub API calls.
 * Adds GitHub-specific retryability: treat 403 as possible rate limit.
 */
const retryGitHub = (fn, label) =>
  retry(fn, {
    attempts:    3,
    baseDelayMs: 2000,
    maxDelayMs:  60_000,
    label:       `GitHub:${label}`,
    isRetryable: (err) => {
      // GitHub returns 403 for abuse-rate-limit (not just auth)
      if (err.status === 403) {
        const msg = err.message?.toLowerCase() || '';
        return msg.includes('rate limit') || msg.includes('abuse') || msg.includes('secondary');
      }
      return defaultIsRetryable(err);
    },
  });

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

module.exports = { retry, retryGitHub, sleep };
