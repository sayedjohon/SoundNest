# SoundNest

**Local AI Sound Effects Library, Musical Analyzer & Non-Destructive Audio Studio**

![Python 3.12](https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Native%20App-000000?logo=apple&logoColor=white)
![CUDA](https://img.shields.io/badge/CUDA-fp16%20CLAP-76B900?logo=nvidia&logoColor=white)
![LanceDB](https://img.shields.io/badge/LanceDB-Hybrid%20RRF-6E56CF)
![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20HTTP-000000)

SoundNest turns massive folders of sound effects, foley, and background music into a fast,
searchable, offline audio studio. Point it at your local directories, describe what you hear in
everyday words (for example *"heavy rain on a tin roof"* or *"slow wooden floor creak in an empty
room"*), and SoundNest immediately ranks the closest matches — even when files have vague names or
zero tags. From there, trim the clip, dial in a full effects chain, build a seamless loop, generate
round-robin takes, or split long recordings at their pauses, then save the result straight back
into your library.

<p align="center">
  <img src="docs/images/studio-demo.gif" alt="Searching for a sound, opening it in the SoundNest Studio, and shaping it live with EQ and a limiter" width="800">
</p>

Both humans and AI agents share the exact same engine: use the web app or native macOS desktop app
yourself, or connect coding agents and assistants through the built-in command-line tool and MCP
server so they can search, tag, analyze, and process audio automatically.

Everything runs **100% locally and offline** on your own machine — no account, no cloud uploads, no
subscriptions, and no telemetry.

<table>
  <tr>
    <td><a href="docs/images/library-search.png"><img src="docs/images/library-search.png" alt="Library search with waveforms and highlighted matching sections"></a><br><sub>Hybrid semantic & keyword search</sub></td>
    <td><a href="docs/images/studio-eq.png"><img src="docs/images/studio-eq.png" alt="Studio effects chain featuring EQ with live spectrum and draggable bands"></a><br><sub>Full non-destructive FX chain</sub></td>
    <td><a href="docs/images/studio-loop.png"><img src="docs/images/studio-loop.png" alt="Loop editor showing a smooth crossfade across the seam"></a><br><sub>Click-free seamless loops</sub></td>
  </tr>
  <tr>
    <td><a href="docs/images/studio-variations.png"><img src="docs/images/studio-variations.png" alt="Variations view displaying six round-robin takes"></a><br><sub>Round-robin variations</sub></td>
    <td><a href="docs/images/studio-split.png"><img src="docs/images/studio-split.png" alt="Split editor slicing a long recording at natural pauses"></a><br><sub>Auto-split at pauses</sub></td>
    <td><a href="docs/images/studio-save.png"><img src="docs/images/studio-save.png" alt="Export dialog with format, sample rate, file list, and options"></a><br><sub>Complete export & zip control</sub></td>
  </tr>
</table>

## Key Features

- **Natural-language & keyword audio search:** Describe how a sound feels or behaves in plain
  English while also matching filenames, folder trees, and embedded audio metadata.
- **Musical analysis & mood tagging:** Automatic **BPM / tempo detection**, **musical key
  detection** (major and minor), and harmonic cues for background music, soundtracks, and stems.
- **Find similar sounds:** Pick any indexed clip — or drag in an external audio file — to locate
  the closest matching hits, ambience, and textures across your entire vault.
- **Keyboard-first auditioning & DaVinci Resolve workflow:** Step through results and play clips
  without leaving the keyboard, or drag real audio files straight from the native macOS app into
  DaVinci Resolve or Finder.
- **Non-destructive Studio & effects chain:** Trim clips, then stack level, tone, dynamics, pitch,
  and reverb-tail modules without modifying your original source files.
- **Loops, variations & pause splitting:** Build seamless crossfaded loops, generate round-robin
  variations for game audio, or slice long dialogue and recording sessions into separate files at
  their pauses.
- **Favorites, custom tags & notes:** Curate go-to sounds for film edits, YouTube videos, podcasts,
  and game projects.
- **Built for AI agents:** Full CLI and MCP server let coding agents search your library, inspect
  metadata, run effects chains, and export finished assets. See
  [AI Agent Integration](#ai-agent-integration).
- **Local network browsing:** Open the library read-only from any other computer on your home or
  studio LAN.

Ideal for **video editors, DaVinci Resolve users, YouTubers, filmmakers, sound designers, podcast
producers, and game audio developers** managing large audio libraries.

## Getting Started

SoundNest works on **macOS**, **Windows 10/11**, and **Linux**. Install two free prerequisites:

1. [**uv**](https://docs.astral.sh/uv/getting-started/installation/) (Windows:
   `winget install --id=astral-sh.uv -e`)
2. [**Node.js**](https://nodejs.org/en/download) 20 or newer

Download or clone this repository, then launch:

- **macOS:** run `./start_mac.sh` (or build the native desktop app with `macos/build_mac_app.sh`)
- **Windows:** double-click `start.bat`
- **Linux:** run `./start.sh`

On first launch, SoundNest sets up dependencies automatically and opens at `http://127.0.0.1:8765`.
Add one or more audio folders in the app — search unlocks progressively as soon as the first batch
is indexed. An NVIDIA GPU dramatically speeds up initial scans of huge libraries, while Apple
Silicon and CPU machines work cleanly without one.

## AI Agent Integration

SoundNest includes both a command-line interface and an MCP server so AI assistants and coding
agents can operate your library and Studio effects chain directly.

- **Coding agents** (Claude Code, Codex, Cursor, Gemini): install the skill once with
  `uv run soundnest skill install claude` (or `codex`, `cursor`, `gemini`).
- **MCP clients:** point your client at `uv run soundnest mcp`.

Full details and advanced recipes are covered under [Developer Guide](#developer-guide).

## Accessing From Another Computer

Start SoundNest with `uv run soundnest serve --host 0.0.0.0` on the machine storing your audio
files, then open `http://<host-ip>:8765` from another device on the same network. Remote browsers
can search, preview, edit, and download clips; library-modifying actions stay restricted to the host
machine. There is no authentication, so use this only on trusted local networks.

---

## Developer Guide

### How SoundNest Works

- **Hybrid Search Engine:** Merges two ranked lists with Reciprocal Rank Fusion — neural audio-text
  embeddings from LAION's CLAP model (`laion/larger_clap_general`, 512-d, 10 s windows with a 5 s
  hop) and BM25 full-text search across filenames, folder paths, container tags, BWF `bext`, and
  iXML. Both live in **LanceDB**. Similarity search queries nearest neighbors over the same audio
  vectors.
- **Progressive Background Indexing:** Multi-worker CPU decoding paired with batched GPU embedding
  (fp16 on CUDA, CPU fallback) and periodic commits so you can begin searching before large scans
  finish.
- **Musical Intelligence Pipeline:** Extracts BPM/tempo, musical key, major/minor scale mode, and
  harmonic tags during indexing or batch backfill (`backend/musical.py`, `backend/musical_tags.py`,
  `backend/harmonic_tools.py`).
- **Studio Web App & Native Shell:** Built with React + TypeScript + Vite on the SoundNest UI design
  system. All audio processing executes through the Python backend effects chain
  ([ADR 0011](docs/adr/0011-backend-effects-chain.md)); the browser handles playback, visualization,
  and live parameter control, backed by bundled FFmpeg. The optional native Swift macOS app
  (`macos/SoundNest.app`) enables real-file drag-and-drop directly into DaVinci Resolve.
- **Unified CLI & MCP Layer:** Both interfaces wrap one shared command module
  ([ADR 0013](docs/adr/0013-cli-first-agent-interface.md)), guaranteeing identical parameters,
  outputs, and error codes.

See the [Architecture Overview](docs/architecture/overview.md) for the full design.

### System Requirements & Supported Formats

The launcher installs Python (3.12, pinned in `.python-version`), Python and frontend packages,
PyTorch with bundled CUDA libraries (on Windows/Linux), and FFmpeg via `imageio-ffmpeg`. To override
with a system binary, configure `[paths] ffmpeg` (and optionally `ffprobe`) in `config.toml`;
`"auto"` uses the bundled copy.

GPU acceleration requires only a current [NVIDIA driver](https://www.nvidia.com/en-us/drivers/)
(580 series or newer for the CUDA 13 PyTorch build), with no separate CUDA toolkit install. 8 GB
VRAM is the baseline target; CPU-only machines run identically at slower indexing speeds.

- **Indexed input formats:** WAV, FLAC, AIFF, MP3, Ogg Vorbis, Opus, M4A/AAC, and WMA
  (`[library] extensions` in `config.toml`).
- **Export output formats:** WAV, FLAC, MP3, Ogg Vorbis, and Opus.

### Manual Setup & CLI Reference

```powershell
# 1. Install Python dependencies (includes CUDA PyTorch on Windows/Linux)
uv sync --extra dev

# 2. Create local configuration
Copy-Item config.example.toml config.toml

# 3. Index one or more sound library folders from the CLI
uv run soundnest index "D:/SFX"

# 4. Search from the CLI (JSON when piped; use --json / --no-json to choose)
uv run soundnest search "slow wooden floor creak, large empty house" -k 20
uv run soundnest search "metallic clang dur:0.5-4 -voice" -q "door slam" --mode hybrid
uv run soundnest similar <file_id-or-path>
uv run soundnest detail <file_id-or-path>
# When `soundnest serve` is running, read commands answer from it (model lifecycle follows
# `[model]` in config.toml); pass --in-process to skip it or --server to require it. Restart
# `serve` after updating the app so versions stay in sync.
# Note for Windows PowerShell 5.1: UTF-8 $OutputEncoding inserts a BOM when piping; SoundNest's
# stdin strips it automatically, though downstream tools may expect utf-8-sig.

# Library management: roots, indexing, favorites, tags, notes, paths, export
uv run soundnest status                        # roots, background indexer, file counts
uv run soundnest roots add "D:/SFX/Foley"      # indexes immediately when `serve` is running
uv run soundnest rescan --wait                 # trigger a background rescan on the server
uv run soundnest favorite <sound>... [--off]
uv run soundnest tag <sound>... --add wind --remove draft
uv run soundnest note <sound> "use for the cliff scene"
uv run soundnest browse --favorites --user-tag wind
uv run soundnest paths <sound>...
uv run soundnest export <sound>... --to D:/Picks   # or --zip D:/picks.zip; never overwrites
# Pipe sound IDs from stdin using '-':
#   uv run soundnest search wind | jq -r '.searches[].results[].file_id' | uv run soundnest export - --to picks

# Studio effects chains over files, folders, or search hits
uv run soundnest fx modules                    # list modules, params, and chain schema (--json)
uv run soundnest fx render chain.json <sound> -o out.flac --bit-depth 24
uv run soundnest fx apply chain.json D:/SFX/Raw --to D:/SFX/Processed --suffix _clean
# Outputs saved inside a library folder are indexed immediately (--no-index to skip).
# While `serve` runs, library writes route through the server (single writer), and `index`
# is refused there — use `rescan` instead.

# 5. Inspect library stats
uv run soundnest stats

# 6. Run search quality evaluation harness
uv run soundnest eval eval/queries.example.yaml -v hybrid -v audio_only -v keyword_only --show-misses

# 7. Build frontend and launch Web UI + HTTP API on http://127.0.0.1:8765
cd web
npm ci
npm run build
cd ..
uv run soundnest serve
```

The search bar accepts inline filters (`dur:0-2`, `loop:true`, `fmt:wav`, `tag:impact`, `fav:true`,
`"exact phrase"`, and `-exclude`). See the complete reference in
[docs/cli-reference.md](docs/cli-reference.md).

### Search Model Memory Lifecycle

Text search and similarity lookup rely on the CLAP embedding model, which uses VRAM (or system RAM
on CPU) and takes a few seconds to load. The `[model]` section of `config.toml` controls its
lifecycle:

- `start_warm` preloads the model when the server starts.
- `keep_warm_minutes` determines how long it stays resident after its last query (`-1`, the
  default, keeps it loaded until exit; `0` unloads right after every query).

Unloading frees memory back to the OS; the next search reloads it automatically and displays a
loading state in the Library ([ADR 0024](docs/adr/0024-search-model-lifecycle.md)).

### LAN Access & Security Details

Bind to all network interfaces with `serve --host 0.0.0.0` and allow port `8765` through the host
firewall. Access the app by IP address — connecting via hostname (`http://mypc.local:8765`) loads
the page, but `POST` requests (including search) are blocked, and unknown hostnames are rejected
outright by the DNS-rebinding guard
([ADR 0037](docs/adr/0037-requests-must-name-this-server.md)). All write operations (folder setup,
saving, favorites, tags, notes, and Finder/Explorer reveal) stay host-only at `http://localhost:8765`
and are hidden on remote browsers. No login is built in
([ADR 0008](docs/adr/0008-lan-access-from-other-machines.md),
[ADR 0023](docs/adr/0023-lan-clients-are-read-only.md)).

### Agent Skill & PATH Configuration

On Windows, `start.bat` adds `soundnest` to your user PATH (and updates it if the folder moves), so
agents can invoke it from any working directory; open a fresh terminal after first setup. Without
`--config` or `SOUNDNEST_CONFIG`, the CLI always resolves the SoundNest installation's own
`config.toml` (never one in the caller's cwd,
[ADR 0036](docs/adr/0036-the-working-folder-never-configures-the-app.md)), ensuring it hits the
same library and running server
([ADR 0025](docs/adr/0025-cli-finds-the-app-it-belongs-to.md)). Run `soundnest --help` to point an
agent straight at the skill.

The skill bundles task recipes alongside a command reference generated from your installed version.
Re-run install after updating SoundNest:

```powershell
uv run soundnest skill install claude   # or codex, cursor, gemini; --project, or --dir DIR
uv run soundnest skill show             # print SKILL.md (--reference for the full spec)
uv run soundnest skill uninstall claude # remove it again (custom files remain untouched)
```

### MCP Server Usage

```powershell
# Stdio transport for local MCP clients (Claude Desktop, Cursor, etc.)
uv run soundnest mcp

# Streamable HTTP transport; remote hosts only expose read-only tools
uv run soundnest mcp --transport streamable-http --host 127.0.0.1 --port 8766
```

Every CLI command becomes an MCP tool sharing the same name (`search`, `similar`, `browse`,
`favorite`, `fx_apply`, and more), parameters, outputs, and errors; `index` and `eval` remain
CLI-only. Live servers handle searches and mutations automatically, and `rescan` supports `wait` to
return after indexing completes. Supporting clients also expose two resources (effect modules and
library status) plus built-in prompts (find sounds, find a loop, process sounds).

### Testing & Verification

```powershell
# Python linting, formatting, static types, and tests
uv run --extra dev ruff check backend tests
uv run --extra dev black --check backend tests
uv run --extra dev mypy backend tests
uv run --extra dev pytest -v -p no:cacheprovider

# Frontend TypeScript check, production build, and Playwright e2e suite
cd web
npm run build
npm run test:e2e
```

### Troubleshooting

- **Model mismatch on index/search:** SoundNest refuses to mix embeddings generated by different
  checkpoints in the same database. Run `soundnest index --reindex` (or click **Rebuild all** in
  the Folders modal) to regenerate tables with the active model, or change `paths.data_dir` in
  `config.toml`.
- **High-bit-depth / multichannel / AIFF playback issues:** `/api/audio/{file_id}` automatically
  detects browser-incompatible formats and transcodes them on the fly to a cached 48 kHz 16-bit PCM
  WAV stream with full HTTP `Range` seeking.

### Project Structure

```text
.github/workflows/    CI checks (Python lint/type/test, web build and e2e)
backend/              Python package `soundnest`
  fx/                 Studio effects chain: modules, executor, reverb_tail, stage cache, /api/fx
  cli.py              Typer CLI (shared commands plus serve and mcp)
  commands.py         Shared command layer backing CLI and MCP
  commands_fx.py      Audio commands: fx, variations, split, and loop
  dispatch.py         Routes commands to the live server or in-process
  server_client.py    CLI client for talking to a local server
  skill.py            Agent skill installer and generated reference builder
  agent_skill/        SKILL.md hand-authored half of the agent skill
  search_types.py     Lightweight search types without heavy imports
  config.py           TOML config models; library roots stored in settings.json
  scan.py             Directory walker, long/unicode path handling, manifest diffing
  ffmpeg.py           FFmpeg binary resolver (bundled or configured override)
  decode.py           FFmpeg decoding and in-process audio probing
  transcode.py        Export encoding with 16-bit TPDF dithering
  riff.py             RIFF/RF64 chunk reader and writer
  export_metadata.py  Preserves source metadata and loop points on export
  filenames.py        Sanitizes user-supplied output filenames
  metadata.py         Container tags, BWF bext, iXML, path/filename tokenizer
  features.py         Duration, integrated LUFS, peak dBFS, loop score, waveform peaks
  musical.py          BPM/tempo, musical key, and major/minor analysis
  musical_tags.py     Maps musical features into searchable tags
  harmonic_tools.py   Harmonic helpers for key and scale workflows
  backfill_musical.py Batch musical metadata backfill script
  embed_common.py     Embedder protocol and 10s/5s windowing (torch-free)
  embed.py            CLAP audio-text embedder (model worker process)
  model_host.py       On-demand model loader and idle unloader
  model_worker.py     Isolated search model process
  indexer.py          Multi-worker CPU decode + batched GPU indexer with live commits
  store.py            LanceDB tables (files, chunks, user_data), browse, FTS/KNN queries
  search.py           Hybrid retrieval, inline query parser, RRF fusion, similarity
  loop_search.py      Backend loop candidate finder
  api.py              FastAPI HTTP server, background indexer, Range streaming, transcode cache
  host_guard.py       Allowed Host header guard (DNS-rebinding protection)
  version.py          Installed package version
  mcp_server.py       MCP adapter exposing commands as tools (`soundnest mcp`)
  eval/harness.py     Search evaluation harness (Recall@10/50, MRR, nDCG@20)
web/                  React + TypeScript + Vite SPA (SoundNest UI design system)
  src/components/     AboutModal, MiniWaveform, SpectrumMeter, DetailPanel, FolderTree, DsControls
  src/editor/         StudioView, EditorWaveform, SeamScope, chain/, timeline/, audio/fxClient
  e2e/                Playwright end-to-end tests (Keyboard Contract)
macos/                Native Swift desktop wrapper (SoundNest.app) & icon build script
scripts/              Auto-tagging, reel builder, and utility scripts
tests/                Unit and integration test suite
docs/                 Architecture, ADRs, CLI reference, specs, roadmap, git strategy
start_mac.sh          macOS launch helper
start.bat             Windows one-step install, build, and launch script
start.sh              Linux one-step install, build, and launch script
AGENTS.md             Context and conventions for AI agents
PICKUP.md             Session handoff state
```

### Documentation

- [Architecture Overview](docs/architecture/overview.md)
- [Architecture Decisions](docs/adr/)
- [Roadmap](docs/ROADMAP.md)
- [Git Strategy](docs/git-strategy.md)

## Keywords

Sound effects manager · Local AI SFX search · Offline audio library · Semantic audio search ·
CLAP audio embeddings · Musical key detector · BPM analyzer · Major and minor mood tagging ·
DaVinci Resolve SFX workflow · Video editor sound library · Podcast audio tool · Game audio
pipeline · Non-destructive audio editor · Seamless loop maker · Round-robin sound variations ·
Auto split recordings at pauses · MCP audio server · CLI sound tool · macOS sound effects app ·
LanceDB hybrid search · FFmpeg effects chain.

## Author & Credits

**SoundNest** is created and maintained by **Sayed Johon** (**JunoVerse AI**).

- **Website:** [junoverseai.com](https://junoverseai.com)
- **GitHub:** [github.com/sayedjohon](https://github.com/sayedjohon)
- **Email:** [contact.sayedjohon@gmail.com](mailto:contact.sayedjohon@gmail.com)
- **WhatsApp / Phone:** [+880 1972-072408](tel:+8801972072408)
- **YouTube:** [@JunoVerseAI](https://www.youtube.com/@JunoVerseAI)
- **X / Twitter:** [@sayedaljohon](https://x.com/sayedaljohon)
- **LinkedIn:** [in/sayedjohon](https://www.linkedin.com/in/sayedjohon/)
- **Facebook:** [facebook.com/Sjohon](https://www.facebook.com/Sjohon/)
- **Instagram:** [@sayed.johon](https://www.instagram.com/sayed.johon/)
- **Telegram:** [t.me/sayedjohon](https://t.me/sayedjohon)
- **Other Projects:** [PeeAI](https://www.peeai.com) · [MicTab](https://www.mictab.com)

SoundNest builds on excellent open source software: LAION's CLAP model for semantic search,
LanceDB, PyTorch and Transformers, FFmpeg and libsndfile for audio I/O, FastAPI, React, Vite,
Lucide icons, and the Geist, Familjen Grotesk, and JetBrains Mono fonts. Full license notices live
in [Third-Party Notices](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE) © 2026 Sayed Johon (JunoVerse AI). Third-party components retain their own licenses;
see [Third-Party Notices](THIRD_PARTY_NOTICES.md).
