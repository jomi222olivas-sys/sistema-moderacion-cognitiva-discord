'use strict';

/**
 * messageCreate.js — Core message capture event.
 *
 * For every message sent in a guild:
 *   1. Sanitizes and validates the payload
 *   2. Enriches it with a rolling context window (last N messages from same user)
 *   3. Publishes to the Redis messages stream for NLP analysis
 *
 * Context cache is in-process. For true multi-instance deployments,
 * replace with a Redis Hash keyed by guild:channel:user.
 */

const { Events } = require('discord.js');
const config = require('../config');
const logger = require('../utils/logger');

// In-process rolling context cache: contextKey → { messages: Array<{content, ts}> }
const _contextCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1_000; // 5 minutes

module.exports = {
  name: Events.MessageCreate,

  /**
   * @param {import('discord.js').Message} message
   * @param {{ producer: import('../queue/producer').MessageProducer }} deps
   */
  async execute(message, { producer }) {
    // Ignore bots, DMs, system messages, and stale events on reconnect
    if (message.author.bot) return;
    if (!message.guild) return;
    if (!message.content || message.content.length < 2) return;
    if (Date.now() - message.createdTimestamp > config.moderation.maxMessageAgeMs) return;

    const contextKey = `${message.guild.id}:${message.channel.id}:${message.author.id}`;
    const contextMessages = _getContext(contextKey);

    // Update context with the current message *before* queuing (so next message can use it)
    _addToContext(contextKey, message.content, message.createdTimestamp);

    try {
      await producer.publishMessage({
        messageId:       message.id,
        guildId:         message.guild.id,
        channelId:       message.channel.id,
        authorId:        message.author.id,
        authorTag:       message.author.tag,
        content:         message.content,
        timestamp:       message.createdTimestamp,
        contextMessages,
      });
    } catch (error) {
      logger.error('Failed to queue message for analysis', {
        error:     error.message,
        messageId: message.id,
        guildId:   message.guild.id,
      });
    }
  },
};

// ── Context cache helpers ──────────────────────────────────────

function _getContext(key) {
  const entry = _contextCache.get(key);
  if (!entry) return [];

  const now = Date.now();
  // Return fresh messages content only (oldest first)
  return entry.messages
    .filter((m) => now - m.ts < CACHE_TTL_MS)
    .slice(-config.moderation.contextWindowSize)
    .map((m) => m.content);
}

function _addToContext(key, content, ts) {
  const entry = _contextCache.get(key) || { messages: [] };
  entry.messages.push({ content, ts });

  // Keep only the last N*2 messages to bound memory
  const max = config.moderation.contextWindowSize * 2;
  if (entry.messages.length > max) {
    entry.messages = entry.messages.slice(-max);
  }
  _contextCache.set(key, entry);

  // Periodic GC: evict entries where all messages are stale
  if (_contextCache.size > 50_000) {
    const now = Date.now();
    for (const [k, v] of _contextCache) {
      if (v.messages.every((m) => now - m.ts > CACHE_TTL_MS)) {
        _contextCache.delete(k);
      }
    }
  }
}
