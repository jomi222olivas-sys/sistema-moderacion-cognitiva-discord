'use strict';

const Redis = require('ioredis');
const axios = require('axios');
const config = require('../config');
const logger = require('../utils/logger');

const ACTION_STREAM = config.redis.streams.actions;
const CONSUMER_GROUP = 'discord-gateway';
const CONSUMER_NAME = `gateway-${process.pid}`;

class QueueConsumer {
  /**
   * @param {import('discord.js').Client} discordClient
   */
  constructor(discordClient) {
    this.discordClient = discordClient;
    this.running = false;

    this._client = new Redis(config.redis.url, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 200, 5_000),
    });

    this._client.on('error', (err) =>
      logger.error('Redis consumer error', { error: err.message })
    );
  }

  async start() {
    await this._client.connect();

    // Ensure consumer group exists (MKSTREAM creates the stream if missing)
    try {
      await this._client.xgroup('CREATE', ACTION_STREAM, CONSUMER_GROUP, '$', 'MKSTREAM');
      logger.info('Created consumer group for actions stream');
    } catch (err) {
      if (!err.message.includes('BUSYGROUP')) throw err;
      logger.info('Joined existing actions consumer group');
    }

    this.running = true;
    logger.info('Action queue consumer started', { consumer: CONSUMER_NAME });
    this._pollLoop();
  }

  async _pollLoop() {
    while (this.running) {
      try {
        const results = await this._client.xreadgroup(
          'GROUP', CONSUMER_GROUP, CONSUMER_NAME,
          'COUNT', '10',
          'BLOCK', '5000',  // ms — yields to event loop while waiting
          'STREAMS', ACTION_STREAM, '>'
        );

        if (!results) continue;

        for (const [, entries] of results) {
          for (const [entryId, rawFields] of entries) {
            const action = this._parseFields(rawFields);
            await this._processAction(entryId, action);
          }
        }
      } catch (error) {
        if (this.running) {
          logger.error('Error in action poll loop', { error: error.message });
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
    }
  }

  /**
   * Execute a moderation action on Discord, then log it to the API.
   */
  async _processAction(entryId, action) {
    const { guildId, targetUserId, actionType, reason, duration, messageId, channelId } = action;

    try {
      const guild = this.discordClient.guilds.cache.get(guildId);
      if (!guild) {
        logger.warn('Guild not found for moderation action', { guildId, actionType });
        await this._client.xack(ACTION_STREAM, CONSUMER_GROUP, entryId);
        return;
      }

      // Always delete the offending message first
      if (messageId && channelId) {
        await this._deleteMessage(guild, channelId, messageId);
      }

      switch (actionType) {
        case 'WARN':  await this._warnUser(guild, targetUserId, reason); break;
        case 'MUTE':  await this._muteUser(guild, targetUserId, reason, parseInt(duration || '600000', 10)); break;
        case 'KICK':  await this._kickUser(guild, targetUserId, reason); break;
        case 'BAN':   await this._banUser(guild, targetUserId, reason); break;
        default:
          logger.warn('Unknown action type', { actionType });
      }

      await this._logActionToApi(action);
      await this._client.xack(ACTION_STREAM, CONSUMER_GROUP, entryId);
      logger.info('Moderation action executed', { actionType, guildId, targetUserId });
    } catch (error) {
      logger.error('Failed to execute moderation action', {
        error: error.message,
        actionType,
        guildId,
        targetUserId,
      });
      // Do NOT ACK — Redis will redeliver after PEL timeout so we can retry
    }
  }

  async _deleteMessage(guild, channelId, messageId) {
    const channel = guild.channels.cache.get(channelId);
    if (!channel) return;
    try {
      const msg = await channel.messages.fetch(messageId);
      await msg.delete();
    } catch {
      // Message already deleted — no action needed
    }
  }

  async _warnUser(guild, userId, reason) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return;
    // DM the user; ignore failures (DMs may be disabled)
    await member
      .send(`⚠️ **Warning** in **${guild.name}**:\n> ${reason}`)
      .catch(() => {});
  }

  async _muteUser(guild, userId, reason, durationMs) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || !member.moderatable) return;
    await member.timeout(durationMs, reason);
  }

  async _kickUser(guild, userId, reason) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || !member.kickable) return;
    await member.kick(reason);
  }

  async _banUser(guild, userId, reason) {
    // Fetch member softly — user may already be gone
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member && !member.bannable) return;
    await guild.members.ban(userId, { reason, deleteMessageSeconds: 86_400 });
  }

  async _logActionToApi(action) {
    try {
      await axios.post(`${config.api.url}/api/moderation/actions`, action, {
        headers: { 'x-api-key': config.api.key },
        timeout: 5_000,
      });
    } catch (error) {
      // Non-fatal — moderation was already executed; log and move on
      logger.error('Failed to log action to Moderation API', { error: error.message });
    }
  }

  _parseFields(fields) {
    const obj = {};
    for (let i = 0; i < fields.length; i += 2) {
      obj[fields[i]] = fields[i + 1];
    }
    return obj;
  }

  async stop() {
    this.running = false;
    await this._client.quit();
  }
}

module.exports = { QueueConsumer };
