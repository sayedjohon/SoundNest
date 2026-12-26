"""Extract explicit musical key and BPM hints from embedded metadata tags and filenames.

Strictly avoids ambiguous words (like English 'a' or 'am') and ignores RIFF 'IKEY'
(which stores general keywords, not musical key).
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

from .harmonic_tools import parse_key_string

# Unambiguous filename patterns: "MIN E", "MAJ E", "MIN A#_Bb", "_100BPM_Dm"
_MIN_MAJ_RE = re.compile(
    r"(?:^|[\s_\-/(\[])(MIN|MAJ)\s+([A-G]#_[A-G]b|[A-G][#b]?)(?=$|[\s_\-.)\]])",
    re.IGNORECASE,
)
_COMPACT_BPM_KEY_RE = re.compile(
    r"(?:^|[\s_\-])(\d{2,3}(?:\.\d+)?)\s*bpm[_\-\s]+([A-G][#b]?m?)(?=$|[\s_\-.)\]])",
    re.IGNORECASE,
)
_BPM_LABEL_RE = re.compile(
    r"(?:^|[\s_\-])(\d{2,3}(?:\.\d+)?)\s*bpm(?=$|[\s_\-.)\]])",
    re.IGNORECASE,
)

# True musical-key metadata tag names (NOT 'IKEY', which is RIFF Keywords!)
_KEY_TAG_KEYS = frozenset({"tkey", "initialkey", "initial_key", "key"})
_BPM_TAG_KEYS = frozenset({"tbpm", "bpm", "tempo"})


def _parse_bpm_value(raw: Any) -> float | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    m = re.match(r"^(\d{2,3}(?:\.\d+)?)", s)
    if not m:
        return None
    try:
        val = float(m.group(1))
    except ValueError:
        return None
    if not math.isfinite(val) or not (20.0 <= val <= 300.0):
        return None
    return round(val, 1)


def _normalize_dual_root(token: str) -> str:
    """Convert 'A#_Bb' -> 'Bb', 'C#_Db' -> 'C#', matching canonical library names."""
    if "_" not in token:
        return token
    sharp, flat = token.split("_", 1)
    # Canonical naming in harmonic_tools uses Bb, Eb, C#, F#, Ab/G#
    if sharp.upper() == "A#":
        return flat
    if sharp.upper() == "D#":
        return flat
    return sharp


def extract_explicit_musical_hints(
    path: str | Path,
    tags_json: str | dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return explicit {'key': (pitch_class, mode) | None, 'bpm': float | None, 'source': str | None}.

    Priority:
      1. Embedded metadata tags (TKEY / initialkey / TBPM / bpm)
      2. Explicit composer filename labels ('MIN E', 'MAJ E', '100BPM_Dm', '120 BPM')
    """
    key_tuple: tuple[int, str] | None = None
    bpm_val: float | None = None
    key_source: str | None = None
    bpm_source: str | None = None

    # 1. Embedded metadata tags
    tags: dict[str, Any] = {}
    if isinstance(tags_json, dict):
        tags = tags_json
    elif isinstance(tags_json, str) and tags_json.strip():
        try:
            loaded = json.loads(tags_json)
            if isinstance(loaded, dict):
                tags = loaded
        except Exception:
            tags = {}

    for k, v in tags.items():
        kl = str(k).strip().lower()
        if key_tuple is None and kl in _KEY_TAG_KEYS:
            parsed = parse_key_string(str(v))
            if parsed is not None:
                key_tuple = parsed
                key_source = f"tag:{k}"
        if bpm_val is None and kl in _BPM_TAG_KEYS:
            parsed_bpm = _parse_bpm_value(v)
            if parsed_bpm is not None:
                bpm_val = parsed_bpm
                bpm_source = f"tag:{k}"

    # 2. Explicit composer filename labels
    stem = Path(str(path)).stem

    if key_tuple is None:
        m = _MIN_MAJ_RE.search(stem)
        if m:
            mode = "minor" if m.group(1).upper() == "MIN" else "major"
            root = _normalize_dual_root(m.group(2))
            parsed = parse_key_string(f"{root} {mode}")
            if parsed is not None:
                key_tuple = parsed
                key_source = "filename"

    if key_tuple is None or bpm_val is None:
        mc = _COMPACT_BPM_KEY_RE.search(stem)
        if mc:
            if bpm_val is None:
                parsed_bpm = _parse_bpm_value(mc.group(1))
                if parsed_bpm is not None:
                    bpm_val = parsed_bpm
                    bpm_source = "filename"
            if key_tuple is None:
                parsed = parse_key_string(mc.group(2))
                if parsed is not None:
                    key_tuple = parsed
                    key_source = "filename"

    if bpm_val is None:
        mb = _BPM_LABEL_RE.search(stem)
        if mb:
            parsed_bpm = _parse_bpm_value(mb.group(1))
            if parsed_bpm is not None:
                bpm_val = parsed_bpm
                bpm_source = "filename"

    return {
        "key": key_tuple,
        "bpm": bpm_val,
        "key_source": key_source,
        "bpm_source": bpm_source,
    }


def apply_explicit_hints_to_record(
    record: Any,
    path: str | Path,
    tags_json: str | dict[str, Any] | None = None,
) -> bool:
    """Apply explicit key/BPM metadata or filename hints directly onto a MusicalRecord.

    Returns True if any field was updated from an explicit tag or filename label.
    """
    from .harmonic_tools import open_key_for
    from .musical import _canonical_key_fields

    hints = extract_explicit_musical_hints(path, tags_json)
    changed = False

    if hints["key"] is not None:
        pc, mode = hints["key"]
        name, short, root, camelot, relative = _canonical_key_fields(pc, mode)
        record.key_name = name
        record.key_short = short
        record.key_root = root
        record.key_mode = str(mode)
        record.camelot = camelot
        record.open_key = open_key_for(pc, mode)  # type: ignore[arg-type]
        record.relative_key = relative
        record.key_confidence = 1.0
        record.is_tonal = True
        changed = True

    if hints["bpm"] is not None:
        bpm = float(hints["bpm"])
        record.bpm = round(bpm, 1)
        record.bpm_confidence = 1.0
        record.is_rhythmic = True
        record.bpm_alt_half = round(bpm * 0.5, 1) if bpm >= 140.0 else None
        record.bpm_alt_double = round(bpm * 2.0, 1) if bpm <= 95.0 else None
        changed = True

    return changed
