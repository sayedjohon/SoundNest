"""One-click Reverb Tail module: lets any clip ring out in a smooth echo tail.

Automates the classic DaVinci Resolve / Premiere Pro end-clip reverb trick:
- Takes the last `tail_s` seconds (or the whole clip in `full_clip` mode),
- Adds `extra_s` seconds of silent runway so the tail never gets chopped off,
- Generates a lush, decorrelated stereo algorithmic impulse response (zero metallic ringing)
  with smooth room size, decay time, and high-frequency damping,
- Convolves via fast FFT (`scipy.signal.fftconvolve`), blends at `wet_db`, and applies a
  smooth `seam_ms` crossfade into the tail plus a gentle safety fade-out at the very end.
"""

from __future__ import annotations

import math
from typing import Literal

import numpy as np
from pydantic import Field
from scipy.signal import butter, fftconvolve, sosfilt

from . import dsp
from .moduledef import ModuleDef, Params, Preset, Processed
from .moduledef import num_field as _num


class ReverbTailParams(Params):
    mode: Literal["end_tail", "full_clip"] = Field(
        default="end_tail",
        title="Mode",
        description="End tail applies reverb only to the end of the clip (like the DaVinci Resolve / Premiere trick). Full clip applies it across the entire sound.",
        json_schema_extra={"labels": {"end_tail": "End tail", "full_clip": "Full clip"}},
    )
    tail_s: float = _num(
        1.2,
        0.05,
        10.0,
        "Tail slice",
        "s",
        step=0.05,
        tip="How much of the end of the clip feeds the echo tail.",
        shown_when={"mode": "end_tail"},
    )
    extra_s: float = _num(
        3.5,
        0.3,
        12.0,
        "Runway",
        "s",
        step=0.1,
        tip="Extra silence added after the clip ends so the echo rings out smoothly instead of cutting off.",
    )
    room_size_pct: float = _num(
        72.0,
        10.0,
        100.0,
        "Room size",
        "%",
        step=1,
        tip="How spacious the room sounds. Around 70% gives a cinematic smooth tail.",
    )
    decay_s: float = _num(
        3.2,
        0.2,
        10.0,
        "Decay",
        "s",
        step=0.1,
        tip="How long the reverb tail takes to fade away.",
    )
    damping_pct: float = _num(
        45.0,
        0.0,
        100.0,
        "Warmth",
        "%",
        step=1,
        tip="Softens bright highs inside the echo tail so it blends naturally.",
    )
    wet_db: float = _num(
        -10.0,
        -30.0,
        6.0,
        "Echo level",
        "dB",
        step=0.5,
        tip="Volume of the reverb tail relative to the original clip (-10 dB is a classic smooth blend).",
    )
    seam_ms: float = _num(
        150.0,
        0.0,
        1000.0,
        "Crossfade",
        "ms",
        step=5,
        tip="Smooth fade where the reverb tail begins so there is never an abrupt seam.",
        shown_when={"mode": "end_tail"},
    )


REVERB_TAIL_PRESETS: tuple[Preset, ...] = (
    Preset(
        "End-Clip Smooth Tail",
        {
            "mode": "end_tail",
            "tail_s": 1.2,
            "extra_s": 3.5,
            "room_size_pct": 72.0,
            "decay_s": 3.2,
            "damping_pct": 45.0,
            "wet_db": -10.0,
            "seam_ms": 150.0,
        },
    ),
    Preset(
        "Big Cinema Echo Out",
        {
            "mode": "end_tail",
            "tail_s": 1.8,
            "extra_s": 5.5,
            "room_size_pct": 88.0,
            "decay_s": 5.5,
            "damping_pct": 38.0,
            "wet_db": -7.5,
            "seam_ms": 220.0,
        },
    ),
    Preset(
        "Short Dialogue Ring",
        {
            "mode": "end_tail",
            "tail_s": 0.6,
            "extra_s": 1.8,
            "room_size_pct": 45.0,
            "decay_s": 1.4,
            "damping_pct": 60.0,
            "wet_db": -14.0,
            "seam_ms": 90.0,
        },
    ),
    Preset(
        "Full Clip Reverb",
        {
            "mode": "full_clip",
            "extra_s": 3.0,
            "room_size_pct": 65.0,
            "decay_s": 2.6,
            "damping_pct": 48.0,
            "wet_db": -11.0,
        },
    ),
)


def _build_stereo_ir(
    sample_rate: int,
    room_size_pct: float,
    decay_s: float,
    damping_pct: float,
    ir_length: int,
    channels: int,
) -> np.ndarray:
    """Synthesize a smooth, lush, deterministic impulse response."""
    room = max(0.1, min(1.0, room_size_pct / 100.0))
    decay = max(0.2, float(decay_s))
    damp = max(0.0, min(1.0, damping_pct / 100.0))

    # Fixed seed keeps renders deterministic for undo/redo & export matching
    rng = np.random.default_rng(20261225)
    t = np.arange(ir_length, dtype=np.float64) / float(sample_rate)

    # RT60 decay constant: drop 60 dB over `decay_s`
    tau = decay / math.log(1000.0)
    envelope = np.exp(-t / max(0.02, tau))

    # Soft pre-delay + smooth onset build proportional to room size
    predelay_n = int(round((0.008 + room * 0.028) * sample_rate))
    attack_n = max(16, int(round((0.015 + room * 0.055) * sample_rate)))

    # Smooth high-frequency damping cutoff (brighter for low damping, warmer for high)
    nyq = sample_rate * 0.5
    cutoff_hz = min(nyq * 0.92, max(1200.0, 12500.0 * (1.0 - damp * 0.78)))
    sos_lp = butter(2, cutoff_hz / nyq, btype="low", output="sos")
    # Gentle low cut so sub-rumble never muddies the tail
    hp_hz = min(cutoff_hz * 0.4, 110.0)
    sos_hp = butter(1, hp_hz / nyq, btype="high", output="sos")

    out_ch = max(1, min(2, channels))
    ir = np.zeros((out_ch, ir_length), dtype=np.float64)

    for c in range(out_ch):
        noise = rng.standard_normal(ir_length)
        shaped = noise * envelope

        # Smooth fade-in attack so the echo blooms instead of slapping harshly
        if predelay_n < ir_length:
            shaped[:predelay_n] = 0.0
            end_att = min(ir_length, predelay_n + attack_n)
            if end_att > predelay_n:
                ramp = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, end_att - predelay_n))
                shaped[predelay_n:end_att] *= ramp

        # Natural damping filters
        shaped = sosfilt(sos_lp, shaped)
        shaped = sosfilt(sos_hp, shaped)

        # Normalize IR by total energy (L2 norm) so reverb loudness stays balanced regardless
        # of slice length or decay time — prevents buildup/clipping on long tail slices.
        l2 = float(np.sqrt(np.sum(shaped * shaped) + 1e-12))
        ir[c, :] = (shaped / l2) * 0.65

    return ir.astype(np.float32)


def process_reverb_tail(audio: dsp.Audio, sample_rate: int, p: ReverbTailParams) -> Processed:
    # SoundNest dsp.Audio is planar: shape == (channels, frames).
    n_ch, n_frames = audio.shape
    if n_frames == 0:
        return Processed(audio)

    extra_frames = max(1, int(round(p.extra_s * sample_rate)))
    out_frames = n_frames + extra_frames
    ir_len = max(
        256,
        min(
            out_frames,
            int(round(min(p.decay_s * 1.6 + 0.5, max(p.extra_s + 1.0, 2.0)) * sample_rate)),
        ),
    )

    ir = _build_stereo_ir(
        sample_rate=sample_rate,
        room_size_pct=p.room_size_pct,
        decay_s=p.decay_s,
        damping_pct=p.damping_pct,
        ir_length=ir_len,
        channels=n_ch,
    )

    if p.mode == "end_tail":
        slice_frames = max(1, min(n_frames, int(round(p.tail_s * sample_rate))))
        start_idx = n_frames - slice_frames
        src = audio[:, start_idx:n_frames].astype(np.float32, copy=True)

        # Smooth entry crossfade into the tail slice so the echo enters seamlessly
        seam_frames = min(slice_frames, max(0, int(round((p.seam_ms / 1000.0) * sample_rate))))
        if seam_frames > 1:
            fade_in = (0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, seam_frames))).astype(np.float32)
            src[:, :seam_frames] *= fade_in[None, :]
    else:
        start_idx = 0
        src = audio.astype(np.float32, copy=False)

    wet_gain = float(10.0 ** (p.wet_db / 20.0))
    out = np.zeros((n_ch, out_frames), dtype=np.float32)
    out[:, :n_frames] = audio

    for c in range(n_ch):
        ir_c = ir[c % ir.shape[0], :]
        conv = fftconvolve(src[c, :], ir_c, mode="full")
        end_write = min(out_frames, start_idx + conv.shape[0])
        write_len = end_write - start_idx
        if write_len > 0:
            wet = conv[:write_len].astype(np.float32) * wet_gain
            # Soft-limit ONLY the added wet echo layer so the original dry clip before it
            # is NEVER turned down or altered in volume.
            wet_peak = float(np.max(np.abs(wet))) if wet.size else 0.0
            if wet_peak > 0.85:
                wet = (0.85 * np.tanh(wet / 0.85)).astype(np.float32)
            out[c, start_idx:end_write] += wet

    # Gentle safety fade on the last 120ms of the runway so the file ends on true silence
    tail_fade = min(extra_frames, max(16, int(round(0.12 * sample_rate))))
    if tail_fade > 1:
        fade_out = (0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, tail_fade))).astype(np.float32)
        out[:, out_frames - tail_fade : out_frames] *= fade_out[None, :]

    # Only soft-clip samples that actually exceed 0 dBFS inside the echo region;
    # NEVER globally turn down the entire clip (which shrinks the untouched audio before it).
    if start_idx < out_frames:
        echo_region = out[:, start_idx:out_frames]
        over = np.abs(echo_region) > 0.995
        if np.any(over):
            out[:, start_idx:out_frames] = np.where(
                over,
                np.tanh(echo_region / 0.995) * 0.995,
                echo_region,
            ).astype(np.float32)

    return Processed(
        out,
        info={"extra_s": float(p.extra_s), "tail_s": float(p.tail_s if p.mode == "end_tail" else n_frames / sample_rate)},
    )


REVERB_TAIL_MODULE = ModuleDef(
    "reverb_tail",
    1,
    "Reverb Tail",
    "Add a smooth echo tail after the end of a clip (one-click DaVinci/Premiere reverb trick).",
    ReverbTailParams,
    process_reverb_tail,
    category="Creative",
    changes_length=True,
    presets=REVERB_TAIL_PRESETS,
)
