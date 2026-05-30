'use strict';

const Redis = require('ioredis');
const config = require('../config');
const logger = require('../utils/logger');

const STREAM_KEY = config.redis.streams.messages;
const MAX_STREAM_LENGTH = 100_000; // Cap to ~100k entries to bound memory

class MessageProducer {
  constructor() {
    this._client = new Redis(config.redis.url, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 200, 5_000),
    });

    this._client.on('error', (err) =>
      logger.error('Redis producer error', { error: err.message })
    );
    this._client.on('connect', () => logger.info('Redis producer connected'));
  }

  async connect() {
    await this._client.connect();
  }

  /**
   * Publish a Discord message to the NLP analysis stream.
   * Uses Redis Streams (XADD) for durability + consumer-group semantics.
   *
   * @param {Object} payload
   * @param {string} payload.messageId
   * @param {string} payload.guildId
   * @param {string} payload.channelId
   * @param {string} payload.authorId
   * @param {string} payload.authorTag
   * @param {string} payload.content
   * @param {number} payload.timestamp
   * @param {string[]} payload.contextMessages - last N messages from same user
   */
  async publishMessage(payload) {
    const fields = [
      'messageId',      payload.messageId,
      'guildId',        payload.guildId,
      'channelId',      payload.channelId,
      'authorId',       payload.authorId,
      'authorTag',      payload.authorTag,
      'content',        payload.content,
      'timestamp',      String(payload.timestamp),
      'contextMessages', JSON.stringify(payload.contextMessages || []),
    ];

    try {
      const streamId = await this._client.xadd(
        STREAM_KEY,
        'MAXLEN', '~', String(MAX_STREAM_LENGTH), // approximate trim
        '*',
        ...fields
      );
      logger.debug('Message published to stream', {
        streamId,
        guildId: payload.guildId,
      });
      return streamId;
    } catch (error) {
      logger.error('Failed to publish message', {
        error: error.message,
        messageId: payload.messageId,
      });
      throw error;
    }
  }

  async disconnect() {
    await this._client.quit();
  }
}

module.exports = { MessageProducer };
