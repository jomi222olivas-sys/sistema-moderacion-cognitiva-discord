'use strict';

const { Router } = require('express');
const Procedures = require('../db/procedures');
const logger     = require('../utils/logger');

const router = Router();

// ── POST /api/guilds ─────────────────────────────────────────
// Register or update a guild when the bot joins a new server.
router.post('/', async (req, res) => {
  const { guildId, guildName, config: guildConfig } = req.body;

  if (!guildId) {
    return res.status(400).json({ error: 'guildId is required' });
  }

  try {
    const guild = await Procedures.upsertGuildConfig(guildId, {
      name: guildName || '',
      ...(guildConfig || {}),
    });
    return res.status(201).json({ success: true, guild });
  } catch (error) {
    logger.error('Failed to upsert guild config', { error: error.message, guildId });
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET /api/guilds/:guildId/config ──────────────────────────
router.get('/:guildId/config', async (req, res) => {
  const { guildId } = req.params;

  try {
    const guild = await Procedures.getGuildConfig(guildId);
    if (!guild) {
      return res.status(404).json({ error: 'Guild not found' });
    }
    return res.json({ guild });
  } catch (error) {
    logger.error('Failed to get guild config', { error: error.message, guildId });
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
