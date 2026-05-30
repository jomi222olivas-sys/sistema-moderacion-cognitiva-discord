"""
BERT-based toxicity classifier wrapping the Detoxify library.

Model: unitary/multilingual-toxic-xlm-roberta
Architecture: XLM-RoBERTa (cross-lingual BERT variant)
Supported languages: EN, FR, ES, IT, PT, TR, RU

Output labels:
  toxicity, severe_toxicity, obscene, threat, insult, identity_attack
"""

import logging
from typing import TypedDict

from detoxify import Detoxify

logger = logging.getLogger(__name__)


class ToxicityScores(TypedDict):
    toxicity:        float
    severe_toxicity: float
    obscene:         float
    threat:          float
    insult:          float
    identity_hate:   float


class ToxicityClassifier:
    """
    Wraps Detoxify multilingual model for six-label toxicity scoring.

    Thread-safe for concurrent reads once __init__ completes.
    The model is loaded once and kept in memory for the service lifetime.
    """

    def __init__(self) -> None:
        logger.info("Loading Detoxify multilingual model (XLM-RoBERTa)...")
        # "multilingual" variant automatically uses the XLM-RoBERTa checkpoint
        self._model = Detoxify("multilingual")
        logger.info("Detoxify model loaded")

    def predict(self, text: str) -> ToxicityScores:
        """
        Run inference on a single preprocessed text string.

        Returns a dict of float scores in [0.0, 1.0] for each toxicity dimension.
        Falls back to zero scores on any runtime error to avoid blocking the pipeline.
        """
        if not text or not text.strip():
            return self._zero_scores()

        try:
            raw: dict = self._model.predict(text)
            return {
                "toxicity":        float(raw.get("toxicity",        0.0)),
                "severe_toxicity": float(raw.get("severe_toxicity", 0.0)),
                "obscene":         float(raw.get("obscene",         0.0)),
                "threat":          float(raw.get("threat",          0.0)),
                "insult":          float(raw.get("insult",          0.0)),
                # Detoxify calls it "identity_attack"; we normalise the key here
                "identity_hate":   float(raw.get("identity_attack", 0.0)),
            }
        except Exception:
            logger.exception(
                "Prediction error", extra={"text_preview": text[:80]}
            )
            return self._zero_scores()

    @staticmethod
    def _zero_scores() -> ToxicityScores:
        return {
            "toxicity":        0.0,
            "severe_toxicity": 0.0,
            "obscene":         0.0,
            "threat":          0.0,
            "insult":          0.0,
            "identity_hate":   0.0,
        }
