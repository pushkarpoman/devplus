const { Pool } = require('pg');
const logger = require('../utils/logger');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

pool.on('connect', () => {
  logger.debug('New database client connected');
});

pool.on('error', (err) => {
  logger.error('Unexpected database pool error:', err);
});

/**
 * Execute a parameterized query
 * @param {string} text - SQL query string
 * @param {Array} params - Query parameters
 */
const query = async (text, params) => {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    logger.debug(`Query executed in ${duration}ms: ${text.substring(0, 80)}`);
    return result;
  } catch (err) {
    logger.error('Database query error:', { text, error: err.message });
    throw err;
  }
};

/**
 * Get a client from the pool (for transactions)
 */
const getClient = async () => {
  const client = await pool.connect();
  const originalQuery = client.query.bind(client);
  const release = client.release.bind(client);
  const timeout = setTimeout(() => {
    logger.error('A client has been checked out for more than 5 seconds!');
  }, 5000);
  client.query = (...args) => {
    clearTimeout(timeout);
    return originalQuery(...args);
  };
  client.release = () => {
    clearTimeout(timeout);
    client.query = originalQuery;
    client.release = release;
    return release();
  };
  return client;
};

/**
 * Run a function inside a transaction
 * @param {Function} fn - async function(client) => result
 */
const withTransaction = async (fn) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

/**
 * Test connection on startup
 */
const testConnection = async () => {
  try {
    const { rows } = await query('SELECT NOW() as time');
    logger.info(`✅ Database connected at ${rows[0].time}`);
  } catch (err) {
    logger.error('❌ Database connection failed:', err.message);
    process.exit(1);
  }
};

module.exports = { query, getClient, withTransaction, testConnection, pool };
