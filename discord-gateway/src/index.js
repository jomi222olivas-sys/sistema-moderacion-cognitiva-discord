'use strict';

/**
 * Discord Gateway — Entry Point
 *
 * Bootstrap order:
 *   1. Connect Redis producer
 *   2. Register Discord event handlers (inject producer as dependency)
 *   3. Start Redis action consumer (after bot cache is ready)
 *   4. Login to Discord
 */

const path = require('path');
const fs   = require('fs');

const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');

const { MessageProducer } = require('./queue/producer');
const { QueueConsumer }   = require('./queue/consumer');
const config              = require('./config');
const logger              = require('./utils/logger');

// ── Discord Client ────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,  // Privileged — enable in Dev Portal
    GatewayIntentBits.GuildMembers,    // Privileged — enable in Dev Portal
    GatewayIntentBits.GuildModeration,
  ],
  partials: [Partials.Message, Partials.Channel],
  // Auto-sharding for 1 000+ guilds — Discord.js handles shard math automatically
  shards: 'auto',
});

client.commands = new Collection();

// ── Event Loader ──────────────────────────────────────────────
function loadEvents(producer) {
  const eventsDir  = path.join(__dirname, 'events');
  const eventFiles = fs.readdirSync(eventsDir).filter((f) => f.endsWith('.js'));

  for (const file of eventFiles) {
    const event   = require(path.join(eventsDir, file));
    // Inject shared dependencies (producer) so events stay testable
    const handler = (...args) => event.execute(...args, { producer });

    if (event.once) {
      client.once(event.name, handler);
    } else {
      client.on(event.name, handler);
    }
    logger.debug(`Event loaded: ${event.name}`);
  }
}

// ── Bootstrap ─────────────────────────────────────────────────
async function bootstrap() {
  const producer = new MessageProducer();
  const consumer = new QueueConsumer(client);

  try {
    await producer.connect();
    logger.info('Redis producer connected');

    loadEvents(producer);

    // Start the action consumer only after the guild cache is populated
    client.once('ready', async () => {
      await consumer.start();
      logger.info('Action consumer started');
    });

    await client.login(config.discord.token);
  } catch (error) {
    logger.error('Fatal error during bootstrap', {
      error: error.message,
      stack: error.stack,
    });
    process.exit(1);
  }
}

// ── Graceful Shutdown ─────────────────────────────────────────
process.on('SIGTERM', () => {
  logger.info('SIGTERM received — shutting down gracefully');
  client.destroy();
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', { reason: String(reason) });
});

bootstrap();
