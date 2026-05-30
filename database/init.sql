-- =================================================================
-- Discord Cognitive Moderation Bot — Database Schema
-- PostgreSQL 16
-- Executed automatically by Docker on first container start.
-- =================================================================

-- ── Extensions ───────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- UUID / gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pg_trgm";   -- Trigram index for fuzzy text search

-- =================================================================
-- TABLES
-- =================================================================

-- ── guilds ───────────────────────────────────────────────────
-- One row per Discord server the bot has joined.
CREATE TABLE IF NOT EXISTS guilds (
    id         VARCHAR(20)  PRIMARY KEY,          -- Discord snowflake
    name       VARCHAR(100),
    -- Stores per-guild overrides: toxicity_threshold, enabled_actions,
    -- log_channel_id, exempt_roles, etc.
    config     JSONB        NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ── infraction_users ─────────────────────────────────────────
-- Tracks aggregate infraction counts per user per guild.
-- Queried by the NLP service context multiplier and the dashboard.
CREATE TABLE IF NOT EXISTS infraction_users (
    id               BIGSERIAL   PRIMARY KEY,
    guild_id         VARCHAR(20) NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    discord_user_id  VARCHAR(20) NOT NULL,
    total_infractions INT        NOT NULL DEFAULT 0,
    last_infraction   TIMESTAMPTZ,
    is_banned         BOOLEAN    NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (guild_id, discord_user_id)
);

CREATE INDEX idx_infraction_users_lookup
    ON infraction_users (guild_id, discord_user_id);

-- ── infractions ──────────────────────────────────────────────
-- Immutable audit trail. Never UPDATE or DELETE rows here.
CREATE TABLE IF NOT EXISTS infractions (
    id             BIGSERIAL    PRIMARY KEY,
    guild_id       VARCHAR(20)  NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    target_user_id VARCHAR(20)  NOT NULL,
    moderator_id   VARCHAR(20)  NOT NULL DEFAULT 'AI_SYSTEM',
    action_type    VARCHAR(20)  NOT NULL
                   CHECK (action_type IN ('WARN','MUTE','KICK','BAN','DELETE_MESSAGE')),
    reason         TEXT,
    duration_ms    BIGINT,                 -- MUTE duration in milliseconds
    message_id     VARCHAR(20),
    channel_id     VARCHAR(20),

    -- AI pipeline metadata (stored for model evaluation / drift detection)
    composite_score NUMERIC(5,4)
                    CHECK (composite_score IS NULL OR composite_score BETWEEN 0 AND 1),
    confidence      NUMERIC(5,4)
                    CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),

    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_infractions_guild       ON infractions (guild_id);
CREATE INDEX idx_infractions_target      ON infractions (guild_id, target_user_id);
CREATE INDEX idx_infractions_created     ON infractions (created_at DESC);
CREATE INDEX idx_infractions_action_type ON infractions (action_type);

-- ── audit_log ────────────────────────────────────────────────
-- System-wide append-only operations log (schema changes, config
-- updates, manual overrides, etc.). Never modify existing rows.
CREATE TABLE IF NOT EXISTS audit_log (
    id         BIGSERIAL    PRIMARY KEY,
    guild_id   VARCHAR(20),
    actor_id   VARCHAR(20)  NOT NULL,
    operation  VARCHAR(50)  NOT NULL,
    target_id  VARCHAR(20),
    details    JSONB,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_log_guild
    ON audit_log (guild_id, created_at DESC);

-- =================================================================
-- TRIGGERS
-- =================================================================

CREATE OR REPLACE FUNCTION _set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE TRIGGER guilds_updated_at
    BEFORE UPDATE ON guilds
    FOR EACH ROW EXECUTE FUNCTION _set_updated_at();
