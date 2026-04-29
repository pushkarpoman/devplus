const rateLimit = require('express-rate-limit');
const logger = require('../utils/logger');

// Disable rate limiting entirely in test environment
const isTest = process.env.NODE_ENV === 'test';

const createLimiter = (windowMs, max, message) => {
  if (isTest) {
    // In test mode return a no-op middleware
    return (_req, _res, next) => next();
  }
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: message },
    handler: (req, res, _next, options) => {
      logger.warn(`Rate limit hit: ${req.ip} on ${req.path}`);
      res.status(429).json(options.message);
    },
  });
};

const apiLimiter = createLimiter(
  parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  parseInt(process.env.RATE_LIMIT_MAX) || 100,
  'Too many requests. Please try again later.'
);

const authLimiter = createLimiter(
  15 * 60 * 1000, 10,
  'Too many authentication attempts. Try again in 15 minutes.'
);

const analysisLimiter = createLimiter(
  60 * 60 * 1000, 20,
  'Too many analysis requests. Limit is 20 per hour.'
);

module.exports = { apiLimiter, authLimiter, analysisLimiter };
