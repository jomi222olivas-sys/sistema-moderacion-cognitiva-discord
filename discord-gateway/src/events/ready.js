'use strict';

const { Events, ActivityType } = require('discord.js');
const logger = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,

  execute(client) {
    const totalUsers = client.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0);

    logger.info('Discord Gateway online', {
      tag:    client.user.tag,
      guilds: client.guilds.cache.size,
      users:  totalUsers,
    });

    client.user.setPresence({
      activities: [{ name: 'for toxic behavior', type: ActivityType.Watching }],
      status: 'online',
    });
  },
};
