'use strict';

const { timingSafeEqual } = require('crypto');
const logger = require('../utils/logger');

const API_KEY = process.env.MODERATION_API_KEY;

if (!API_KEY || API_KEY.length < 32) {
  throw new Error(
    'MODERATION_API_KEY must be set and at least 32 characters long'
  );
}

// Pre-allocate a fixed-length buffer for the expected key to avoid
// leaking key length via timing on every request.
const _expectedBuf = Buffer.allocUnsafe(64);
_expectedBuf.fill(0);
Buffer.from(API_KEY).copy(_expectedBuf);

/**
 * Middleware: validates the x-api-key request header.
 *
 * Uses a constant-time comparison (crypto.timingSafeEqual) to prevent
 * timing-based enumeration attacks on the shared secret.
 */
function apiKeyAuth(req, res, next) {
  const provided = req.headers['x-api-key'];

  if (!provided) {
    logger.warn('Missing API key', { ip: req.ip, path: req.path });
    return res.status(401).json({ error: 'Missing API key' });
  }

  const providedBuf = Buffer.allocUnsafe(64);
  providedBuf.fill(0);
  Buffer.from(provided).copy(providedBuf);

  if (!timingSafeEqual(_expectedBuf, providedBuf)) {
    logger.warn('Invalid API key attempt', { ip: req.ip, path: req.path });
    return res.status(403).json({ error: 'Invalid API key' });
  }

  next();
}

module.exports = { apiKeyAuth };
