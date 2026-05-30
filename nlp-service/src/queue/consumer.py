"""
Redis Streams consumer for the NLP service.

Reads raw Discord messages from the messages stream, runs them through
the ToxicityAnalyzer, then hands off any required action to ActionProducer.
"""

import asyncio
import json
import logging
from typing import Optional

import redis.asyncio as aioredis

from src.analyzer import ToxicityAnalyzer, AnalysisResult
from src.queue.producer import ActionProducer
from config import settings

logger = logging.getLogger(__name__)

MESSAGES_STREAM = settings.redis_stream_messages
CONSUMER_GROUP  = settings.redis_consumer_group
CONSUMER_NAME   = settings.redis_consumer_name


class StreamConsumer:
    """
    Async Redis Streams consumer with consumer-group semantics.

    - Messages are ACKed only after successful processing.
    - Failed messages remain in the Pending Entries List (PEL) and will be
      redelivered after the visibility timeout, enabling automatic retry.
    - Batch processing: up to `settings.batch_size` messages per poll cycle,
      processed concurrently with asyncio.gather.
    """

    def __init__(self, analyzer: ToxicityAnalyzer) -> None:
        self.analyzer:       ToxicityAnalyzer     = analyzer
        self.redis:          Optional[aioredis.Redis] = None
        self.action_producer: Optional[ActionProducer] = None
        self.running:        bool = False

    async def start(self) -> None:
        self.redis = aioredis.from_url(
            settings.redis_url,
            encoding="utf-8",
            decode_responses=True,
        )
        self.action_producer = ActionProducer(self.redis)

        # Create consumer group (idempotent — BUSYGROUP error is expected on restart)
        try:
            await self.redis.xgroup_create(
                MESSAGES_STREAM, CONSUMER_GROUP, id="$", mkstream=True
            )
            logger.info("Consumer group created: %s", CONSUMER_GROUP)
        except aioredis.ResponseError as exc:
            if "BUSYGROUP" not in str(exc):
                raise
            logger.info("Rejoined existing consumer group: %s", CONSUMER_GROUP)

        self.running = True
        logger.info("NLP consumer listening on stream: %s", MESSAGES_STREAM)
        await self._consume_loop()

    async def _consume_loop(self) -> None:
        while self.running:
            try:
                entries = await self.redis.xreadgroup(
                    groupname=CONSUMER_GROUP,
                    consumername=CONSUMER_NAME,
                    streams={MESSAGES_STREAM: ">"},
                    count=settings.batch_size,
                    block=5_000,  # ms — long poll; yields event loop while idle
                )

                if not entries:
                    continue

                for _stream_name, messages in entries:
                    entry_ids = [eid for eid, _ in messages]
                    tasks     = [self._process_message(fields) for _, fields in messages]

                    results = await asyncio.gather(*tasks, return_exceptions=True)

                    ack_ids = []
                    for entry_id, result in zip(entry_ids, results):
                        if isinstance(result, Exception):
                            logger.error(
                                "Message processing failed",
                                exc_info=result,
                                extra={"entryId": entry_id},
                            )
                        else:
                            ack_ids.append(entry_id)

                    if ack_ids:
                        await self.redis.xack(MESSAGES_STREAM, CONSUMER_GROUP, *ack_ids)

            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error("Consumer loop error: %s", exc, exc_info=True)
                await asyncio.sleep(2)

    async def _process_message(self, fields: dict) -> AnalysisResult:
        context = json.loads(fields.get("contextMessages", "[]"))

        result = await self.analyzer.analyze(
            message_id=fields["messageId"],
            guild_id=fields["guildId"],
            channel_id=fields["channelId"],
            author_id=fields["authorId"],
            content=fields["content"],
            context_messages=context,
        )

        if result.action != "NONE":
            await self.action_producer.publish_action(
                guild_id=result.guild_id,
                channel_id=result.channel_id,
                message_id=result.message_id,
                target_user_id=result.author_id,
                action_type=result.action,
                reason=result.reason,
                duration=str(self._mute_duration_ms(result)),
                composite_score=str(round(result.composite_score, 4)),
                confidence=str(round(result.confidence, 4)),
            )

        return result

    @staticmethod
    def _mute_duration_ms(result: AnalysisResult) -> int:
        """Return timeout duration (ms) for MUTE actions; 0 for others."""
        if result.action != "MUTE":
            return 0
        if result.composite_score >= 0.80:
            return 24 * 60 * 60 * 1_000   # 24 h
        if result.composite_score >= 0.70:
            return 60 * 60 * 1_000        # 1 h
        return 10 * 60 * 1_000            # 10 min

    async def stop(self) -> None:
        self.running = False
        if self.redis:
            await self.redis.aclose()
