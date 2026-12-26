---
name: soundnest-sfx-library
description: Master reference & workflow guide for Sayed Johon's local SoundNest SFX & Background Music Library on the M4 Mac Mini (stored 100% on Transcend external APFS drive). Covers setup, starting/stopping, searching via CLI/HTTP/MCP, adding new folders, offline CLAP auto-tagging, and batched Gemini Helium audio-reel tagging.
---

# SoundNest SFX & Background Music Library — Master Guide

> **Last Updated**: `2026-12-24 09:07:00 +06:00`  
> **Owner**: Sayed Johon  
> **Host**: M4 Mac Mini (`johonmini`, Apple Silicon MPS enabled)

---

## 1. Golden Rules (Never Break These)
1. **100% Read-Only Source Library**: NEVER rename, move, or delete original audio files inside `/Volumes/SJ Primary/Video/#Youtube music and intro/DOWnLOADED SFX 1 second` unless the user explicitly asks and confirms.
2. **Keep Mac Mini Internal SSD Clean**: ALL app files, Python `.venv`, Hugging Face CLAP cache, LanceDB database, waveforms, and temp audio reels MUST live on `/Volumes/Transecnd/projects/soundnest/`. Never install caches on `/`.
3. **Single-Writer Rule for LanceDB**: When `soundnest serve` is running, it is the database's single writer. Use the CLI (`soundnest tag` / `note` / `rescan`) or HTTP API while running. Only write directly to LanceDB (`auto_tag_clap.py` or `apply_reel_tags.py`) when `serve` is stopped, then restart `serve`.
4. **Always Set External Cache Env Vars**:
   ```bash
   APP_DIR="/Volumes/Transecnd/projects/soundnest"
   export UV_CACHE_DIR="$APP_DIR/.cache/uv"
   export UV_PYTHON_INSTALL_DIR="$APP_DIR/.cache/python"
   export HF_HOME="$APP_DIR/.cache/huggingface"
   export npm_config_cache="$APP_DIR/.cache/npm"
   ```

---

## 2. Exact Locations & Architecture

| Component | Path / URL | Notes |
|---|---|---|
| **Original Audio Library (Read-Only)** | `/Volumes/SJ Primary/Video/#Youtube music and intro/DOWnLOADED SFX 1 second` | 8,500 valid audio files indexed (SFX + background music) |
| **SoundNest App Root (APFS)** | `/Volumes/Transecnd/projects/soundnest` | Cloned from `sayedjohon/soundnest` (MIT) |
| **Python Virtualenv** | `/Volumes/Transecnd/projects/soundnest/.venv` | Python 3.12, PyTorch 2.14.1 (MPS enabled), LanceDB 0.40 |
| **Model Cache (LAION-CLAP)** | `/Volumes/Transecnd/projects/soundnest/.cache/huggingface` | `laion/larger_clap_general` (offline, ~600MB) |
| **LanceDB Database & Waveforms** | `/Volumes/Transecnd/projects/soundnest/data/` | ~453 MB total (`files`, `chunks`, `user_data` tables + `peaks/`) |
| **Config File** | `/Volumes/Transecnd/projects/soundnest/config.toml` | Points to SFX root, `data_dir = "./data"`, port `8765` |
| **Mac Launcher Script** | `/Volumes/Transecnd/projects/soundnest/start_mac.sh` | Starts server with all external cache env vars set |
| **Offline CLAP Auto-Tagger** | `/Volumes/Transecnd/projects/soundnest/scripts/auto_tag_clap.py` | Zero-API tagging for all 8,500 files (~8s total) |
| **Audio Reel Batch Builder** | `/Volumes/Transecnd/projects/soundnest/scripts/build_audio_reels.py` | Stitches 25 clips/reel into MP3s for Gemini Helium review |
| **Reel Tag Applier** | `/Volumes/Transecnd/projects/soundnest/scripts/apply_reel_tags.py` | Writes Gemini Helium tags/notes back to SoundNest |
| **Low-Confidence Queue** | `/Volumes/Transecnd/projects/soundnest/data/low_confidence_review.json` | 1,389 clips queued for batched Gemini Helium review |
| **Audio Reels & Manifest** | `/Volumes/Transecnd/projects/soundnest/data/reels/` | `reel_001.mp3`..`reel_056.mp3` + `reels_manifest.json` |
| **Local Web Dashboard** | `http://127.0.0.1:8765` | Visual search, waveforms, keyboard auditioning, FX Studio |
| **Gemini Agent Skill (installed)** | `/Users/johonmini/.agents/skills/soundnest` | Auto-installed via `soundnest skill install gemini` |

### Local Code Patches Applied (`2026-12-25`)
- **`backend/embed.py` (`resolve_device`)**: Added Apple Silicon MPS detection (`torch.backends.mps.is_available() -> "mps"`) so indexing and text search use the M4 Mac Mini GPU instead of CPU.
- **`backend/api.py` (`api_reveal_file`)**: Made Reveal cross-platform without removing Windows support — **Windows** runs `explorer.exe /select, <win_path>`, **macOS** runs `open -R <raw_path>` (Finder highlight), **Linux** runs `xdg-open <parent_dir>`.
- **`web/src/App.tsx`**:
  - Added a dedicated **`GripVertical` drag-to-editor button** next to Edit in Studio / Show in Finder / Find Similar / Favorite.
  - Added native macOS bridge (`window.webkit.messageHandlers.nativeDrag`) so dragging either the Drag button OR any clip row inside `SoundNest.app` starts a **real macOS `NSURL(fileURLWithPath:)` drag** straight into DaVinci Resolve, Final Cut, Premiere, CapCut, Logic, or Finder.
  - In a regular browser, clicking the drag button copies the real file path to clipboard, and `DownloadURL` is now always included on drag.
  - Reveal button tooltip auto-adapts (`Show in Finder (R)` on macOS, `Show in Explorer (R)` on Windows).
- **`macos/SoundNest.app` (`macos/main.swift` + `macos/build_mac_app.sh`)**: Lightweight **86 KB** native Swift `WKWebView` desktop wrapper stored on Transcend drive. Opens `http://127.0.0.1:8765` and turns JS drag events into native macOS `NSDraggingSession` real-file drags. Recompile anytime via `macos/build_mac_app.sh`.

---

## 3. Current Library Snapshot (`2026-12-24`)
- **Total files scanned**: `9,683`
- **Valid audio indexed**: **`8,500`** (`800` under 1s, `2,871` 1–5s, `1,861` 5–15s, `573` 15–30s, `1,855` 30s–2m, `540` over 2m)
- **Errors**: `1,183` — `1,181` are harmless macOS hidden ExFAT `._*` AppleDouble metadata files; only **2** real audio files couldn't be decoded (`22 CROWDS, General Applause - Ends -.wav`, `36 Sanding, Edge Of Plywood.mp3`).
- **Offline CLAP Auto-Tags Applied**: All `8,500` rows in `user_data` populated.
- **Gemini Helium Audio-Reel Listening Pass (`2026-12-24`)**: **56 / 56 reels complete (`1,389 / 1,389` low-confidence clips listened to directly & annotated)** — zero rate limits, zero original files modified.
  - Key tag counts: `background-music` (`1,376`), `tense` (`1,267`), `dramatic` (`960`), `transition` (`931`), `impact` (`773`), `loopable` (`681`), `riser` (`560`), `whoosh` (`517`), `epic` (`481`), `energetic` (`393`), `comedy` (`330`), `duplicate-candidate` (`291`), `ui-click` (`283`), `dark` (`276`), `speech-meme` (`242`), `glitch` (`237`), `ambience` (`232`), `boom` (`226`), `viral-meme` (`166`), `voiceover` (`112`), `watermarked` (`3`), `calm` (`23`).
  - **41 categories** (`whoosh`, `riser`, `impact`, `boom`, `downer`, `glitch`, `ui-click`, `beep`, `camera`, `transition`, `drone`, `horn`, `bell`, `glass`, `metal`, `wood`, `paper`, `footsteps`, `door`, `gunshot`, `sword`, `punch`, `fire`, `water`, `rain`, `wind`, `crowd`, `vehicle`, `clock`, `animal`, `sci-fi`, `horror`, `comedy`, `drums`, `synth`, `orchestral`, `ambience`, `music`, `speech-meme`, `machinery`, `telephone`)
  - **12 moods** (`dark`, `tense`, `epic`, `dramatic`, `energetic`, `playful`, `calm`, `mysterious`, `sad`, `aggressive`, `subtle`, `retro`)
  - **Duration role** (`sfx-micro`, `sfx-short`, `sfx-medium`, `sfx-long`, `ambience-or-loop`, `background-music`)
  - **Traits & packs** (`loopable`, `punchy`, `pack:bbc`, `pack:tonal-sfx`, `pack:envato`, `pack:artlist`, `pack:peter-mckinnon`, `pack:mrsnooze`, etc.)
- **Deleted Verified Duplicate Archives (`2026-12-24`)**: Removed `Multiply3.part01..09.rar` (1,117/1,117 audio exact match) and `Transition Sound Effects (presented by MrSnooze).zip` (19/19 exact match), freeing **~8 GB** on SJ Primary.

---

## 4. Common Commands for Any AI Agent

### Start / Stop / Check Server (Including Desktop Shortcut)
- **Desktop Double-Click Launcher**: `/Users/johonmini/Desktop/SoundNest.command` — double-click to auto-start the server, open the browser, and get an interactive menu (`[1] Start`, `[2] Stop`, `[3] Restart`, `[4] Open browser`, `[5] Show status`, `[q] Stop & Quit`). Automatically checks that the Transcend and SJ Primary drives are mounted.
```bash
# Start server manually (keeps all caches on Transcend)
/Volumes/Transecnd/projects/soundnest/start_mac.sh

# Stop server cleanly
pkill -f "soundnest serve"

# Check status
/Volumes/Transecnd/projects/soundnest/.venv/bin/soundnest status --no-json
```

### Optional Future Move: Always-On Linux Server (`joe@100.80.14.107`)
- **Possible?** Yes — SoundNest supports Linux natively (`serve --host 0.0.0.0 --port 8765`, accessible over LAN `http://192.168.0.116:8765` or Tailscale `http://100.80.14.107:8765`).
- **Requirements**: Copy/plug in the 33 GB audio library (`DOWnLOADED SFX 1 second`) AND the Transcend database folder (`data/` + `.cache/huggingface`) onto the Linux server's storage, and update `roots` in `config.toml`.
- **Trade-off**: Searching the already-built index is fast on Linux, while indexing *new* big packs is faster on the M4 Mac Mini (Apple Silicon GPU). Best hybrid: index new packs on the Mac Mini, then sync the database + new audio files to Linux if you want 24/7 network search.

### Search & Grab Sounds
```bash
FF="/Volumes/Transecnd/projects/soundnest/.venv/bin/soundnest"

# Hybrid semantic + keyword search (JSON output when piped)
$FF search "dark cinematic impact" -k 10 --no-json

# Audio-only CLAP search (ignores filenames completely)
$FF search "whoosh transition" --mode audio_only -k 10 --no-json

# Browse by auto-tags
$FF browse --user-tag whoosh --limit 20 --no-json
$FF browse --user-tag background-music --limit 20 --no-json
$FF browse --user-tag dark --limit 20 --no-json

# Find sounds similar to a specific file
$FF similar <file_id-or-path> -k 10

# Get exact file path(s)
$FF paths <file_id>

# Export selected clips without touching originals
$FF export <file_id1> <file_id2> --to /path/to/output_folder
```

### Add New Files or Folders Later (Complete Agent Runbook)

Follow these exact steps whenever Sayed Johon drops new SFX/music into an existing folder or gives you a brand-new folder path:

```bash
APP_DIR="/Volumes/Transecnd/projects/soundnest"
FF="$APP_DIR/.venv/bin/soundnest"
export UV_CACHE_DIR="$APP_DIR/.cache/uv"
export UV_PYTHON_INSTALL_DIR="$APP_DIR/.cache/python"
export HF_HOME="$APP_DIR/.cache/huggingface"
export npm_config_cache="$APP_DIR/.cache/npm"

# Step 1 — Ensure server is running (or start it via start_mac.sh)
$FF status --no-json

# Step 2A — If adding a BRAND-NEW folder path:
$FF roots add "/Volumes/path/to/new/folder"

# Step 2B — If new files were dropped into an ALREADY registered folder:
$FF rescan --wait

# Step 3 — Stop the server briefly so LanceDB has a single writer
pkill -f "soundnest serve" || true
sleep 2

# Step 4 — Auto-tag ONLY the newly added files (keeps all 8,500 existing tags & Gemini Helium notes intact!)
"$APP_DIR/.venv/bin/python" "$APP_DIR/scripts/auto_tag_clap.py" \
  --only-new \
  --low-conf-out "$APP_DIR/data/low_confidence_new.json"

# Step 5 — Restart SoundNest server on Transcend (all caches stay external!)
nohup "$APP_DIR/start_mac.sh" > "$APP_DIR/data/server.log" 2>&1 &
sleep 3
$FF status --no-json
```

### Listen to Newly Added Low-Confidence Clips with Gemini Helium (Optional)

If Step 4 found any tricky/low-confidence new clips in `low_confidence_new.json`:

```bash
APP_DIR="/Volumes/Transecnd/projects/soundnest"

# Step 6 — Stitch only the NEW low-confidence clips into compact 25-clip MP3 reels
python3 "$APP_DIR/scripts/build_audio_reels.py" \
  --queue "$APP_DIR/data/low_confidence_new.json" \
  --out-dir "$APP_DIR/data/reels_new" \
  --batch-size 25 \
  --clip-max-s 6.0 \
  --gap-s 1.0

# Step 7 — Agent listens to each reel in $APP_DIR/data/reels_new/ using read_file (AudioOptions 0..180000ms)
# and saves tags to $APP_DIR/data/reels_new/tags_new.json in format:
# {"reel_001": [{"index": 1, "tags": ["whoosh", "dark"], "note": "What was actually heard"}]}

# Step 8 — Apply Gemini Helium tags directly into the running SoundNest server
python3 "$APP_DIR/scripts/apply_reel_tags.py" \
  --manifest "$APP_DIR/data/reels_new/reels_manifest.json" \
  --tags-json "$APP_DIR/data/reels_new/tags_new.json" \
  --progress "$APP_DIR/data/reels_new/progress.json" \
  --server "http://127.0.0.1:8765"

# Step 9 — Verify live search & counts
"$APP_DIR/.venv/bin/soundnest" browse --limit 10 --no-json
```

> **Tip for future agents:** Always use `--only-new` when adding new files so existing `Gemini Helium:` notes and manual tags are 100% preserved. Never move, rename, or delete original audio files without explicit user confirmation.

### Connect via MCP (for Claude Desktop, Cursor, Antigravity, etc.)
```json
{
  "mcpServers": {
    "soundnest": {
      "command": "/Volumes/Transecnd/projects/soundnest/.venv/bin/soundnest",
      "args": ["mcp"],
      "env": {
        "HF_HOME": "/Volumes/Transecnd/projects/soundnest/.cache/huggingface"
      }
    }
  }
}
```

---

## 5. Batched Gemini Helium Audio-Reel Workflow (Zero Rate-Limit Risk)
For the `1,389` low-confidence clips (or any future batch of unknown sounds):
1. `build_audio_reels.py` extracts up to **6 seconds** of each clip, normalizes to mono 16kHz MP3, and stitches **25 clips per reel** with a **1.0s silence gap** (~2.5 minutes per reel, ~56 reels total).
2. Gemini Helium reads each reel directly via `read_file` (native audio understanding) — **1 turn per 25 clips**, zero external API burst limits.
3. Gemini outputs clean JSON tags + short plain-English description for each clip index `1..25`.
4. `apply_reel_tags.py` applies those tags & notes via the running SoundNest server CLI/API (`user_tags` + `note`, prefixed with `Gemini Helium:`) and tracks completed reels in `data/reels/progress.json` so work is 100% resumable.
