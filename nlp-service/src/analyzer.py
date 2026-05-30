"""
Core toxicity analysis pipeline.

Analysis stages (in order):
  1. Fast regex pre-filter  — zero-latency block of obvious hard violations
  2. Detoxify BERT scoring  — multi-label toxicity scores (0.0–1.0 per category)
  3. Context multiplier     — amplifies score for repeat offenders
  4. Composite score        — weighted average of all dimensions
  5. Action decision        — maps composite score to WARN / MUTE / KICK / BAN

The ML inference is offloaded to a ThreadPoolExecutor so it never blocks
the asyncio event loop.
"""

import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from src.models.toxicity_classifier import ToxicityClassifier
from src.utils.text_preprocessor import TextPreprocessor
from config import settings

logger = logging.getLogger(__name__)


@dataclass
class AnalysisResult:
    message_id: str
    guild_id:   str
    channel_id: str
    author_id:  str
    content:    str

    # Per-dimension Detoxify scores (0.0 – 1.0)
    toxicity:        float = 0.0
    severe_toxicity: float = 0.0
    obscene:         float = 0.0
    threat:          float = 0.0
    insult:          float = 0.0
    identity_hate:   float = 0.0

    # Final pipeline outputs
    composite_score:    float = 0.0
    context_multiplier: float = 1.0
    action:     str   = "NONE"   # NONE | WARN | MUTE | KICK | BAN
    reason:     str   = ""
    confidence: float = 0.0


class ToxicityAnalyzer:
    """
    Async-safe toxicity analyzer.
    CPU-bound ML inference runs in a dedicated thread pool.
    """

    def __init__(self) -> None:
        self.classifier:  ToxicityClassifier | None = None
        self.preprocessor = TextPreprocessor()
        # 4 threads = good balance for a 4-vCPU container
        self._executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="nlp")

    async def initialize(self) -> None:
        """Load the ML model without blocking the event loop."""
        loop = asyncio.get_event_loop()
        self.classifier = await loop.run_in_executor(
            self._executor, ToxicityClassifier
        )
        logger.info("ToxicityClassifier ready")

    async def analyze(
        self,
        message_id: str,
        guild_id:   str,
        channel_id: str,
        author_id:  str,
        content:    str,
        context_messages: list[str] | None = None,
    ) -> AnalysisResult:
        """
        Full analysis pipeline for a single Discord message.

        Args:
            context_messages: Previous messages from the same user in the same
                               channel (oldest first, max 5 recommended).
        """
        result = AnalysisResult(
            message_id=message_id,
            guild_id=guild_id,
            channel_id=channel_id,
            author_id=author_id,
            content=content,
        )

        # ── Stage 1: Fast pre-filter ──────────────────────────
        if self.preprocessor.is_obviously_toxic(content):
            result.toxicity        = 1.0
            result.composite_score = 1.0
            result.action          = "BAN"
            result.reason          = "Explicit prohibited content detected"
            result.confidence      = 0.99
            return result

        # ── Stage 2: Normalize text ───────────────────────────
        cleaned = self.preprocessor.clean(content)
        if not cleaned.strip():
            return result

        # ── Stage 3: ML inference (thread pool) ───────────────
        loop   = asyncio.get_event_loop()
        scores = await loop.run_in_executor(
            self._executor, self.classifier.predict, cleaned
        )

        result.toxicity        = scores["toxicity"]
        result.severe_toxicity = scores["severe_toxicity"]
        result.obscene         = scores["obscene"]
        result.threat          = scores["threat"]
        result.insult          = scores["insult"]
        result.identity_hate   = scores["identity_hate"]

        # ── Stage 4: Context multiplier ───────────────────────
        if context_messages:
            result.context_multiplier = await loop.run_in_executor(
                self._executor,
                self._compute_context_multiplier,
                context_messages,
                scores["toxicity"],
            )

        # ── Stage 5: Composite score ──────────────────────────
        result.composite_score = self._weighted_composite(scores, result.context_multiplier)

        # ── Stage 6: Action decision ──────────────────────────
        result.action, result.reason, result.confidence = self._decide_action(result)

        logger.debug(
            "Analysis complete",
            extra={
                "messageId": message_id,
                "composite": round(result.composite_score, 4),
                "action":    result.action,
            },
        )
        return result

    # ── Private helpers ────────────────────────────────────────

    def _compute_context_multiplier(
        self, context_messages: list[str], current_toxicity: float
    ) -> float:
        """
        Check if the user has a pattern of toxic behavior.
        Returns a score multiplier (>1.0 amplifies the composite score).
        Only activates when the current message is already suspicious.
        """
        if not context_messages or current_toxicity < 0.3:
            return 1.0

        prev_scores = [
            self.classifier.predict(self.preprocessor.clean(m))["toxicity"]
            for m in context_messages[-3:]
            if m.strip()
        ]
        if not prev_scores:
            return 1.0

        avg = sum(prev_scores) / len(prev_scores)
        if avg > 0.5:
            return 1.25   # Repeat offender: +25 %
        if avg > 0.3:
            return 1.10
        return 1.0

    @staticmethod
    def _weighted_composite(scores: dict, multiplier: float) -> float:
        """
        Weighted sum across all toxicity dimensions.
        Threat and identity_hate carry higher weight due to real-world severity.
        """
        weighted = (
            scores["toxicity"]        * 0.30 +
            scores["severe_toxicity"] * 0.25 +
            scores["threat"]          * 0.20 +
            scores["identity_hate"]   * 0.15 +
            scores["insult"]          * 0.05 +
            scores["obscene"]         * 0.05
        )
        return min(1.0, weighted * multiplier)

    @staticmethod
    def _decide_action(result: AnalysisResult) -> tuple[str, str, float]:
        """Map composite score and raw signals to a moderation action."""
        score = result.composite_score

        # Hard overrides for the most severe single-dimension signals
        if result.threat >= 0.80:
            return "BAN",  "Direct threat detected", result.threat
        if result.identity_hate >= 0.85:
            return "BAN",  "Hate speech targeting identity group", result.identity_hate

        if score >= settings.ban_threshold:
            return "BAN",  f"Extreme toxicity (score: {score:.2f})", score
        if score >= settings.severe_toxicity_threshold:
            return "KICK", f"Severe toxic behavior (score: {score:.2f})", score
        if score >= settings.toxicity_threshold:
            label = "Repeat toxic behavior" if result.context_multiplier > 1.1 else "Toxic content"
            return "MUTE", f"{label} (score: {score:.2f})", score
        if score >= 0.50:
            return "WARN", f"Borderline content (score: {score:.2f})", score

        return "NONE", "", score
