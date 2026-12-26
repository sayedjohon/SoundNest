#!/usr/bin/env python3
"""Offline zero-shot CLAP auto-tagger for SoundNest.

Uses the cached 512-d LAION-CLAP embeddings already stored in LanceDB to tag
every indexed audio file with SFX category, mood, texture, duration class,
loopability, and source pack — with ZERO external API calls and ZERO changes
to the original audio files.

Writes directly to SoundNest's `user_data` table (file_id, favorite,
user_tags, note). Run with `soundnest serve` stopped so LanceDB has a
single writer, then restart `serve`.
"""
from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
from typing import Any

import lancedb
import numpy as np
import pyarrow as pa

os.environ.setdefault("HF_HOME", "/Volumes/Transecnd/projects/soundnest/.cache/huggingface")

from soundnest.embed import ClapEmbedder  # noqa: E402

# Curated sound-design vocabulary: tag -> natural-language CLAP prompt
CATEGORY_PROMPTS: dict[str, str] = {
    "whoosh": "a fast whoosh swoosh air whip transition sound effect",
    "riser": "a rising tension build up riser crescendo sound effect",
    "impact": "a heavy cinematic impact hit punch slam sound effect",
    "boom": "a deep bass boom sub drop explosion low end hit",
    "downer": "a falling pitch downer drop sweep ending transition",
    "glitch": "a digital glitch stutter static distortion electronic error",
    "ui-click": "a short crisp UI click button tap pop notification",
    "beep": "an electronic beep tone alarm chime signal",
    "camera": "a camera shutter click flash mechanical snap",
    "transition": "a smooth video transition swipe morph sound effect",
    "drone": "a sustained ambient drone pad hum low frequency texture",
    "horn": "a deep brass horn braam cinematic trailer blast",
    "bell": "a bell chime ding resonant metallic ring",
    "glass": "breaking glass shatter clink crystalline sound",
    "metal": "metallic scrape clang clank bowed metal screech",
    "wood": "wooden knock creak crack thud hollow hit",
    "paper": "paper rustle tear page turn flip writing",
    "footsteps": "footsteps walking running on hard floor gravel or wood",
    "door": "a door opening closing creaking slamming lock click",
    "gunshot": "a gunshot rifle pistol shot bullet fire weapon",
    "sword": "a sword slash blade unsheathe metallic swing fight",
    "punch": "a flesh punch slap body hit combat thump",
    "fire": "fire crackling flame whoosh burning roar",
    "water": "water splash drip pouring waves bubble liquid",
    "rain": "rain falling thunderstorm drizzle ambience",
    "wind": "wind blowing breeze howl storm gust",
    "crowd": "a crowd cheering applause murmuring talking chatter",
    "vehicle": "a car engine motorcycle train airplane passing vehicle",
    "clock": "a clock ticking watch tick tock timer countdown",
    "animal": "animal sound dog bark bird chirp lion roar insect",
    "sci-fi": "a futuristic sci-fi laser zap energy beam spaceship",
    "horror": "a creepy horror scare stinger eerie scream ghost",
    "comedy": "a funny cartoon comedic boing pop slide whistle",
    "drums": "drum hit snare kick cymbal percussion rhythm beat",
    "synth": "a musical synthesizer chord stab arpeggio melody",
    "orchestral": "orchestral strings violin cello piano film score",
    "ambience": "background room tone outdoor environment ambience bed",
    "music": "full background music track song instrumental melody",
    "speech-meme": "human voice speaking talking shouting yelling meme dialogue",
    "machinery": "industrial machine motor blower fan factory mechanical noise",
    "telephone": "telephone ring rotary dial phone beep call",
}

MOOD_PROMPTS: dict[str, str] = {
    "dark": "dark ominous brooding sinister heavy atmosphere",
    "tense": "tense suspenseful anxious nervous thriller mood",
    "epic": "epic powerful heroic massive blockbuster cinematic",
    "dramatic": "dramatic emotional serious intense cinematic mood",
    "energetic": "energetic fast upbeat exciting punchy vibe",
    "playful": "playful light cheerful fun bouncy positive mood",
    "calm": "calm peaceful soft gentle relaxing serene atmosphere",
    "mysterious": "mysterious eerie strange ethereal haunting mood",
    "sad": "sad melancholic somber lonely emotional mood",
    "aggressive": "aggressive harsh gritty distorted fierce loud",
    "subtle": "subtle quiet delicate minimal soft background",
    "retro": "retro vintage analog tape vinyl old school sound",
}

PACK_PATTERNS: list[tuple[str, str]] = [
    ("bbc complete", "pack:bbc"),
    ("##tonal sfx", "pack:tonal-sfx"),
    ("multiply sound", "pack:multiply-film-score"),
    ("peter mckinnon", "pack:peter-mckinnon"),
    ("artlist", "pack:artlist"),
    ("envato", "pack:envato"),
    ("invato", "pack:envato"),
    ("mrsnooze", "pack:mrsnooze"),
    ("editbynilesh", "pack:editbynilesh"),
    ("camerasoundspack", "pack:camera-sounds"),
    ("bowed cymbals", "pack:bowed-cymbals"),
    ("bowed metals", "pack:bowed-metals"),
    ("glitch sound effects", "pack:glitch-pack"),
    ("abstract (100)", "pack:abstract-100"),
    ("ambience (100)", "pack:ambience-100"),
    ("drums (100)", "pack:drums-100"),
    ("impacts (100)", "pack:impacts-100"),
    ("dec 2025downloaded music", "pack:music-2025"),
]

MUSIC_FOLDER_HINTS = (
    "downloaded music",
    "/music/",
    "heavy metal",
    "positive attitude",
    "vlog-",
    "for-vlog",
    "urban-vlog",
    "film score collection",
    "story loops",
)


def normalize_rows(mat: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(mat, axis=1, keepdims=True)
    norms = np.where(norms == 0, 1.0, norms)
    return mat / norms


def detect_pack(path_lower: str) -> str | None:
    for needle, tag in PACK_PATTERNS:
        if needle in path_lower:
            return tag
    return None


def duration_tag(duration_s: float, path_lower: str) -> str:
    if duration_s >= 90.0 or (duration_s >= 40.0 and any(h in path_lower for h in MUSIC_FOLDER_HINTS)):
        return "background-music"
    if duration_s < 1.0:
        return "sfx-micro"
    if duration_s < 5.0:
        return "sfx-short"
    if duration_s < 15.0:
        return "sfx-medium"
    if duration_s < 40.0:
        return "sfx-long"
    return "ambience-or-loop"


def clean_filename_hint(path: str) -> str:
    stem = Path(path).stem
    stem = re.sub(r"[_\-\.]+", " ", stem)
    stem = re.sub(r"\s+", " ", stem).strip()
    return stem


def main() -> None:
    parser = argparse.ArgumentParser(description="Offline zero-shot CLAP auto-tagger for SoundNest")
    parser.add_argument("--data-dir", default="/Volumes/Transecnd/projects/soundnest/data")
    parser.add_argument("--dry-run", action="store_true", help="Print sample tags without writing")
    parser.add_argument("--sample", type=int, default=20, help="Number of sample outputs to print")
    parser.add_argument("--low-conf-out", default="/Volumes/Transecnd/projects/soundnest/data/low_confidence_review.json")
    parser.add_argument("--only-new", action="store_true", help="Keep all existing user_data rows untouched and only tag newly indexed files")
    args = parser.parse_args()

    db_path = Path(args.data_dir) / "lancedb"
    db = lancedb.connect(str(db_path))
    files_tbl = db.open_table("files").to_arrow()
    ud_table = db.open_table("user_data")

    # Filter to valid audio rows that have embeddings
    indices: list[int] = []
    vecs: list[np.ndarray] = []
    for i in range(files_tbl.num_rows):
        if files_tbl["status"][i].as_py() != "ok":
            continue
        v = files_tbl["file_vec"][i].as_py()
        if v is None:
            continue
        indices.append(i)
        vecs.append(np.asarray(v, dtype=np.float32))

    print(f"Loaded {len(indices)} valid audio embeddings from LanceDB.")
    audio_mat = normalize_rows(np.vstack(vecs))

    print("Loading CLAP text encoder (from local Transcend cache)...")
    embedder = ClapEmbedder(model_id="laion/larger_clap_general", precision="fp16")

    cat_labels = list(CATEGORY_PROMPTS.keys())
    cat_texts = [CATEGORY_PROMPTS[k] for k in cat_labels]
    cat_vecs = normalize_rows(np.vstack([embedder.embed_text(t) for t in cat_texts]).astype(np.float32))

    mood_labels = list(MOOD_PROMPTS.keys())
    mood_texts = [MOOD_PROMPTS[k] for k in mood_labels]
    mood_vecs = normalize_rows(np.vstack([embedder.embed_text(t) for t in mood_texts]).astype(np.float32))

    print(f"Scoring {len(indices)} clips against {len(cat_labels)} categories and {len(mood_labels)} moods...")
    cat_scores = audio_mat @ cat_vecs.T   # (N, C)
    mood_scores = audio_mat @ mood_vecs.T  # (N, M)

    # Preserve existing favorites/manual notes if any
    existing_ud: dict[str, dict[str, Any]] = {}
    if ud_table.count_rows() > 0:
        ea = ud_table.to_arrow()
        for j in range(ea.num_rows):
            fid = ea["file_id"][j].as_py()
            existing_ud[fid] = {
                "favorite": bool(ea["favorite"][j].as_py()),
                "user_tags": list(ea["user_tags"][j].as_py() or []),
                "note": ea["note"][j].as_py() or "",
            }

    out_fids: list[str] = []
    out_favs: list[bool] = []
    out_tags: list[list[str]] = []
    out_notes: list[str] = []
    low_conf: list[dict[str, Any]] = []
    samples: list[str] = []

    rng = np.random.default_rng(42)
    sample_idx_set = set(rng.choice(len(indices), size=min(args.sample, len(indices)), replace=False).tolist())

    for row_pos, idx in enumerate(indices):
        fid = files_tbl["file_id"][idx].as_py()
        path = files_tbl["path"][idx].as_py() or ""
        path_lower = path.lower()
        dur = float(files_tbl["duration_s"][idx].as_py() or 0.0)
        loop_score = float(files_tbl["loop_score"][idx].as_py() or 0.0)
        lufs = files_tbl["lufs_integrated"][idx].as_py()

        # Top 2 categories above threshold
        c_row = cat_scores[row_pos]
        c_order = np.argsort(-c_row)
        top_cat_1 = cat_labels[c_order[0]]
        top_cat_1_s = float(c_row[c_order[0]])
        top_cat_2 = cat_labels[c_order[1]]
        top_cat_2_s = float(c_row[c_order[1]])

        cats: list[str] = []
        if top_cat_1_s >= 0.20:
            cats.append(top_cat_1)
        if top_cat_2_s >= 0.24 and top_cat_2 != top_cat_1:
            cats.append(top_cat_2)

        # Top 1-2 moods above threshold
        m_row = mood_scores[row_pos]
        m_order = np.argsort(-m_row)
        moods: list[str] = []
        if float(m_row[m_order[0]]) >= 0.18:
            moods.append(mood_labels[m_order[0]])
        if float(m_row[m_order[1]]) >= 0.24 and m_order[1] != m_order[0]:
            moods.append(mood_labels[m_order[1]])

        d_tag = duration_tag(dur, path_lower)
        tags: list[str] = [d_tag]
        tags.extend(cats)
        tags.extend(moods)
        if loop_score >= 0.72 and dur >= 1.5:
            tags.append("loopable")
        if lufs is not None and lufs >= -11.0 and dur < 10.0:
            tags.append("punchy")

        pack = detect_pack(path_lower)
        if pack:
            tags.append(pack)

        # Preserve existing favorites/manual/Gemini notes & tags
        prev = existing_ud.get(fid)
        if prev and args.only_new:
            out_fids.append(fid)
            out_favs.append(prev["favorite"])
            out_tags.append(prev["user_tags"])
            out_notes.append(prev["note"])
            continue
        # Preserve any existing manual user tags (when not using --only-new)
        if prev:
            for ut in prev["user_tags"]:
                if ut not in tags:
                    tags.append(ut)

        # Dedupe preserving order
        seen: set[str] = set()
        clean_tags = [t for t in tags if not (t in seen or seen.add(t))]

        # Build concise human-readable note
        kind_label = "Background music" if d_tag == "background-music" else ("Ambience / loop" if d_tag == "ambience-or-loop" else "SFX")
        cat_txt = ", ".join(cats) if cats else "unclassified"
        mood_txt = f" · mood: {', '.join(moods)}" if moods else ""
        loop_txt = " · loopable" if "loopable" in clean_tags else ""
        conf_pct = int(round(max(0.0, min(1.0, (top_cat_1_s - 0.05) / 0.35)) * 100))
        note = f"Auto-tag (CLAP {conf_pct}%): {kind_label} — {cat_txt}{mood_txt} · {dur:.1f}s{loop_txt}"
        if prev and prev["note"] and not prev["note"].startswith("Auto-tag (CLAP"):
            note = f"{prev['note']}\n{note}"

        if top_cat_1_s < 0.20:
            low_conf.append({
                "file_id": fid,
                "name": Path(path).name,
                "path": path,
                "duration_s": round(dur, 2),
                "top_guess": top_cat_1,
                "score": round(top_cat_1_s, 4),
            })

        out_fids.append(fid)
        out_favs.append(prev["favorite"] if prev else False)
        out_tags.append(clean_tags)
        out_notes.append(note)

        if row_pos in sample_idx_set:
            samples.append(f"  [{dur:>5.1f}s] {clean_filename_hint(path)[:45]:<45} -> tags={clean_tags} (top={top_cat_1}:{top_cat_1_s:.2f})")

    low_conf.sort(key=lambda x: x["score"])

    print("\n=== SAMPLE TAGGED CLIPS ===")
    for s in samples:
        print(s)
    print(f"\nTotal tagged: {len(out_fids)}")
    print(f"Low-confidence clips queued for optional Gemini Helium audio-sheet review: {len(low_conf)}")

    if args.dry_run:
        print("DRY RUN: no database writes performed.")
        return

    # Save low-confidence review queue for optional batched Gemini Helium listening
    Path(args.low_conf_out).write_text(json.dumps(low_conf, indent=2, ensure_ascii=False), encoding="utf-8")

    # Write clean user_data table atomically via overwrite
    schema = pa.schema([
        pa.field("file_id", pa.string()),
        pa.field("favorite", pa.bool_()),
        pa.field("user_tags", pa.list_(pa.string())),
        pa.field("note", pa.string()),
    ])
    table = pa.table(
        {
            "file_id": pa.array(out_fids, type=pa.string()),
            "favorite": pa.array(out_favs, type=pa.bool_()),
            "user_tags": pa.array(out_tags, type=pa.list_(pa.string())),
            "note": pa.array(out_notes, type=pa.string()),
        },
        schema=schema,
    )
    db.create_table("user_data", data=table, mode="overwrite")
    print(f"SUCCESS: Wrote {len(out_fids)} tagged entries to LanceDB user_data table!")
    print(f"Saved low-confidence queue to {args.low_conf_out}")


if __name__ == "__main__":
    main()
