'use strict';

/**
 * Thin wrappers around PL/pgSQL stored procedures.
 *
 * All moderation writes go through stored procedures (defined in
 * database/stored_procedures.sql) for atomicity, auditability,
 * and to keep business logic inside the DB transaction boundary.
 */

const { query } = require('./connection');

const Procedures = {

  /**
   * Atomically record a moderation action.
   * Upserts guild + infraction_users, inserts infraction, writes audit log.
   * @returns {Object} The new infraction row.
   */
  async logModerationAction({
    guildId, targetUserId, moderatorId = 'AI_SYSTEM',
    actionType, reason, duration, compositeScore, confidence,
    messageId, channelId,
  }) {
    const result = await query(
      `SELECT * FROM log_moderation_action($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        guildId,
        targetUserId,
        moderatorId,
        actionType,
        reason || null,
        duration        != null ? parseInt(duration, 10)      : null,
        compositeScore  != null ? parseFloat(compositeScore)  : null,
        confidence      != null ? parseFloat(confidence)      : null,
        messageId       || null,
        channelId       || null,
      ]
    );
    return result.rows[0];
  },

  /** Return paginated infraction history for a user in a guild. */
  async getUserInfractions(guildId, userId, limit = 20, offset = 0) {
    const result = await query(
      `SELECT * FROM get_user_infractions($1,$2,$3,$4)`,
      [guildId, userId, limit, offset]
    );
    return result.rows;
  },

  /** Return aggregated moderation statistics for a guild. */
  async getGuildStats(guildId, days = 30) {
    const result = await query(
      `SELECT * FROM get_guild_moderation_stats($1,$2)`,
      [guildId, days]
    );
    return result.rows[0] || null;
  },

  /** Create or update a guild's configuration object. */
  async upsertGuildConfig(guildId, config) {
    const result = await query(
      `SELECT * FROM upsert_guild_config($1,$2)`,
      [guildId, JSON.stringify(config)]
    );
    return result.rows[0];
  },

  /** Retrieve a guild's stored configuration. */
  async getGuildConfig(guildId) {
    const result = await query(
      `SELECT * FROM get_guild_config($1)`,
      [guildId]
    );
    return result.rows[0] || null;
  },
};

module.exports = Procedures;
