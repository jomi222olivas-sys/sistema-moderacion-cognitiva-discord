"""
Structured JSON logger for the NLP service.
"""

import logging
import sys

from pythonjsonlogger import jsonlogger
from config import settings


def setup_logger(name: str) -> logging.Logger:
    logger  = logging.getLogger(name)
    level   = getattr(logging, settings.log_level.upper(), logging.INFO)
    logger.setLevel(level)

    if not logger.handlers:
        handler   = logging.StreamHandler(sys.stdout)
        formatter = jsonlogger.JsonFormatter(
            fmt="%(asctime)s %(name)s %(levelname)s %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%S",
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)

    return logger
