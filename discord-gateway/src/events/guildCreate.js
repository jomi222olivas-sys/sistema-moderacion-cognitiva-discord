'use strict';

const { Events } = require('discord.js');
const axios = require('axios');
const config = require('../config');
const logger = require('../utils/logger');

module.exports = {
  name: Events.GuildCreate,

  /**
   * Fires when the bot joins a new server.
   * Registers the guild in the Moderation API with default configuration.
   *
   * @param {import('discord.js').Guild} guild
   */
  async execute(guild) {
    logger.info('Bot joined new guild', {
      guildId:   guild.id,
      guildName: guild.name,
      members:   guild.memberCount,
    });

    try {
      await axios.post(
        `${config.api.url}/api/guilds`,
        {
          guildId:   guild.id,
          guildName: guild.name,
          config: {
            toxicity_threshold: config.moderation.autoModThreshold,
            enabled_actions:    ['WARN', 'MUTE', 'KICK', 'BAN'],
          },
        },
        {
          headers:  { 'x-api-key': config.api.key },
          timeout:  5_000,
        }
      );
      logger.info('Guild registered in Moderation API', { guildId: guild.id });
    } catch (error) {
      logger.error('Failed to register guild in Moderation API', {
        error:   error.message,
        guildId: guild.id,
      });
    }
  },
};
