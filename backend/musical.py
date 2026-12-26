"""Offline musical analysis engine: key, Camelot, dominant note, BPM, brightness, and HPSS ratio.

Uses pure NumPy and SciPy with no external ML or audio analysis frameworks.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any

import numpy as np
import numpy.typing as npt
from scipy.ndimage import maximum_filter1d, median_filter
from scipy.signal import find_peaks, resample_poly

from .harmonic_tools import open_key_for

ANALYZER_VERSION = 2

# Standard 12-TET pitch-class spellings oriented toward DJ / production naming.
_MAJOR_ROOTS: tuple[str, ...] = ("C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
_MINOR_ROOTS: tuple[str, ...] = ("C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
_NOTE_NAMES: tuple[str, ...] = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")

# Camelot Wheel codes indexed by pitch class (C=0 .. B=11).
_MAJOR_CAMELOT: tuple[str, ...] = ("8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B")
_MINOR_CAMELOT: tuple[str, ...] = ("5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A")

# Pitch-class aliases for flexible key parsing (lowercased, normalized).
_ROOT_TO_PC: dict[str, int] = {
    "c": 0, "b#": 0, "csharp": 1, "c#": 1, "db": 1, "dflat": 1,
    "d": 2, "dsharp": 3, "d#": 3, "eb": 3, "eflat": 3,
    "e": 4, "fb": 4, "f": 5, "e#": 5,
    "fsharp": 6, "f#": 6, "gb": 6, "gflat": 6,
    "g": 7, "gsharp": 8, "g#": 8, "ab": 8, "aflat": 8,
    "a": 9, "asharp": 10, "a#": 10, "bb": 10, "bflat": 10,
    "b": 11, "cb": 11,
}

# Build reverse lookup from Camelot code to (pitch_class, mode).
_CAMELOT_TO_KEY: dict[str, tuple[int, str]] = {}
for _pc in range(12):
    _CAMELOT_TO_KEY[_MAJOR_CAMELOT[_pc]] = (_pc, "major")
    _CAMELOT_TO_KEY[_MINOR_CAMELOT[_pc]] = (_pc, "minor")

# Krumhansl-Schmuckler & Temperley (1999) key profiles (C major / C minor).
_KS_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], dtype=np.float64)
_KS_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], dtype=np.float64)
_TEMP_MAJOR = np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0], dtype=np.float64)
_TEMP_MINOR = np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0], dtype=np.float64)


def _zscore_rows(mat: np.ndarray) -> np.ndarray:
    """Zero-mean, unit-norm each row for fast Pearson correlation via matmul."""
    centered = mat - np.mean(mat, axis=1, keepdims=True)
    norms = np.linalg.norm(centered, axis=1, keepdims=True)
    norms = np.where(norms > 1e-12, norms, 1.0)
    return centered / norms


def _build_profile_matrix(profile: np.ndarray) -> np.ndarray:
    return np.array([np.roll(profile, i) for i in range(12)], dtype=np.float64)


_KS_MAJ_Z = _zscore_rows(_build_profile_matrix(_KS_MAJOR))
_KS_MIN_Z = _zscore_rows(_build_profile_matrix(_KS_MINOR))
_TEMP_MAJ_Z = _zscore_rows(_build_profile_matrix(_TEMP_MAJOR))
_TEMP_MIN_Z = _zscore_rows(_build_profile_matrix(_TEMP_MINOR))

# Pre-combined normalized profile matrix: rows 0..11 major, rows 12..23 minor.
_COMBINED_PROFILES_Z = _zscore_rows(
    np.vstack(
        [
            0.5 * (_KS_MAJ_Z + _TEMP_MAJ_Z),
            0.5 * (_KS_MIN_Z + _TEMP_MIN_Z),
        ]
    )
)

_MIN_DURATION_S = 0.2
_MIN_BPM_DURATION_S = 2.0
_MIN_RMS = 1e-5
_CHROMA_FMIN = 65.0
_CHROMA_FMAX = 4200.0
_DOMINANT_FMIN = 55.0
_DOMINANT_FMAX = 4200.0
_BPM_MIN = 55.0
_BPM_MAX = 205.0
_TONALITY_THRESHOLD = 0.38
_MIN_HARMONIC_RATIO_FOR_TONAL = 0.30
_MAX_SFM_MAG_FOR_TONAL = 0.32
_MAX_CHROMA_ENTROPY_FOR_TONAL = 0.94
_MIN_CHROMA_PEAK_TO_MEAN_FOR_TONAL = 1.45
_RHYTHM_CONFIDENCE_THRESHOLD = 0.37

# Cached 48-band log-spaced SuperFlux triangular filterbanks keyed by rounded sample rate.
_SF_FB_CACHE: dict[int, np.ndarray] = {}


def _get_superflux_filterbank(n_fft: int, sr: float, n_bands: int = 48) -> np.ndarray:
    sr_key = int(round(sr))
    cached = _SF_FB_CACHE.get(sr_key)
    if cached is not None and cached.shape[1] == (n_fft // 2 + 1):
        return cached
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / float(sr_key))
    edges = np.geomspace(30.0, min(10000.0, sr_key * 0.48), n_bands + 2)
    fb = np.zeros((n_bands, len(freqs)), dtype=np.float64)
    for i in range(n_bands):
        lo, mid, hi = edges[i], edges[i + 1], edges[i + 2]
        up, down = (freqs >= lo) & (freqs <= mid), (freqs > mid) & (freqs <= hi)
        if mid > lo:
            fb[i, up] = (freqs[up] - lo) / (mid - lo)
        if hi > mid:
            fb[i, down] = (hi - freqs[down]) / (hi - mid)
    _SF_FB_CACHE[sr_key] = fb
    return fb


@dataclass(frozen=True)
class MusicalFeatures:
    """Structured musical metadata extracted from an audio waveform."""

    key_name: str | None = None
    key_short: str | None = None
    key_root: str | None = None
    key_mode: str | None = None
    camelot: str | None = None
    open_key: str | None = None
    relative_key: str | None = None
    key_confidence: float = 0.0
    is_tonal: bool = False
    tonality_score: float = 0.0
    dominant_note: str | None = None
    dominant_hz: float | None = None
    tuning_cents: float = 0.0
    bpm: float | None = None
    bpm_alt_half: float | None = None
    bpm_alt_double: float | None = None
    bpm_confidence: float = 0.0
    is_rhythmic: bool = False
    brightness_hz: float | None = None
    harmonic_ratio: float | None = None
    analyzer_version: int = ANALYZER_VERSION

    def to_dict(self) -> dict[str, Any]:
        return {
            "key_name": self.key_name,
            "key_short": self.key_short,
            "key_root": self.key_root,
            "key_mode": self.key_mode,
            "camelot": self.camelot,
            "open_key": self.open_key,
            "relative_key": self.relative_key,
            "key_confidence": self.key_confidence,
            "is_tonal": self.is_tonal,
            "tonality_score": self.tonality_score,
            "dominant_note": self.dominant_note,
            "dominant_hz": self.dominant_hz,
            "tuning_cents": self.tuning_cents,
            "bpm": self.bpm,
            "bpm_alt_half": self.bpm_alt_half,
            "bpm_alt_double": self.bpm_alt_double,
            "bpm_confidence": self.bpm_confidence,
            "is_rhythmic": self.is_rhythmic,
            "brightness_hz": self.brightness_hz,
            "harmonic_ratio": self.harmonic_ratio,
            "analyzer_version": self.analyzer_version,
        }


def _canonical_key_fields(pc: int, mode: str) -> tuple[str, str, str, str, str]:
    """Return (key_name, key_short, key_root, camelot, relative_key)."""
    pc = pc % 12
    if mode == "minor":
        root = _MINOR_ROOTS[pc]
        key_name = f"{root} minor"
        key_short = f"{root}m"
        camelot = _MINOR_CAMELOT[pc]
        rel_pc = (pc + 3) % 12
        relative_key = f"{_MAJOR_ROOTS[rel_pc]} major"
    else:
        root = _MAJOR_ROOTS[pc]
        key_name = f"{root} major"
        key_short = root
        camelot = _MAJOR_CAMELOT[pc]
        rel_pc = (pc + 9) % 12
        relative_key = f"{_MINOR_ROOTS[rel_pc]} minor"
    return key_name, key_short, root, camelot, relative_key


def normalize_key_filter(raw: str) -> tuple[str | None, str | None]:
    """Parse a user key or Camelot filter string into (key_short, camelot).

    Examples:
        "e minor" -> ("Em", "9A")
        "Emin" -> ("Em", "9A")
        "Em" -> ("Em", "9A")
        "E major" -> ("E", "12B")
        "Gb minor" -> ("F#m", "11A")
        "9A" -> ("Em", "9A")
        "8b" -> ("C", "8B")
        "invalid" -> (None, None)
    """
    if not raw or not isinstance(raw, str):
        return (None, None)

    cleaned = raw.strip()
    if not cleaned:
        return (None, None)

    # Check Camelot code first (e.g. "9A", "12b", "08B").
    cam_match = re.fullmatch(r"0*([1-9]|1[0-2])\s*([abAB])", cleaned)
    if cam_match:
        code = f"{int(cam_match.group(1))}{cam_match.group(2).upper()}"
        entry = _CAMELOT_TO_KEY.get(code)
        if entry is not None:
            pc, mode = entry
            _, key_short, _, camelot, _ = _canonical_key_fields(pc, mode)
            return (key_short, camelot)
        return (None, None)

    # Normalize Unicode accidentals and textual spellings.
    norm = cleaned.replace("♯", "#").replace("♭", "b")
    norm = re.sub(r"[\s_\-]+", " ", norm).strip()
    match = re.fullmatch(
        r"([a-gA-G])\s*(#|b|sharp|flat)?\s*(maj|major|min|minor|m)?",
        norm,
        flags=re.IGNORECASE,
    )
    if not match:
        return (None, None)

    letter = match.group(1).lower()
    accidental = (match.group(2) or "").lower()
    mode_token = (match.group(3) or "").lower()

    root_key = f"{letter}{accidental}"
    pc = _ROOT_TO_PC.get(root_key)
    if pc is None:
        return (None, None)

    if mode_token in ("min", "minor", "m"):
        mode = "minor"
    else:
        mode = "major"

    _, key_short, _, camelot, _ = _canonical_key_fields(pc, mode)
    return (key_short, camelot)


def camelot_for_key(raw: str) -> str | None:
    """Return the Camelot Wheel code for a key string (or pass through a valid Camelot code)."""
    _, camelot = normalize_key_filter(raw)
    return camelot


def _to_mono_clean(samples: npt.NDArray[Any]) -> np.ndarray:
    """Convert arbitrary 1D/2D audio array to finite 1D float32 mono."""
    arr = np.asarray(samples)
    if arr.size == 0:
        return np.empty(0, dtype=np.float32)

    if arr.ndim == 2:
        # Soundfile layout is (frames, channels); support (channels, frames) as fallback.
        if arr.shape[0] <= 8 and arr.shape[1] > arr.shape[0]:
            mono = np.mean(arr.astype(np.float32, copy=False), axis=0)
        else:
            mono = np.mean(arr.astype(np.float32, copy=False), axis=1)
    elif arr.ndim == 1:
        mono = arr.astype(np.float32, copy=False)
    else:
        mono = arr.astype(np.float32, copy=False).reshape(-1)

    if not np.all(np.isfinite(mono)):
        mono = np.nan_to_num(mono, nan=0.0, posinf=0.0, neginf=0.0)
    return np.ascontiguousarray(mono, dtype=np.float32)


def _select_active_windows(
    mono: np.ndarray, sample_rate: int, max_analysis_s: float
) -> list[np.ndarray]:
    """Select up to 3 evenly spaced active windows for long recordings."""
    total_samples = mono.shape[0]
    max_samples = max(int(sample_rate * 2.0), int(sample_rate * max_analysis_s))
    if total_samples <= max_samples:
        return [mono]

    n_windows = 3
    win_len = max_samples // n_windows
    if win_len < int(sample_rate * 2.0):
        return [mono[:max_samples]]

    stride = (total_samples - win_len) // (n_windows - 1)
    candidate_starts = [i * stride for i in range(n_windows)]

    # Scan small energy grid only if a default window is nearly silent.
    windows: list[np.ndarray] = []
    block_len = max(1, win_len // 3)
    for idx, start in enumerate(candidate_starts):
        seg = mono[start : start + win_len]
        rms = float(np.sqrt(np.mean(seg * seg)))
        if rms >= _MIN_RMS * 10.0:
            windows.append(seg)
            continue

        # Search nearby region within this window's territory for active audio.
        search_lo = max(0, start - stride // 2)
        search_hi = min(total_samples - win_len, start + stride // 2)
        best_seg = seg
        best_rms = rms
        if search_hi > search_lo:
            step = max(block_len, (search_hi - search_lo) // 8)
            for pos in range(search_lo, search_hi + 1, step):
                cand = mono[pos : pos + win_len]
                c_rms = float(np.sqrt(np.mean(cand * cand)))
                if c_rms > best_rms:
                    best_rms = c_rms
                    best_seg = cand
        if best_rms >= _MIN_RMS:
            windows.append(best_seg)

    if not windows:
        # Fallback to the loudest slice in the file.
        step = max(1, (total_samples - win_len) // 16)
        best_pos = 0
        best_rms = -1.0
        for pos in range(0, total_samples - win_len + 1, step):
            seg = mono[pos : pos + win_len]
            c_rms = float(np.sqrt(np.mean(seg * seg)))
            if c_rms > best_rms:
                best_rms = c_rms
                best_pos = pos
        windows.append(mono[best_pos : best_pos + win_len])

    return windows


def _downsample(seg: np.ndarray, sample_rate: int) -> tuple[np.ndarray, float]:
    """Anti-aliased decimation when sample_rate exceeds 24 kHz."""
    if sample_rate <= 24000:
        return seg, float(sample_rate)
    dec = max(1, sample_rate // 22050)
    if dec <= 1:
        return seg, float(sample_rate)
    down = resample_poly(seg.astype(np.float64, copy=False), 1, dec)
    return down.astype(np.float32, copy=False), float(sample_rate) / float(dec)


def _stft_magnitude(
    seg: np.ndarray, n_fft: int, hop: int
) -> np.ndarray:
    """Fast Hann-windowed STFT magnitude returning shape (n_bins, n_frames)."""
    if seg.shape[0] < n_fft:
        padded = np.pad(seg, (0, n_fft - seg.shape[0]))
        win = np.hanning(n_fft).astype(np.float32)
        spec = np.abs(np.fft.rfft(padded * win))
        return spec[:, np.newaxis]

    n_frames = 1 + (seg.shape[0] - n_fft) // hop
    # Zero-copy strided frame view for fast vectorized rfft.
    itemsize = seg.strides[0]
    frames = np.lib.stride_tricks.as_strided(
        seg,
        shape=(n_frames, n_fft),
        strides=(hop * itemsize, itemsize),
    )
    win = np.hanning(n_fft).astype(np.float32)
    windowed = frames * win[np.newaxis, :]
    spec = np.abs(np.fft.rfft(windowed, axis=1))
    return spec.T.astype(np.float32, copy=False)


def _estimate_tuning_offset(freqs: np.ndarray, mean_mag: np.ndarray) -> float:
    """Estimate global tuning offset in semitones relative to A4 = 440 Hz."""
    mask = (freqs >= 110.0) & (freqs <= 2500.0)
    if not np.any(mask):
        return 0.0
    sub_f = freqs[mask]
    sub_m = mean_mag[mask]
    if sub_m.size < 5:
        return 0.0

    thresh = float(np.max(sub_m)) * 0.12
    if thresh <= 1e-8:
        return 0.0

    # Local maxima above threshold.
    is_peak = np.zeros_like(sub_m, dtype=bool)
    is_peak[1:-1] = (sub_m[1:-1] > sub_m[:-2]) & (sub_m[1:-1] >= sub_m[2:]) & (sub_m[1:-1] >= thresh)
    peak_idxs = np.nonzero(is_peak)[0]
    if peak_idxs.size == 0:
        return 0.0

    # Parabolic interpolation on log-magnitude for sub-bin frequency.
    devs: list[float] = []
    weights: list[float] = []
    df = float(sub_f[1] - sub_f[0])
    log_m = np.log(np.maximum(sub_m, 1e-12))
    for idx in peak_idxs:
        alpha = float(log_m[idx - 1])
        beta = float(log_m[idx])
        gamma = float(log_m[idx + 1])
        denom = alpha - 2.0 * beta + gamma
        delta = 0.5 * (alpha - gamma) / denom if abs(denom) > 1e-12 else 0.0
        delta = max(-0.5, min(0.5, delta))
        f_est = float(sub_f[idx]) + delta * df
        if f_est <= 0.0:
            continue
        midi = 69.0 + 12.0 * math.log2(f_est / 440.0)
        dev = midi - round(midi)
        if abs(dev) <= 0.45:
            devs.append(dev)
            weights.append(float(sub_m[idx]))

    if not devs:
        return 0.0

    # Weighted median of deviations.
    order = np.argsort(devs)
    sorted_devs = np.asarray(devs, dtype=np.float64)[order]
    sorted_w = np.asarray(weights, dtype=np.float64)[order]
    cum_w = np.cumsum(sorted_w)
    half = 0.5 * cum_w[-1]
    med_idx = int(np.searchsorted(cum_w, half))
    med_idx = min(med_idx, sorted_devs.size - 1)
    return float(max(-0.4, min(0.4, sorted_devs[med_idx])))


def _compute_chroma(
    freqs: np.ndarray, mag: np.ndarray, tuning_offset: float
) -> np.ndarray:
    """Compute energy-weighted 12-bin chroma vector from STFT magnitude."""
    mask = (freqs >= _CHROMA_FMIN) & (freqs <= _CHROMA_FMAX)
    if not np.any(mask):
        return np.zeros(12, dtype=np.float64)

    f_sel = freqs[mask]
    m_sel = mag[mask, :].astype(np.float64, copy=False)

    # Filter out low-energy noise frames before accumulating chroma.
    frame_energy = np.mean(m_sel * m_sel, axis=0)
    peak_e = float(np.max(frame_energy)) if frame_energy.size > 0 else 0.0
    if peak_e <= 1e-12:
        return np.zeros(12, dtype=np.float64)
    active = frame_energy >= peak_e * 0.02
    if np.any(active):
        m_sel = m_sel[:, active]

    # Map frequencies to fractional pitch class in [0, 12).
    midi = 69.0 + 12.0 * np.log2(f_sel / 440.0) - tuning_offset
    pc = np.mod(midi, 12.0)

    # Soft Gaussian projection onto 12 bins to prevent hard-edge jitter.
    sigma = 0.25
    bin_centers = np.arange(12, dtype=np.float64)[:, np.newaxis]
    diff = np.abs(pc[np.newaxis, :] - bin_centers)
    circ_diff = np.minimum(diff, 12.0 - diff)
    weights = np.exp(-0.5 * (circ_diff / sigma) ** 2)
    col_sums = np.sum(weights, axis=0, keepdims=True)
    weights = np.where(col_sums > 1e-12, weights / col_sums, 0.0)

    # Mean magnitude across active frames, gently weighted to balance bass & harmonics.
    mean_spec = np.mean(m_sel, axis=1)
    chroma = weights @ np.power(mean_spec, 1.35)
    total = float(np.sum(chroma))
    if total <= 1e-12:
        return np.zeros(12, dtype=np.float64)
    return chroma / total


def _compute_tonality_score(
    freqs: np.ndarray, mag: np.ndarray, chroma: np.ndarray
) -> float:
    """Estimate tonality in [0, 1] from spectral flatness and chroma peakiness."""
    mask = (freqs >= _CHROMA_FMIN) & (freqs <= _CHROMA_FMAX)
    if not np.any(mask):
        return 0.0

    power = (mag[mask, :].astype(np.float64, copy=False)) ** 2
    frame_e = np.mean(power, axis=0)
    max_e = float(np.max(frame_e)) if frame_e.size > 0 else 0.0
    if max_e <= 1e-12:
        return 0.0
    active = frame_e >= max_e * 0.02
    if np.any(active):
        power = power[:, active]

    eps = 1e-12
    arith_mean = np.mean(power + eps, axis=0)
    geom_mean = np.exp(np.mean(np.log(power + eps), axis=0))
    flatness = float(np.median(geom_mean / np.maximum(arith_mean, eps)))
    # Power-spectrum flatness of white noise is ~0.56; tonal content is typically <0.15.
    flatness_score = max(0.0, min(1.0, 1.0 - flatness / 0.45))

    chroma_sum = float(np.sum(chroma))
    if chroma_sum <= 1e-12:
        return 0.0
    p = chroma / chroma_sum
    entropy = -float(np.sum(p * np.log(np.maximum(p, 1e-12))))
    entropy_score = max(0.0, min(1.0, 1.0 - entropy / math.log(12.0)))

    # Top-4 pitch classes capture chords/melodies sharply while noise spreads flatly.
    top4 = float(np.sum(np.sort(p)[-4:]))
    conc_score = max(0.0, min(1.0, (top4 - (4.0 / 12.0)) / (1.0 - (4.0 / 12.0))))

    score = 0.55 * flatness_score + 0.25 * entropy_score + 0.20 * conc_score
    return float(max(0.0, min(1.0, score)))


def _detect_key(
    chroma: np.ndarray, tonality_score: float
) -> tuple[int, str, float]:
    """Match chroma against blended KS + Temperley profiles. Returns (pc, mode, confidence)."""
    c_centered = chroma - np.mean(chroma)
    c_norm = float(np.linalg.norm(c_centered))
    if c_norm <= 1e-12:
        return 0, "major", 0.0
    c_z = c_centered / c_norm

    scores = _COMBINED_PROFILES_Z @ c_z
    order = np.argsort(scores)[::-1]
    best_idx = int(order[0])
    second_idx = int(order[1])
    best_r = float(scores[best_idx])
    second_r = float(scores[second_idx])

    pc = best_idx % 12
    mode = "minor" if best_idx >= 12 else "major"

    corr_term = max(0.0, min(1.0, best_r))
    margin = max(0.0, best_r - second_r)
    margin_term = max(0.0, min(1.0, margin / 0.22))
    raw_conf = 0.72 * corr_term + 0.28 * margin_term
    conf = raw_conf * max(0.0, min(1.0, 0.35 + 0.65 * tonality_score))
    return pc, mode, round(float(max(0.0, min(1.0, conf))), 4)


def _detect_dominant_note(
    freqs: np.ndarray, mean_mag: np.ndarray
) -> tuple[str | None, float | None]:
    """Pick the strongest harmonic peak (55-4200 Hz) with parabolic interpolation."""
    mask = (freqs >= _DOMINANT_FMIN) & (freqs <= _DOMINANT_FMAX)
    if not np.any(mask):
        return None, None
    idxs = np.nonzero(mask)[0]
    sub_m = mean_mag[idxs].astype(np.float64, copy=False)
    if sub_m.size == 0 or float(np.max(sub_m)) <= 1e-8:
        return None, None

    rel_peak = int(np.argmax(sub_m))
    k = int(idxs[rel_peak])
    df = float(freqs[1] - freqs[0]) if freqs.size > 1 else 0.0

    f_hz = float(freqs[k])
    if 0 < k < mean_mag.size - 1 and df > 0.0:
        alpha = math.log(max(float(mean_mag[k - 1]), 1e-12))
        beta = math.log(max(float(mean_mag[k]), 1e-12))
        gamma = math.log(max(float(mean_mag[k + 1]), 1e-12))
        denom = alpha - 2.0 * beta + gamma
        delta = 0.5 * (alpha - gamma) / denom if abs(denom) > 1e-12 else 0.0
        delta = max(-0.5, min(0.5, delta))
        f_hz = float(freqs[k]) + delta * df

    if not math.isfinite(f_hz) or f_hz <= 0.0:
        return None, None

    midi = int(round(69.0 + 12.0 * math.log2(f_hz / 440.0)))
    if midi < 12 or midi > 127:
        return None, round(f_hz, 2)
    note_name = f"{_NOTE_NAMES[midi % 12]}{(midi // 12) - 1}"
    return note_name, round(f_hz, 2)


def _compute_brightness_hz(freqs: np.ndarray, mag: np.ndarray) -> float | None:
    """Energy-weighted spectral centroid in Hz."""
    power = np.mean(mag.astype(np.float64, copy=False) ** 2, axis=1)
    total = float(np.sum(power))
    if total <= 1e-12:
        return None
    centroid = float(np.sum(freqs * power) / total)
    if not math.isfinite(centroid):
        return None
    return round(centroid, 1)


def _compute_active_sfm_mag(mag: np.ndarray) -> float:
    """Median magnitude spectral flatness across active frames."""
    if mag.size == 0:
        return 1.0
    frame_rms = np.sqrt(np.mean(mag * mag, axis=0))
    peak_rms = float(np.max(frame_rms)) if frame_rms.size > 0 else 0.0
    if peak_rms <= 1e-12:
        return 1.0
    active = frame_rms >= peak_rms * 0.02
    mag_act = (mag[:, active] if np.any(active) else mag).astype(np.float64, copy=False)
    sfm_f = np.exp(np.mean(np.log(mag_act + 1e-10), axis=0)) / (np.mean(mag_act, axis=0) + 1e-10)
    return float(np.median(sfm_f))


def _compute_hpss(mag: np.ndarray) -> tuple[np.ndarray, float | None]:
    """FitzGerald (2010) 2D median-filter HPSS on full-resolution power spectrogram.

    Returns (harmonic_mag, harmonic_ratio). Uses SFM fallback on ultra-short clips (< 5 frames).
    """
    n_bins, n_frames = mag.shape
    if n_bins < 9 or n_frames == 0:
        return mag, None
    if n_frames < 5:
        col = np.mean(mag.astype(np.float64, copy=False), axis=1)
        sfm = float(np.exp(np.mean(np.log(col + 1e-10))) / (np.mean(col) + 1e-10))
        h_ratio = float(np.clip(1.0 - sfm * 2.4, 0.0, 1.0))
        return mag * np.float32(h_ratio), round(h_ratio, 4)

    lh = min(17, n_frames if n_frames % 2 == 1 else n_frames - 1)
    lp = min(17, n_bins if n_bins % 2 == 1 else n_bins - 1)
    power = (mag * mag).astype(np.float32, copy=False)
    h_med = median_filter(power, size=(1, max(3, lh)))
    p_med = median_filter(power, size=(max(3, lp), 1))
    denom = h_med + p_med + np.float32(1e-12)
    m_h = h_med / denom
    h_energy = float(np.sum(m_h * power))
    total_energy = float(np.sum(power))
    if total_energy <= 1e-12:
        return mag, None
    h_ratio = float(np.clip(h_energy / total_energy, 0.0, 1.0))
    mag_h = (mag * np.sqrt(m_h)).astype(np.float32, copy=False)
    return mag_h, round(h_ratio, 4)


def _superflux_onset_autocorr(
    seg: np.ndarray, sr: float, lag_max: int
) -> tuple[np.ndarray, float, float] | None:
    """Compute vibrato-immune 48-band SuperFlux onset autocorrelation for one window.

    Returns (acf_norm, fps, onset_density_per_sec) or None if pulseless / too short.
    """
    if seg.shape[0] < int(sr * _MIN_BPM_DURATION_S):
        return None

    n_fft = 2048
    hop = max(128, int(round(sr / 100.0)))
    fps = sr / float(hop)
    mag = _stft_magnitude(seg, n_fft=n_fft, hop=hop)
    if mag.shape[1] < max(32, lag_max // 2):
        return None

    fb = _get_superflux_filterbank(n_fft, sr, n_bands=48)
    bands = fb @ mag.astype(np.float64, copy=False)
    log_b = np.log1p(100.0 * bands)
    max_b = maximum_filter1d(log_b, size=3, axis=0)
    mu = 2
    diff = np.maximum(0.0, log_b[:, mu:] - max_b[:, :-mu])
    oss = np.sum(diff, axis=0)
    if oss.size < 32:
        return None

    oss = np.maximum(0.0, oss - median_filter(oss, size=15))
    raw_peak = float(np.percentile(oss, 98))
    # Unnormalized peak floor rejects drones, sustained chords, and steady noise.
    if raw_peak < 1.8:
        return None
    oss = oss / (float(np.max(oss)) + 1e-12)

    peaks, _ = find_peaks(
        oss,
        height=float(np.mean(oss) + 1.2 * np.std(oss)),
        distance=max(1, int(0.08 * fps)),
    )
    onset_density = len(peaks) / max(1e-6, len(oss) / fps)

    oss_z = oss - np.mean(oss)
    n = oss_z.size
    n_fft_acf = 1 << int(math.ceil(math.log2(2 * n)))
    spec = np.fft.rfft(oss_z, n=n_fft_acf)
    acf = np.fft.irfft(spec * np.conj(spec), n=n_fft_acf)[:n]
    if acf[0] <= 1e-12:
        return None
    acf_norm = acf / acf[0]
    return acf_norm, fps, onset_density


def _detect_bpm(
    windows: list[tuple[np.ndarray, float]]
) -> tuple[float | None, float | None, float | None, float, bool]:
    """Detect tempo using SuperFlux onset envelope + harmonic comb autocorrelation.

    Returns (bpm, bpm_alt_half, bpm_alt_double, confidence, is_rhythmic).
    """
    if not windows:
        return None, None, None, 0.0, False

    sr_ref = windows[0][1]
    hop_ref = max(128, int(round(sr_ref / 100.0)))
    fps_ref = sr_ref / float(hop_ref)
    lag_min = max(1, int(math.floor(fps_ref * 60.0 / _BPM_MAX)))
    lag_max = int(math.ceil(fps_ref * 60.0 / _BPM_MIN))

    acfs: list[np.ndarray] = []
    densities: list[float] = []
    for seg, sr in windows:
        res = _superflux_onset_autocorr(seg, sr, lag_max)
        if res is None:
            continue
        acf, fps, density = res
        acfs.append(acf)
        densities.append(density)
        fps_ref = fps

    if not acfs:
        return None, None, None, 0.0, False

    min_len = min(a.size for a in acfs)
    lag_max = min(lag_max, min_len - 2)
    if lag_max <= lag_min + 2:
        return None, None, None, 0.0, False

    mean_acf = np.mean([a[:min_len] for a in acfs], axis=0)
    vals = mean_acf[lag_min : lag_max + 1]
    clarity = float(np.clip(np.max(vals), 0.0, 1.0))
    peak_z = float((np.max(vals) - np.mean(vals)) / (np.std(vals) + 1e-9))
    mean_density = float(np.mean(densities)) if densities else 0.0

    # Gate out drones, sustained pads, and sparse non-rhythmic events.
    if clarity < 0.20 or peak_z < 2.2 or mean_density < 0.55:
        conf = round(float(np.clip(0.55 * clarity + 0.45 * min(1.0, max(0.0, peak_z) / 6.0), 0.0, 1.0)), 4)
        return None, None, None, conf, False

    # Harmonic comb scoring + log-Gaussian prior centered at 118 BPM.
    lags = np.arange(lag_min, lag_max + 1, dtype=np.float64)
    bpms = 60.0 * fps_ref / lags
    prior = np.exp(-0.5 * (np.log2(bpms / 118.0) / 0.75) ** 2)
    comb = np.zeros_like(lags)
    for i, lag in enumerate(lags.astype(int)):
        val = float(mean_acf[lag])
        if 2 * lag <= lag_max:
            val += 0.45 * max(0.0, float(mean_acf[2 * lag]))
        if 3 * lag <= lag_max:
            val += 0.20 * max(0.0, float(mean_acf[3 * lag]))
        comb[i] = max(0.0, val) * prior[i]

    best_rel = int(np.argmax(comb))
    best_lag = lag_min + best_rel
    raw_peak = float(mean_acf[best_lag])

    # Parabolic refinement around best_lag for smooth decimal BPM.
    refined_lag = float(best_lag)
    if lag_min < best_lag < lag_max:
        a = float(mean_acf[best_lag - 1])
        b = float(mean_acf[best_lag])
        c = float(mean_acf[best_lag + 1])
        denom = a - 2.0 * b + c
        delta = 0.5 * (a - c) / denom if abs(denom) > 1e-12 else 0.0
        refined_lag = float(best_lag) + max(-0.5, min(0.5, delta))

    if refined_lag <= 0.0:
        return None, None, None, 0.0, False
    bpm = round(float(60.0 * fps_ref / refined_lag), 1)
    if bpm < _BPM_MIN - 2.0 or bpm > _BPM_MAX + 2.0:
        return None, None, None, 0.0, False

    bpm_alt_half = round(bpm * 0.5, 1) if bpm >= 140.0 else None
    bpm_alt_double = round(bpm * 2.0, 1) if bpm <= 95.0 else None

    confidence = round(
        float(np.clip(0.55 * clarity + 0.45 * min(1.0, max(0.0, peak_z) / 6.0), 0.0, 1.0)),
        4,
    )
    is_rhythmic = raw_peak >= 0.22 and confidence >= _RHYTHM_CONFIDENCE_THRESHOLD
    if not is_rhythmic:
        return None, None, None, confidence, False
    return bpm, bpm_alt_half, bpm_alt_double, confidence, True


def extract_musical_features(
    samples: npt.NDArray[Any],
    sample_rate: int = 48000,
    *,
    max_analysis_s: float = 45.0,
) -> MusicalFeatures:
    """Extract key, Camelot code, dominant pitch, BPM, brightness, and HPSS ratio.

    Safe on empty, silent, NaN/Inf, mono/stereo, very short, and very long waveforms.
    """
    if sample_rate <= 0:
        return MusicalFeatures()

    mono = _to_mono_clean(samples)
    if mono.size == 0:
        return MusicalFeatures()

    duration_s = float(mono.shape[0]) / float(sample_rate)
    if duration_s < _MIN_DURATION_S:
        return MusicalFeatures()

    rms = float(np.sqrt(np.mean(mono * mono)))
    if not math.isfinite(rms) or rms < _MIN_RMS:
        return MusicalFeatures()

    raw_windows = _select_active_windows(mono, sample_rate, max_analysis_s)
    down_windows = [_downsample(w, sample_rate) for w in raw_windows]

    # STFT with 4096-point Hann window and hop=2048 gives ~5.4-5.9 Hz resolution
    # and clean, fast full-resolution 2D median HPSS.
    n_fft = 4096
    hop = 2048
    sr_ref = down_windows[0][1]
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr_ref)

    specs = [_stft_magnitude(seg, n_fft=n_fft, hop=hop) for seg, _ in down_windows]
    mag = np.concatenate(specs, axis=1)
    if mag.size == 0:
        return MusicalFeatures()

    mag_h, harmonic_ratio = _compute_hpss(mag)
    mean_mag_h = np.mean(mag_h.astype(np.float64, copy=False), axis=1)
    tuning_offset = _estimate_tuning_offset(freqs, mean_mag_h)
    chroma = _compute_chroma(freqs, mag_h, tuning_offset)
    tonality_score = _compute_tonality_score(freqs, mag, chroma)
    median_sfm = _compute_active_sfm_mag(mag)

    chroma_sum = float(np.sum(chroma))
    if chroma_sum > 1e-12:
        p_chroma = chroma / chroma_sum
        chroma_entropy = float(-np.sum(p_chroma * np.log(np.maximum(p_chroma, 1e-12))) / math.log(12.0))
        chroma_peak_to_mean = float(np.max(chroma) / (np.mean(chroma) + 1e-12))
    else:
        chroma_entropy = 1.0
        chroma_peak_to_mean = 1.0

    # Multi-gate tonality rejection keeps doors/impacts/noise atonal while preserving
    # expressive piano and chordal music.
    passes_tonal_gates = (
        tonality_score >= _TONALITY_THRESHOLD
        and harmonic_ratio is not None
        and harmonic_ratio >= _MIN_HARMONIC_RATIO_FOR_TONAL
        and median_sfm <= _MAX_SFM_MAG_FOR_TONAL
        and chroma_entropy <= _MAX_CHROMA_ENTROPY_FOR_TONAL
        and chroma_peak_to_mean >= _MIN_CHROMA_PEAK_TO_MEAN_FOR_TONAL
    )
    is_tonal = bool(passes_tonal_gates)

    brightness_hz = _compute_brightness_hz(freqs, mag)

    key_name: str | None = None
    key_short: str | None = None
    key_root: str | None = None
    key_mode: str | None = None
    camelot: str | None = None
    open_key: str | None = None
    relative_key: str | None = None
    key_confidence = 0.0
    dominant_note: str | None = None
    dominant_hz: float | None = None
    tuning_cents = 0.0

    if is_tonal:
        pc, mode, key_confidence = _detect_key(chroma, tonality_score)
        if key_confidence < 0.30:
            is_tonal = False
            key_confidence = 0.0
        else:
            key_name, key_short, key_root, camelot, relative_key = _canonical_key_fields(pc, mode)
            key_mode = mode
            open_key = open_key_for(pc, mode)  # type: ignore[arg-type]
            dominant_note, dominant_hz = _detect_dominant_note(freqs, mean_mag_h)
            tuning_cents = round(float(max(-50.0, min(50.0, tuning_offset * 100.0))), 1)

    bpm, bpm_alt_half, bpm_alt_double, bpm_confidence, is_rhythmic = _detect_bpm(down_windows)

    return MusicalFeatures(
        key_name=key_name,
        key_short=key_short,
        key_root=key_root,
        key_mode=key_mode,
        camelot=camelot,
        open_key=open_key,
        relative_key=relative_key,
        key_confidence=key_confidence,
        is_tonal=is_tonal,
        tonality_score=round(tonality_score, 4),
        dominant_note=dominant_note,
        dominant_hz=dominant_hz,
        tuning_cents=tuning_cents,
        bpm=bpm,
        bpm_alt_half=bpm_alt_half,
        bpm_alt_double=bpm_alt_double,
        bpm_confidence=bpm_confidence,
        is_rhythmic=is_rhythmic,
        brightness_hz=brightness_hz,
        harmonic_ratio=harmonic_ratio,
        analyzer_version=ANALYZER_VERSION,
    )
