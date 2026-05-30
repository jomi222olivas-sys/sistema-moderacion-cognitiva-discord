"""
Text preprocessing utilities for the NLP pipeline.

Handles Discord-specific formatting artifacts and provides a fast
regex-based pre-filter for obviously prohibited content, reducing
unnecessary ML inference overhead.
"""

import re
import unicodedata
import logging

logger = logging.getLogger(__name__)

# ── Pre-compiled patterns ──────────────────────────────────────
_DISCORD_MENTION_RE  = re.compile(r"<@!?(\d+)>|<#(\d+)>|<@&(\d+)>")
_DISCORD_EMOJI_RE    = re.compile(r"<a?:\w+:\d+>")
_URL_RE              = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
_REPEATED_CHAR_RE    = re.compile(r"(.)\1{4,}")   # 5+ repeated chars (spammy)
_WHITESPACE_RE       = re.compile(r"\s+")

# High-confidence hard-block list (zero-latency, pre-ML).
# In production, source this from a curated, regularly-updated database
# rather than a static pattern to avoid enumeration in source code.
_HARD_BLOCK_RE = re.compile(
    r"\b(n[i1!]gg[e3]r|f[a4]gg[o0]t|k[i1]k[e3]|ch[i1]nk|sp[i1]c)\b",
    re.IGNORECASE,
)


class TextPreprocessor:
    """
    Normalises Discord message text for ML inference.

    All methods are pure functions and are thread-safe.
    """

    def clean(self, text: str) -> str:
        """
        Normalise a Discord message for downstream ML inference.

        Operations (in order):
          1. Unicode NFKC normalisation (collapses lookalike characters)
          2. Strip Discord formatting: mentions, custom emojis, URLs
          3. Collapse excessive character repetition ("heeeey" → "hey")
          4. Normalise whitespace
          5. Truncate to model max context length
        """
        if not text:
            return ""

        # 1. Unicode normalisation — catches zalgo text and homoglyphs
        text = unicodedata.normalize("NFKC", text)

        # 2. Discord artifacts
        text = _DISCORD_MENTION_RE.sub("[user]", text)
        text = _DISCORD_EMOJI_RE.sub("", text)
        text = _URL_RE.sub("[url]", text)

        # 3. Repeated characters: "aaaaaaa" → "aa" (preserves mild emphasis)
        text = _REPEATED_CHAR_RE.sub(r"\1\1", text)

        # 4. Collapse whitespace
        text = _WHITESPACE_RE.sub(" ", text).strip()

        # 5. Truncate — XLM-RoBERTa max is 512 tokens; ~512 chars is a safe proxy
        return text[:512]

    @staticmethod
    def is_obviously_toxic(text: str) -> bool:
        """
        Zero-latency check for high-confidence violations.
        Returns True immediately for clear-cut cases, skipping ML inference.
        """
        return bool(_HARD_BLOCK_RE.search(text))
