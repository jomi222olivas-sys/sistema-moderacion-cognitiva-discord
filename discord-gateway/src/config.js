'use strict';

require('dotenv').config();

/**
 * Fail fast at startup if a required environment variable is missing.
 */
function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

module.exports = {
  discord: {
    token: requireEnv('DISCORD_TOKEN'),
    clientId: requireEnv('DISCORD_CLIENT_ID'),
  },

  redis: {
    url: requireEnv('REDIS_URL'),
    streams: {
      // discord-gateway → nlp-service: raw messages waiting for analysis
      messages: 'modbot:stream:messages',
      // nlp-service → discord-gateway: resolved moderation actions to execute
      actions: 'modbot:stream:actions',
    },
  },

  api: {
    url: requireEnv('MODERATION_API_URL'),
    key: requireEnv('MODERATION_API_KEY'),
  },

  moderation: {
    autoModThreshold: parseFloat(process.env.TOXICITY_THRESHOLD || '0.7'),
    // How many previous messages to include for context-aware analysis
    contextWindowSize: parseInt(process.env.CONTEXT_WINDOW_SIZE || '5', 10),
    // Ignore messages older than this (ms) — prevents replaying old events on restart
    maxMessageAgeMs: parseInt(process.env.MAX_MESSAGE_AGE_MS || '30000', 10),
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
  },
};
