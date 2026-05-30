'use strict';

const { Pool } = require('pg');
const logger   = require('../utils/logger');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max:                    20,
  idleTimeoutMillis:  30_000,
  connectionTimeoutMillis: 5_000,
  // Enable SSL only when the connection string explicitly requests it
  ssl:
    process.env.DATABASE_URL?.includes('sslmode=require')
      ? { rejectUnauthorized: true }
      : false,
});

pool.on('error', (err) =>
  logger.error('Unexpected PostgreSQL pool error', { error: err.message })
);

/**
 * Execute a parameterized query.
 * Uses $1, $2, … placeholders (PostgreSQL style).
 */
async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    logger.debug('Query executed', { ms: Date.now() - start, rows: result.rowCount });
    return result;
  } catch (error) {
    logger.error('Database query error', {
      error: error.message,
      query: text.substring(0, 120),
    });
    throw error;
  }
}

module.exports = { query, pool };
