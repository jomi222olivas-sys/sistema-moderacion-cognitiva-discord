"""
NLP Service — Entry Point

Initializes the toxicity analyzer (loads ML models), then starts the
Redis Streams consumer that drives the analysis pipeline.
"""

import asyncio
import logging

from src.analyzer import ToxicityAnalyzer
from src.queue.consumer import StreamConsumer
from src.utils.logger import setup_logger
from config import settings


async def main() -> None:
    logger = setup_logger(__name__)
    logger.info("Starting NLP Service...")

    # Load Detoxify / XLM-RoBERTa model (CPU warm-up may take ~30 s on first run)
    logger.info("Loading toxicity models (this may take a moment on first run)...")
    analyzer = ToxicityAnalyzer()
    await analyzer.initialize()
    logger.info("Models loaded successfully")

    consumer = StreamConsumer(analyzer)
    try:
        await consumer.start()
    except asyncio.CancelledError:
        logger.info("Shutdown signal received")
    finally:
        await consumer.stop()
        logger.info("NLP Service stopped cleanly")


if __name__ == "__main__":
    asyncio.run(main())
