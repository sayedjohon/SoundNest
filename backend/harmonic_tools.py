"""Harmonic wheel mappings, pitch-shift-to-key calculator, and compatibility helpers.

Adapted from the open-ended cloud-agent design with zero external dependencies.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

PitchMode = Literal["major", "minor"]

PITCH_NAMES_SHARP: tuple[str, ...] = (
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
)

# Verified Camelot Wheel mapping: (pitch_class, mode) -> Camelot code
KEY_TO_CAMELOT: dict[tuple[int, PitchMode], str] = {
    (8, "minor"): "1A",  (11, "major"): "1B",
    (3, "minor"): "2A",  (6, "major"): "2B",
    (10, "minor"): "3A", (1, "major"): "3B",
    (5, "minor"): "4A",  (8, "major"): "4B",
    (0, "minor"): "5A",  (3, "major"): "5B",
    (7, "minor"): "6A",  (10, "major"): "6B",
    (2, "minor"): "7A",  (5, "major"): "7B",
    (9, "minor"): "8A",  (0, "major"): "8B",
    (4, "minor"): "9A",  (7, "major"): "9B",
    (11, "minor"): "10A", (2, "major"): "10B",
    (6, "minor"): "11A", (9, "major"): "11B",
    (1, "minor"): "12A", (4, "major"): "12B",
}

CAMELOT_TO_KEY: dict[str, tuple[int, PitchMode]] = {v: k for k, v in KEY_TO_CAMELOT.items()}

# Open Key notation (Traktor / Resonic trademark-free alternative): 1d=C major, 1m=A minor
KEY_TO_OPEN_KEY: dict[tuple[int, PitchMode], str] = {
    (0, "major"): "1d",  (9, "minor"): "1m",
    (7, "major"): "2d",  (4, "minor"): "2m",
    (2, "major"): "3d",  (11, "minor"): "3m",
    (9, "major"): "4d",  (6, "minor"): "4m",
    (4, "major"): "5d",  (1, "minor"): "5m",
    (11, "major"): "6d", (8, "minor"): "6m",
    (6, "major"): "7d",  (3, "minor"): "7m",
    (1, "major"): "8d",  (10, "minor"): "8m",
    (8, "major"): "9d",  (5, "minor"): "9m",
    (3, "major"): "10d", (0, "minor"): "10m",
    (10, "major"): "11d", (7, "minor"): "11m",
    (5, "major"): "12d", (2, "minor"): "12m",
}

CANONICAL_KEY_NAME: dict[tuple[int, PitchMode], str] = {
    (0, "major"): "C major",   (0, "minor"): "C minor",
    (1, "major"): "Db major",  (1, "minor"): "C# minor",
    (2, "major"): "D major",   (2, "minor"): "D minor",
    (3, "major"): "Eb major",  (3, "minor"): "Eb minor",
    (4, "major"): "E major",   (4, "minor"): "E minor",
    (5, "major"): "F major",   (5, "minor"): "F minor",
    (6, "major"): "F# major",  (6, "minor"): "F# minor",
    (7, "major"): "G major",   (7, "minor"): "G minor",
    (8, "major"): "Ab major",  (8, "minor"): "G# minor",
    (9, "major"): "A major",   (9, "minor"): "A minor",
    (10, "major"): "Bb major", (10, "minor"): "Bb minor",
    (11, "major"): "B major",  (11, "minor"): "B minor",
}

NOTE_ALIASES: dict[str, int] = {
    "c": 0, "b#": 0,
    "c#": 1, "db": 1,
    "d": 2,
    "d#": 3, "eb": 3,
    "e": 4, "fb": 4,
    "f": 5, "e#": 5,
    "f#": 6, "gb": 6,
    "g": 7,
    "g#": 8, "ab": 8,
    "a": 9,
    "a#": 10, "bb": 10,
    "b": 11, "cb": 11,
}

_CAMELOT_RE = re.compile(r"^(1[0-2]|[1-9])([AB])$")


def canonical_key_name(pitch_class: int, mode: PitchMode) -> str:
    return CANONICAL_KEY_NAME[(pitch_class % 12, mode)]


def open_key_for(pitch_class: int, mode: PitchMode) -> str:
    return KEY_TO_OPEN_KEY[(pitch_class % 12, mode)]


def relative_key_tuple(pitch_class: int, mode: PitchMode) -> tuple[int, PitchMode]:
    if mode == "major":
        return ((pitch_class - 3) % 12, "minor")
    return ((pitch_class + 3) % 12, "major")


def normalize_camelot(code: str | None) -> str | None:
    if not code:
        return None
    cleaned = code.strip().upper()
    return cleaned if _CAMELOT_RE.match(cleaned) else None


def compatible_camelot_codes(
    camelot: str,
    include_energy_boost: bool = False,
) -> dict[str, list[str]]:
    """Return Camelot wheel compatibility tiers for a given Camelot code (e.g. '8A')."""
    norm = normalize_camelot(camelot)
    if not norm:
        return {"exact": [], "relative": [], "neighbor": [], "energy_boost": [], "all": []}

    num = int(norm[:-1])
    letter = norm[-1]
    other_letter = "B" if letter == "A" else "A"

    prev_num = 12 if num == 1 else num - 1
    next_num = 1 if num == 12 else num + 1
    boost_num = ((num + 1) % 12) + 1

    exact = [norm]
    rel = [f"{num}{other_letter}"]
    neighbor = [f"{prev_num}{letter}", f"{next_num}{letter}"]
    boost = [f"{boost_num}{letter}"] if include_energy_boost else []

    return {
        "exact": exact,
        "relative": rel,
        "neighbor": neighbor,
        "energy_boost": boost,
        "all": exact + rel + neighbor + boost,
    }


def parse_key_string(text: str) -> tuple[int, PitchMode] | None:
    """Parse canonical or shorthand key strings like 'E major', 'Am', 'F# min', '8A'."""
    s = (
        text.strip()
        .replace("\u266f", "#")
        .replace("\u266d", "b")
    )
    if not s:
        return None
    cam = normalize_camelot(s)
    if cam and cam in CAMELOT_TO_KEY:
        return CAMELOT_TO_KEY[cam]

    m = re.match(r"^([A-Ga-g][#b]?)\s*(major|maj|minor|min|m)?$", s, re.IGNORECASE)
    if not m:
        return None
    root_raw = m.group(1).lower()
    mode_raw = (m.group(2) or "major").lower()
    if root_raw not in NOTE_ALIASES:
        return None
    mode: PitchMode = "minor" if mode_raw in ("minor", "min", "m") else "major"
    return (NOTE_ALIASES[root_raw], mode)


@dataclass(frozen=True)
class PitchShiftPlan:
    """Shortest-path pitch shift to match a source clip to a target musical key."""

    source_key: str
    target_key: str
    semitones: int
    cents: int
    total_semitones: float
    varispeed_bpm: float | None = None
    note: str = ""

    def to_dict(self) -> dict[str, object]:
        return {
            "source_key": self.source_key,
            "target_key": self.target_key,
            "semitones": self.semitones,
            "cents": self.cents,
            "total_semitones": self.total_semitones,
            "varispeed_bpm": self.varispeed_bpm,
            "note": self.note,
        }


def compute_pitch_shift_to_key(
    source_pitch_class: int,
    source_mode: PitchMode,
    target_pitch_class: int,
    target_mode: PitchMode,
    source_tuning_cents: float = 0.0,
    source_bpm: float | None = None,
) -> PitchShiftPlan:
    """Compute shortest-path semitone + cents shift (fits SoundNest's `pitch` DSP module).

    If source and target modes differ, aligns to the target's relative key of the same mode
    so harmonies remain diatonically compatible without distorting the minor/major third.
    """
    effective_target_pc = target_pitch_class % 12
    note = "Direct root match"
    if source_mode != target_mode:
        effective_target_pc, _ = relative_key_tuple(target_pitch_class, target_mode)
        rel_name = canonical_key_name(effective_target_pc, source_mode)
        note = f"Aligned to relative {rel_name} to preserve {source_mode} mode"

    delta = (effective_target_pc - (source_pitch_class % 12)) % 12
    if delta > 6:
        delta -= 12

    cents = int(round(-max(-50.0, min(50.0, source_tuning_cents))))
    total_st = delta + cents / 100.0
    varispeed_bpm = (
        round(source_bpm * (2.0 ** (total_st / 12.0)), 1)
        if source_bpm and source_bpm > 0
        else None
    )

    return PitchShiftPlan(
        source_key=canonical_key_name(source_pitch_class, source_mode),
        target_key=canonical_key_name(target_pitch_class, target_mode),
        semitones=delta,
        cents=cents,
        total_semitones=round(total_st, 2),
        varispeed_bpm=varispeed_bpm,
        note=note,
    )
