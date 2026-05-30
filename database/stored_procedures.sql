-- =================================================================
-- Discord Cognitive Moderation Bot — PL/pgSQL Stored Procedures
-- PostgreSQL 16
-- =================================================================

-- -----------------------------------------------------------------
-- log_moderation_action
--
-- Atomically records one moderation event:
--   1. INSERT guild (if not yet registered)
--   2. UPSERT infraction_users (increment counter, flag bans)
--   3. INSERT infractions row
--   4. INSERT audit_log entry
--
-- All four operations share one transaction — either all succeed
-- or all roll back, guaranteeing a consistent audit trail.
--
-- Returns: the newly inserted infractions row.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION log_moderation_action(
    p_guild_id        VARCHAR(20),
    p_target_user_id  VARCHAR(20),
    p_moderator_id    VARCHAR(20),
    p_action_type     VARCHAR(20),
    p_reason          TEXT,
    p_duration_ms     BIGINT       DEFAULT NULL,
    p_composite_score NUMERIC(5,4) DEFAULT NULL,
    p_confidence      NUMERIC(5,4) DEFAULT NULL,
    p_message_id      VARCHAR(20)  DEFAULT NULL,
    p_channel_id      VARCHAR(20)  DEFAULT NULL
)
RETURNS infractions
LANGUAGE plpgsql
SECURITY DEFINER   -- runs with definer's privileges; callers need only EXECUTE
AS $$
DECLARE
    v_infraction infractions%ROWTYPE;
BEGIN
    -- 1. Ensure guild record exists (bot may not have received guildCreate yet)
    INSERT INTO guilds (id)
    VALUES (p_guild_id)
    ON CONFLICT (id) DO NOTHING;

    -- 2. Upsert infraction_users
    INSERT INTO infraction_users (guild_id, discord_user_id, total_infractions, last_infraction)
    VALUES (p_guild_id, p_target_user_id, 1, NOW())
    ON CONFLICT (guild_id, discord_user_id) DO UPDATE
        SET total_infractions = infraction_users.total_infractions + 1,
            last_infraction   = NOW(),
            is_banned         = CASE
                                    WHEN p_action_type = 'BAN' THEN TRUE
                                    ELSE infraction_users.is_banned
                                END;

    -- 3. Insert infraction
    INSERT INTO infractions (
        guild_id, target_user_id, moderator_id, action_type,
        reason, duration_ms, composite_score, confidence,
        message_id, channel_id
    )
    VALUES (
        p_guild_id, p_target_user_id, p_moderator_id, p_action_type,
        p_reason, p_duration_ms, p_composite_score, p_confidence,
        p_message_id, p_channel_id
    )
    RETURNING * INTO v_infraction;

    -- 4. Audit log
    INSERT INTO audit_log (guild_id, actor_id, operation, target_id, details)
    VALUES (
        p_guild_id,
        p_moderator_id,
        'MODERATION_ACTION',
        p_target_user_id,
        jsonb_build_object(
            'infraction_id',   v_infraction.id,
            'action_type',     p_action_type,
            'composite_score', p_composite_score,
            'message_id',      p_message_id
        )
    );

    RETURN v_infraction;
END;
$$;


-- -----------------------------------------------------------------
-- get_user_infractions
-- Returns paginated infraction history for one user in one guild.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_user_infractions(
    p_guild_id VARCHAR(20),
    p_user_id  VARCHAR(20),
    p_limit    INT DEFAULT 20,
    p_offset   INT DEFAULT 0
)
RETURNS SETOF infractions
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
        SELECT *
        FROM   infractions
        WHERE  guild_id       = p_guild_id
          AND  target_user_id = p_user_id
        ORDER BY created_at DESC
        LIMIT  LEAST(p_limit, 100)   -- hard cap — callers cannot request more than 100
        OFFSET p_offset;
END;
$$;


-- -----------------------------------------------------------------
-- get_guild_moderation_stats
-- Aggregated action counts and average AI score for a guild
-- over the last N days. Used by the moderation dashboard.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_guild_moderation_stats(
    p_guild_id VARCHAR(20),
    p_days     INT DEFAULT 30
)
RETURNS TABLE (
    total_actions    BIGINT,
    warns            BIGINT,
    mutes            BIGINT,
    kicks            BIGINT,
    bans             BIGINT,
    deleted_messages BIGINT,
    unique_users     BIGINT,
    avg_score        NUMERIC(5,4),
    period_days      INT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
        SELECT
            COUNT(*)                                                    AS total_actions,
            COUNT(*) FILTER (WHERE action_type = 'WARN')               AS warns,
            COUNT(*) FILTER (WHERE action_type = 'MUTE')               AS mutes,
            COUNT(*) FILTER (WHERE action_type = 'KICK')               AS kicks,
            COUNT(*) FILTER (WHERE action_type = 'BAN')                AS bans,
            COUNT(*) FILTER (WHERE action_type = 'DELETE_MESSAGE')     AS deleted_messages,
            COUNT(DISTINCT target_user_id)                             AS unique_users,
            AVG(composite_score)::NUMERIC(5,4)                         AS avg_score,
            p_days                                                      AS period_days
        FROM infractions
        WHERE guild_id   = p_guild_id
          AND created_at >= NOW() - (p_days || ' days')::INTERVAL;
END;
$$;


-- -----------------------------------------------------------------
-- upsert_guild_config
-- Creates or replaces a guild's configuration JSON.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION upsert_guild_config(
    p_guild_id VARCHAR(20),
    p_config   JSONB
)
RETURNS guilds
LANGUAGE plpgsql
AS $$
DECLARE
    v_guild guilds%ROWTYPE;
BEGIN
    INSERT INTO guilds (id, config)
    VALUES (p_guild_id, p_config)
    ON CONFLICT (id) DO UPDATE
        SET config     = p_config,
            updated_at = NOW()
    RETURNING * INTO v_guild;

    RETURN v_guild;
END;
$$;


-- -----------------------------------------------------------------
-- get_guild_config
-- Returns the full guilds row for a given guild ID.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_guild_config(
    p_guild_id VARCHAR(20)
)
RETURNS guilds
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_guild guilds%ROWTYPE;
BEGIN
    SELECT * INTO v_guild FROM guilds WHERE id = p_guild_id;
    RETURN v_guild;
END;
$$;
