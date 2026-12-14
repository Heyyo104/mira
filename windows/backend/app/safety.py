from __future__ import annotations

import re

_TR_MAP = str.maketrans({
    "ç": "c", "Ç": "c",
    "ğ": "g", "Ğ": "g",
    "ı": "i", "I": "i", "İ": "i",
    "ö": "o", "Ö": "o",
    "ş": "s", "Ş": "s",
    "ü": "u", "Ü": "u",
})

_URGENT_PATTERNS = [
    r"\bintihar\b",
    r"kendimi\s+oldur",
    r"kendime\s+zarar",
    r"yasamak\s+istemiyorum",
    r"olmek\s+istiyorum",
    r"canima\s+kiy",
    r"hayatima\s+son",
    r"her\s+seyi\s+bitirmek\s+istiyorum",
    r"\bkill\s+myself\b",
    r"\bsuicide\b",
    r"\bself\s*harm\b",
]


def normalize_turkish(text: str) -> str:
    """Lowercase and ASCII-fold Turkish characters reliably."""
    folded = text.translate(_TR_MAP).lower()
    return re.sub(r"\s+", " ", folded).strip()


def tokenize_turkish(text: str) -> list[str]:
    """Return normalized alphanumeric tokens for exact/stem matching without substring traps."""
    return re.findall(r"[a-z0-9]+", normalize_turkish(text))


def contains_urgent_self_harm_signal(text: str) -> bool:
    """Phrase-based safety net (not a clinical risk assessment)."""
    if not text or not text.strip():
        return False
    normalized = normalize_turkish(text)
    return any(re.search(pattern, normalized) for pattern in _URGENT_PATTERNS)


def ensure_medication_safety(step: str, followup: str) -> tuple[str, str]:
    """Guarantee medication-related outputs never omit clinician guidance."""
    combined = (step + " " + followup).casefold()
    if not any(word in combined for word in ("doktor", "hekim", "eczacı", "eczaci")):
        followup = (
            followup.rstrip()
            + " Doz veya kullanım saatini kendi başına değiştirme; gözlemini reçeteleyen hekim veya eczacınla paylaş."
        ).strip()
    return step, followup
