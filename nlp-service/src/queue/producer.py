"""
Publishes resolved moderation actions to the Redis actions stream
for the Discord Gateway to consume and execute on Discord.
"""

import logging

import redis.asyncio as aioredis

from config import settings

logger = logging.getLogger(__name__)

ACTIONS_STREAM    = settings.redis_stream_actions
MAX_STREAM_LENGTH = 50_000


class ActionProducer:
    def __init__(self, redis_client: aioredis.Redis) -> None:
        self._redis = redis_client

    async def publish_action(
        self,
        *,
        guild_id:        str,
        channel_id:      str,
        message_id:      str,
        target_user_id:  str,
        action_type:     str,
        reason:          str,
        duration:        str = "0",
        composite_score: str = "0",
        confidence:      str = "0",
    ) -> str:
        """
        Append a moderation action to the actions stream.
        Returns the Redis stream entry ID.
        """
        entry_id = await self._redis.xadd(
            ACTIONS_STREAM,
            maxlen=MAX_STREAM_LENGTH,
            approximate=True,
            fields={
                "guildId":        guild_id,
                "channelId":      channel_id,
                "messageId":      message_id,
                "targetUserId":   target_user_id,
                "actionType":     action_type,
                "reason":         reason,
                "duration":       duration,
                "compositeScore": composite_score,
                "confidence":     confidence,
            },
        )

        logger.info(
            "Moderation action published",
            extra={
                "actionType":    action_type,
                "guildId":       guild_id,
                "targetUserId":  target_user_id,
                "score":         composite_score,
            },
        )
        return entry_id
