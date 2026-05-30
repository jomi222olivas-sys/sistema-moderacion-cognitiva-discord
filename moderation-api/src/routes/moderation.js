'use strict';

const { Router } = require('express');
const Procedures = require('../db/procedures');
const logger     = require('../utils/logger');

const router = Router();

// ── POST /api/moderation/actions ──────────────────────────────
// Called by the Discord Gateway after executing a moderation action.
// Persists the action to the audit log via stored procedure.
router.post('/actions', async (req, res) => {
  const {
    guildId, targetUserId, actionType, reason,
    duration, compositeScore, confidence, messageId, channelId,
  } = req.body;

  if (!guildId || !targetUserId || !actionType) {
    return res
      .status(400)
      .json({ error: 'guildId, targetUserId, and actionType are required' });
  }

  const VALID_ACTIONS = new Set(['WARN', 'MUTE', 'KICK', 'BAN', 'DELETE_MESSAGE']);
  if (!VALID_ACTIONS.has(actionType)) {
    return res.status(400).json({ error: `Invalid actionType: ${actionType}` });
  }

  try {
    const infraction = await Procedures.logModerationAction({
      guildId, targetUserId, actionType, reason,
      duration, compositeScore, confidence, messageId, channelId,
    });

    logger.info('Moderation action logged', {
      infractionId: infraction.id,
      actionType,
      guildId,
    });
    return res.status(201).json({ success: true, infraction });
  } catch (error) {
    logger.error('Failed to log moderation action', { error: error.message });
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET /api/moderation/infractions/:guildId/:userId ──────────
// Returns paginated infraction history for a user in a guild.
router.get('/infractions/:guildId/:userId', async (req, res) => {
  const { guildId, userId } = req.params;
  const limit  = Math.min(parseInt(req.query.limit  || '20', 10), 100);
  const offset = Math.max(parseInt(req.query.offset || '0',  10), 0);

  try {
    const infractions = await Procedures.getUserInfractions(guildId, userId, limit, offset);
    return res.json({ infractions, count: infractions.length });
  } catch (error) {
    logger.error('Failed to get user infractions', { error: error.message });
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
