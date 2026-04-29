const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const logger = require('../utils/logger');

const redisConfig = {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
};

// Separate connection for BullMQ (required by bullmq)
const createConnection = () => {
  const url = process.env.REDIS_URL || 'redis://localhost:6379';
  const conn = new IORedis(url, redisConfig);

  conn.on('connect', () => logger.info('✅ Redis connected'));
  conn.on('error', (err) => logger.error('Redis connection error:', err.message));

  return conn;
};

// General-purpose Redis client for caching
const redis = createConnection();

// BullMQ queue for repository analysis jobs
const analysisQueue = new Queue('repo-analysis', {
  connection: createConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 50,
    removeOnFail: 20,
  },
});

/**
 * Cache helper: get or set
 * @param {string} key
 * @param {Function} fn - async function returning fresh data
 * @param {number} ttl - TTL in seconds (default 10 min)
 */
const getOrSet = async (key, fn, ttl = 600) => {
  try {
    const cached = await redis.get(key);
    if (cached) {
      logger.debug(`Cache HIT: ${key}`);
      return JSON.parse(cached);
    }
    logger.debug(`Cache MISS: ${key}`);
    const fresh = await fn();
    await redis.setex(key, ttl, JSON.stringify(fresh));
    return fresh;
  } catch (err) {
    logger.warn(`Cache error for ${key}:`, err.message);
    return fn(); // Fallback to fresh data
  }
};

const invalidate = async (pattern) => {
  const keys = await redis.keys(pattern);
  if (keys.length) await redis.del(...keys);
};

module.exports = { redis, analysisQueue, createConnection, getOrSet, invalidate };
