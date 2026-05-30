"""
NLP Service configuration.
Values are read from environment variables (with sane defaults).
"""

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # ── Redis ──────────────────────────────────────────────────
    redis_url: str = "redis://localhost:6379"
    redis_stream_messages: str = "modbot:stream:messages"
    redis_stream_actions:  str = "modbot:stream:actions"
    redis_consumer_group:  str = "nlp-service"
    redis_consumer_name:   str = "nlp-worker-1"

    # ── Moderation API ─────────────────────────────────────────
    moderation_api_url: str = "http://localhost:3000"
    moderation_api_key: str = ""

    # ── Model settings ─────────────────────────────────────────
    model_cache_dir: str = "/app/model_cache"
    # Composite score threshold to trigger moderation action
    toxicity_threshold:        float = 0.70
    # Threshold for KICK (vs MUTE)
    severe_toxicity_threshold: float = 0.85
    # Threshold for immediate BAN
    ban_threshold:             float = 0.95

    # ── Processing ─────────────────────────────────────────────
    batch_size:         int = 16
    max_content_length: int = 512   # Truncate before sending to BERT

    # ── Logging ────────────────────────────────────────────────
    log_level: str = "INFO"

    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
