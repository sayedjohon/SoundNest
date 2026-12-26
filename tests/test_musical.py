"""Unit tests for the offline musical analysis engine."""

from __future__ import annotations

import time

import numpy as np
import pytest

from backend.musical import (
    ANALYZER_VERSION,
    MusicalFeatures,
    camelot_for_key,
    extract_musical_features,
    normalize_key_filter,
)


def _sine(freq_hz: float, duration_s: float, sr: int = 48000, amp: float = 0.5) -> np.ndarray:
    t = np.arange(int(sr * duration_s), dtype=np.float32) / float(sr)
    return (amp * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)


def _chord(freqs_hz: list[float], duration_s: float, sr: int = 48000) -> np.ndarray:
    t = np.arange(int(sr * duration_s), dtype=np.float32) / float(sr)
    out = np.zeros_like(t)
    amp = 0.6 / max(1, len(freqs_hz))
    for f in freqs_hz:
        # Add subtle harmonics for realistic instrument timbre.
        out += amp * np.sin(2.0 * np.pi * f * t)
        out += (amp * 0.25) * np.sin(2.0 * np.pi * (2.0 * f) * t)
    return out.astype(np.float32)


def _click_track(bpm: float, duration_s: float, sr: int = 48000) -> np.ndarray:
    n = int(sr * duration_s)
    out = np.zeros(n, dtype=np.float32)
    interval = 60.0 / bpm
    hit_len = int(sr * 0.08)
    ht = np.arange(hit_len, dtype=np.float32) / float(sr)
    # Punchy kick-like pitch-dropped sine + crisp transient.
    kick = np.sin(2.0 * np.pi * (110.0 * np.exp(-ht * 25.0) + 45.0) * ht) * np.exp(-ht * 35.0)
    rng = np.random.default_rng(42)
    click = rng.normal(0.0, 0.2, hit_len).astype(np.float32) * np.exp(-ht * 120.0)
    hit = (0.8 * kick + click).astype(np.float32)

    beat_idx = 0
    while True:
        pos = int(round(beat_idx * interval * sr))
        if pos >= n:
            break
        end = min(n, pos + hit_len)
        out[pos:end] += hit[: end - pos]
        beat_idx += 1
    return np.clip(out, -1.0, 1.0)


def test_a4_sine_wave():
    sig = _sine(440.0, duration_s=2.0, sr=48000)
    feat = extract_musical_features(sig, sample_rate=48000)
    assert isinstance(feat, MusicalFeatures)
    assert feat.analyzer_version == ANALYZER_VERSION
    assert feat.is_tonal is True
    assert feat.dominant_note == "A4"
    assert feat.dominant_hz is not None
    assert abs(feat.dominant_hz - 440.0) < 2.0
    assert feat.tonality_score > 0.6
    assert feat.harmonic_ratio is not None and feat.harmonic_ratio > 0.6
    assert feat.brightness_hz is not None and 400.0 <= feat.brightness_hz <= 480.0
    assert feat.is_rhythmic is False
    assert feat.bpm is None
    d = feat.to_dict()
    assert d["dominant_note"] == "A4"


def test_e_major_triad():
    # E4, G#4, B4 (plus E3 bass for strong tonic grounding).
    sig = _chord([164.81, 329.63, 415.30, 493.88], duration_s=3.0, sr=48000)
    feat = extract_musical_features(sig, sample_rate=48000)
    assert feat.is_tonal is True
    assert feat.key_short == "E"
    assert feat.key_name == "E major"
    assert feat.key_mode == "major"
    assert feat.camelot == "12B"
    assert feat.relative_key == "C# minor"
    assert feat.key_confidence > 0.35


def test_e_minor_triad():
    # E3, E4, G4, B4.
    sig = _chord([164.81, 329.63, 392.00, 493.88], duration_s=3.0, sr=48000)
    feat = extract_musical_features(sig, sample_rate=48000)
    assert feat.is_tonal is True
    assert feat.key_short == "Em"
    assert feat.key_name == "E minor"
    assert feat.key_mode == "minor"
    assert feat.camelot == "9A"
    assert feat.relative_key == "G major"
    assert feat.key_confidence > 0.35
    assert feat.is_rhythmic is False
    assert feat.bpm is None


def test_c_major_chord_progression():
    # C - F - G - C progression.
    sr = 48000
    c_maj = _chord([130.81, 261.63, 329.63, 392.00], 1.0, sr)
    f_maj = _chord([174.61, 261.63, 349.23, 440.00], 1.0, sr)
    g_maj = _chord([196.00, 246.94, 293.66, 392.00], 1.0, sr)
    sig = np.concatenate([c_maj, f_maj, g_maj, c_maj])
    feat = extract_musical_features(sig, sample_rate=sr)
    assert feat.is_tonal is True
    assert feat.key_short == "C"
    assert feat.camelot == "8B"


def test_120_bpm_click_track():
    sig = _click_track(120.0, duration_s=8.0, sr=48000)
    feat = extract_musical_features(sig, sample_rate=48000)
    assert feat.is_rhythmic is True
    assert feat.bpm is not None
    assert abs(feat.bpm - 120.0) <= 2.0
    assert feat.bpm_confidence > 0.5
    assert feat.bpm_alt_half is None
    assert feat.bpm_alt_double is None


def test_v2_new_fields_and_bpm_alternatives():
    assert ANALYZER_VERSION == 2
    slow = _click_track(75.0, duration_s=10.0, sr=48000)
    f_slow = extract_musical_features(slow, sample_rate=48000)
    assert f_slow.is_rhythmic is True and f_slow.bpm is not None
    assert abs(f_slow.bpm - 75.0) <= 2.0
    assert f_slow.bpm_alt_double is not None and abs(f_slow.bpm_alt_double - 150.0) <= 4.0
    assert f_slow.bpm_alt_half is None

    fast = _click_track(160.0, duration_s=8.0, sr=48000)
    f_fast = extract_musical_features(fast, sample_rate=48000)
    assert f_fast.is_rhythmic is True and f_fast.bpm is not None
    assert abs(f_fast.bpm - 160.0) <= 2.0
    assert f_fast.bpm_alt_half is not None and abs(f_fast.bpm_alt_half - 80.0) <= 2.0

    # Detuned A4 (+20 cents).
    detuned_hz = 440.0 * (2.0 ** (20.0 / 1200.0))
    f_det = extract_musical_features(_sine(detuned_hz, duration_s=2.0, sr=48000), sample_rate=48000)
    assert f_det.is_tonal is True
    assert abs(f_det.tuning_cents - 20.0) <= 5.0
    assert f_det.open_key is not None
    d = f_det.to_dict()
    for k in ("open_key", "tuning_cents", "bpm_alt_half", "bpm_alt_double"):
        assert k in d


def test_white_noise_atonal_and_non_rhythmic():
    rng = np.random.default_rng(12345)
    noise = rng.normal(0.0, 0.25, 48000 * 5).astype(np.float32)
    feat = extract_musical_features(noise, sample_rate=48000)
    assert feat.is_tonal is False
    assert feat.key_name is None
    assert feat.key_short is None
    assert feat.camelot is None
    assert feat.dominant_note is None
    assert feat.dominant_hz is None
    assert feat.is_rhythmic is False
    assert feat.bpm is None


def test_silence_and_empty_array():
    empty_feat = extract_musical_features(np.array([], dtype=np.float32), sample_rate=48000)
    assert empty_feat.is_tonal is False
    assert empty_feat.key_name is None
    assert empty_feat.bpm is None

    silent = np.zeros(48000 * 3, dtype=np.float32)
    silent_feat = extract_musical_features(silent, sample_rate=48000)
    assert silent_feat.is_tonal is False
    assert silent_feat.key_name is None
    assert silent_feat.is_rhythmic is False
    assert silent_feat.bpm is None


def test_short_clip_and_nan_safety():
    short = _sine(440.0, duration_s=0.1, sr=48000)
    feat = extract_musical_features(short, sample_rate=48000)
    assert feat.bpm is None
    assert feat.is_rhythmic is False

    # Stereo array with NaN / Inf values should not throw.
    bad = np.stack([_sine(440.0, 1.0, 48000), _sine(440.0, 1.0, 48000)], axis=1)
    bad[100:110, 0] = np.nan
    bad[200:205, 1] = np.inf
    bad_feat = extract_musical_features(bad, sample_rate=48000)
    assert bad_feat.is_tonal is True
    assert bad_feat.dominant_note == "A4"


def test_long_90s_clip_fast_and_accurate():
    sr = 48000
    duration_s = 90.0
    # Combine an E minor chord pad with a 120 BPM kick pulse across 90 seconds.
    beat_sec = 0.5
    n_beats = int(duration_s / beat_sec)
    n_samples = int(sr * duration_s)
    t_beat = np.arange(int(sr * beat_sec), dtype=np.float32) / float(sr)
    kick = 0.55 * np.sin(2.0 * np.pi * (95.0 * np.exp(-t_beat * 28.0) + 45.0) * t_beat) * np.exp(-t_beat * 28.0)
    pad = (
        0.12 * np.sin(2.0 * np.pi * 164.81 * t_beat)
        + 0.14 * np.sin(2.0 * np.pi * 329.63 * t_beat)
        + 0.14 * np.sin(2.0 * np.pi * 392.00 * t_beat)
        + 0.14 * np.sin(2.0 * np.pi * 493.88 * t_beat)
    ).astype(np.float32)
    one_beat = (kick + pad).astype(np.float32)
    sig = np.tile(one_beat, n_beats)[:n_samples]

    t0 = time.perf_counter()
    feat = extract_musical_features(sig, sample_rate=sr)
    elapsed = time.perf_counter() - t0

    assert elapsed < 2.0, f"Long 90s clip took too long: {elapsed:.2f}s"
    assert feat.is_tonal is True
    assert feat.key_short == "Em"
    assert feat.camelot == "9A"
    assert feat.is_rhythmic is True
    assert feat.bpm is not None
    assert abs(feat.bpm - 120.0) <= 2.0


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("e minor", ("Em", "9A")),
        ("Emin", ("Em", "9A")),
        ("Em", ("Em", "9A")),
        ("9A", ("Em", "9A")),
        ("8b", ("C", "8B")),
        ("E major", ("E", "12B")),
        ("C", ("C", "8B")),
        ("f# minor", ("F#m", "11A")),
        ("F#m", ("F#m", "11A")),
        ("Gb minor", ("F#m", "11A")),
        ("Bb", ("Bb", "6B")),
        ("invalid", (None, None)),
        ("", (None, None)),
        ("13A", (None, None)),
    ],
)
def test_normalize_key_filter_and_camelot(raw: str, expected: tuple[str | None, str | None]):
    assert normalize_key_filter(raw) == expected
    assert camelot_for_key(raw) == expected[1]
