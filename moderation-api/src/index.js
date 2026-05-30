'use strict';

require('dotenv').config();

const express   = require('express');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');

const { apiKeyAuth }      = require('./middleware/auth');
const moderationRoutes    = require('./routes/moderation');
const statsRoutes         = require('./routes/stats');
const guildsRoutes        = require('./routes/guilds');
const { pool }            = require('./db/connection');
const logger              = require('./utils/logger');

const app  = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// ── Security headers (OWASP) ──────────────────────────────────
app.use(helmet());

// ── Body parsing (100 KB cap → mitigate large payload DoS) ───
app.use(express.json({ limit: '100kb' }));

// ── Trust Docker/nginx reverse-proxy for accurate client IPs ─
app.set('trust proxy', 1);

// ── Global rate limiter: 500 req / 60 s per IP ───────────────
app.use(
  rateLimit({
    windowMs:       60 * 1_000,
    max:            500,
    standardHeaders: true,
    legacyHeaders:  false,
    message:        { error: 'Too many requests, slow down' },
  })
);

// ── Health check (unauthenticated) ────────────────────────────
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', reason: 'database_unavailable' });
  }
});

// ── Protected API routes ──────────────────────────────────────
app.use('/api/moderation', apiKeyAuth, moderationRoutes);
app.use('/api/stats',      apiKeyAuth, statsRoutes);
app.use('/api/guilds',     apiKeyAuth, guildsRoutes);

// ── 404 ───────────────────────────────────────────────────────
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// ── Global error handler ──────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  logger.error('Unhandled Express error', { error: err.message, path: req.path });
  res.status(500).json({ error: 'Internal server error' });
});

// ── Start ─────────────────────────────────────────────────────
async function start() {
  try {
    await pool.query('SELECT NOW()');
    logger.info('Database connection verified');

    app.listen(PORT, '0.0.0.0', () => {
      logger.info(`Moderation API listening on port ${PORT}`);
    });
  } catch (error) {
    logger.error('Startup failed', { error: error.message });
    process.exit(1);
  }
}

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, draining connection pool...');
  await pool.end();
  process.exit(0);
});

start();
