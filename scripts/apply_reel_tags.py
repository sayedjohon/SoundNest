#!/usr/bin/env python3
"""Apply Gemini Helium audio-reel tags and notes into SoundNest via its running server API."""
from __future__ import annotations

import argparse
import json
import urllib.request
from pathlib import Path
from typing import Any


def post_cmd(base_url: str, cmd: str, payload: dict[str, Any]) -> dict[str, Any]:
    req = urllib.request.Request(
        f"{base_url}/api/commands/{cmd}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", default="/Volumes/Transecnd/projects/soundnest/data/reels/reels_manifest.json")
    parser.add_argument("--tags-json", required=True, help="JSON file with {reel_id: [{index, tags, note}]}")
    parser.add_argument("--progress", default="/Volumes/Transecnd/projects/soundnest/data/reels/progress.json")
    parser.add_argument("--server", default="http://127.0.0.1:8765")
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    updates = json.loads(Path(args.tags_json).read_text(encoding="utf-8"))
    prog_path = Path(args.progress)
    progress = json.loads(prog_path.read_text(encoding="utf-8")) if prog_path.exists() else {"completed_reels": []}
    done_set = set(progress.get("completed_reels", []))

    applied = 0
    for reel_id, items in updates.items():
        if reel_id not in manifest:
            print(f"SKIP unknown reel: {reel_id}")
            continue
        clip_map = {c["index"]: c for c in manifest[reel_id]["clips"]}
        for item in items:
            c = clip_map.get(int(item["index"]))
            if not c:
                continue
            fid = c["file_id"]
            tags = [str(t).strip().lower() for t in item.get("tags", []) if str(t).strip()]
            note = str(item.get("note", "")).strip()
            if tags:
                post_cmd(args.server, "tag", {"sounds": [fid], "add": tags, "remove": []})
            if note:
                full_note = f"Gemini Helium: {note}"
                post_cmd(args.server, "note", {"sound": fid, "note": full_note})
            applied += 1
        done_set.add(reel_id)
        print(f"Applied {len(items)} updates from {reel_id}")

    progress["completed_reels"] = sorted(done_set)
    prog_path.write_text(json.dumps(progress, indent=2), encoding="utf-8")
    print(f"SUCCESS: Applied {applied} clip updates. Completed reels: {len(done_set)}/{len(manifest)}")


if __name__ == "__main__":
    main()
