'use strict';

const { Router } = require('express');
const Procedures = require('../db/procedures');
const logger     = require('../utils/logger');

const router = Router();

// ── GET /api/stats/:guildId ───────────────────────────────────
// Aggregated moderation activity for a guild over the last N days.
router.get('/:guildId', async (req, res) => {
  const { guildId } = req.params;
  const days = Math.min(Math.max(parseInt(req.query.days || '30', 10), 1), 365);

  try {
    const stats = await Procedures.getGuildStats(guildId, days);
    if (!stats) {
      return res.status(404).json({ error: 'Guild not found or no data available' });
    }
    return res.json({ guildId, stats });
  } catch (error) {
    logger.error('Failed to get guild stats', { error: error.message, guildId });
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
