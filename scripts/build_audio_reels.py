#!/usr/bin/env python3
"""Build compact audio contact-sheet reels from SoundNest's low-confidence queue.

Stitches N clips (default 25) into one mono 16kHz MP3 per reel, each clip capped
at `clip_max_s` seconds (default 6.0s) separated by a `gap_s` silence gap (default 1.0s).
Writes `reels_manifest.json` mapping exact timestamps back to `file_id` and `path`.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any


def render_reel(
    clips: list[dict[str, Any]],
    out_mp3: Path,
    clip_max_s: float = 6.0,
    gap_s: float = 1.0,
    sample_rate: int = 16000,
) -> list[dict[str, Any]]:
    """Render one stitched MP3 reel using a single FFmpeg concat filter pass."""
    tmp_dir = out_mp3.parent / "_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    gap_wav = tmp_dir / "gap.wav"

    # Create silence gap wav once
    if not gap_wav.exists():
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", f"anullsrc=r={sample_rate}:cl=mono",
                "-t", str(gap_s),
                "-c:a", "pcm_s16le", str(gap_wav),
            ],
            check=True,
        )

    concat_list = tmp_dir / f"{out_mp3.stem}_list.txt"
    entries: list[dict[str, Any]] = []
    lines: list[str] = []
    cursor_s = 0.0

    for idx, clip in enumerate(clips, start=1):
        src = clip["path"]
        seg_wav = tmp_dir / f"{out_mp3.stem}_{idx:02d}.wav"
        dur_in = float(clip.get("duration_s") or clip_max_s)
        seg_dur = min(clip_max_s, max(0.3, dur_in))

        # Trim + resample + normalize loudness lightly so quiet clips are audible
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", src,
            "-t", f"{seg_dur:.3f}",
            "-ac", "1", "-ar", str(sample_rate),
            "-af", "dynaudnorm=f=150:g=15,volume=0.95",
            "-c:a", "pcm_s16le", str(seg_wav),
        ]
        res = subprocess.run(cmd)
        if res.returncode != 0 or not seg_wav.exists():
            # Fallback silence placeholder so index alignment stays exact
            subprocess.run(
                [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                    "-f", "lavfi", "-i", f"anullsrc=r={sample_rate}:cl=mono",
                    "-t", "0.5", "-c:a", "pcm_s16le", str(seg_wav),
                ],
                check=True,
            )
            seg_dur = 0.5
            unreadable = True
        else:
            # Measure actual output duration via ffprobe
            try:
                p = subprocess.check_output(
                    [
                        "ffprobe", "-v", "error",
                        "-show_entries", "format=duration",
                        "-of", "default=noprint_wrappers=1:nokey=1",
                        str(seg_wav),
                    ],
                    text=True,
                ).strip()
                seg_dur = float(p)
            except Exception:
                pass
            unreadable = False

        safe_seg = str(seg_wav).replace("'", "'\\''")
        lines.append(f"file '{safe_seg}'")
        entries.append({
            "index": idx,
            "start_s": round(cursor_s, 2),
            "end_s": round(cursor_s + seg_dur, 2),
            "file_id": clip["file_id"],
            "name": clip["name"],
            "path": clip["path"],
            "orig_duration_s": clip.get("duration_s", 0),
            "clap_guess": clip.get("top_guess", ""),
            "clap_score": clip.get("score", 0),
            "unreadable": unreadable,
        })
        cursor_s += seg_dur

        if idx < len(clips):
            safe_gap = str(gap_wav).replace("'", "'\\''")
            lines.append(f"file '{safe_gap}'")
            cursor_s += gap_s

    concat_list.write_text("\n".join(lines) + "\n", encoding="utf-8")
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", str(concat_list),
            "-c:a", "libmp3lame", "-b:a", "48k", "-ar", str(sample_rate), "-ac", "1",
            str(out_mp3),
        ],
        check=True,
    )

    # Clean up per-segment wavs immediately to keep disk usage tiny
    for p in tmp_dir.glob(f"{out_mp3.stem}_*"):
        p.unlink(missing_ok=True)

    return entries


def main() -> None:
    parser = argparse.ArgumentParser(description="Build audio-reel batches for Gemini Helium review")
    parser.add_argument("--queue", default="/Volumes/Transecnd/projects/soundnest/data/low_confidence_review.json")
    parser.add_argument("--out-dir", default="/Volumes/Transecnd/projects/soundnest/data/reels")
    parser.add_argument("--batch-size", type=int, default=25)
    parser.add_argument("--clip-max-s", type=float, default=6.0)
    parser.add_argument("--gap-s", type=float, default=1.0)
    parser.add_argument("--max-reels", type=int, default=0, help="0 = build all reels")
    args = parser.parse_args()

    queue = json.loads(Path(args.queue).read_text(encoding="utf-8"))
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "reels_manifest.json"

    manifest: dict[str, Any] = {}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    total_reels = (len(queue) + args.batch_size - 1) // args.batch_size
    limit = min(total_reels, args.max_reels) if args.max_reels > 0 else total_reels
    print(f"Queue size: {len(queue)} clips -> {total_reels} reels (building up to {limit}).")

    for r_idx in range(1, limit + 1):
        reel_id = f"reel_{r_idx:03d}"
        out_mp3 = out_dir / f"{reel_id}.mp3"
        if reel_id in manifest and out_mp3.exists():
            continue
        start = (r_idx - 1) * args.batch_size
        batch = queue[start:start + args.batch_size]
        entries = render_reel(batch, out_mp3, clip_max_s=args.clip_max_s, gap_s=args.gap_s)
        manifest[reel_id] = {
            "reel_id": reel_id,
            "mp3_path": str(out_mp3),
            "clip_count": len(entries),
            "total_duration_s": entries[-1]["end_s"] if entries else 0,
            "clips": entries,
        }
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Built {reel_id}.mp3 ({len(entries)} clips, {manifest[reel_id]['total_duration_s']:.1f}s)")

    print(f"DONE. Manifest saved to {manifest_path}")


if __name__ == "__main__":
    sys.exit(main() or 0)
