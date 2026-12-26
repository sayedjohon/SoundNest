# SoundNest Unified Template Pack Specification (v1)

> **Purpose**: Upload this document directly to your research AI agent so it produces a single, validated ZIP file (`soundnest_templates_pack.zip`) containing **120–180 everyday, practical audio effect templates** organized into clean categories.
> Every template shares the **exact same unified schema** (existing built-in templates and new templates live together seamlessly — zero special cases).

---

## 1. Your Mission

Research the web for the audio effects, fixes, and creative presets that **YouTubers, video editors, podcasters, filmmakers, sound designers, and regular everyday creators** actually use most often (think Adobe Audition, DaVinci Resolve Fairlight, Premiere Pro, Logic Pro, CapCut, and Epidemic Sound workflows).

Generate **120–180 genuinely distinct, useful templates** organized into **10–14 clean categories** (~10–20 templates per category).

### Suggested Categories (adjust/split cleanly if helpful)
| Filename | Category ID | Display Name | Examples of What Belongs Here |
| :--- | :--- | :--- | :--- |
| `reverb_and_space.json` | `reverb_and_space` | Reverb & Space | End-clip echo tail, 5s/10s cinematic tail, small room, cathedral, hallway |
| `voice_and_dialogue.json` | `voice_and_dialogue` | Voice & Dialogue | Podcast clarity, YouTube voiceover, warm narrator, broadcast radio, whisper boost |
| `filters_and_lofi.json` | `filters_and_lofi` | Filters & Lo-Fi | Phone call, walkie-talkie, underwater, muffled next room, AM radio, megaphone |
| `cinema_and_impacts.json` | `cinema_and_impacts` | Cinema & Impacts | Trailer boom, deep slow-mo hit, sub weight drop, riser prep, epic tail |
| `dynamics_and_punch.json` | `dynamics_and_punch` | Dynamics & Punch | Punchy SFX, tight snare/hit, gentle glue, drum smash, soft clip warmth |
| `cleanup_and_repair.json` | `cleanup_and_repair` | Cleanup & Repair | Remove harsh S, rumble cut, noise gate room, hum/DC clean, tame peaks |
| `fades_and_endings.json` | `fades_and_endings` | Fades & Endings | Smooth music fade out, quick click-free fade, slow swell in, hard stop tail |
| `music_and_transitions.json` | `music_and_transitions` | Music & Transitions | Outro echo drop, background bed ducking, ambient wash, scene transition sweep |
| `creative_and_fx.json` | `creative_and_fx` | Creative & FX | Reverse swell, chipmunk/high, monster/deep, haunting pitch down, wide stereo |
| `loudness_and_mastering.json` | `loudness_and_mastering` | Loudness & Mastering | YouTube -1 dB peak, TikTok/Reels punch, gentle limiter, safe broadcast level |

---

## 2. Output Format (ZIP Package)

Deliver **one ZIP file**: `soundnest_templates_pack.zip`

Structure inside the ZIP:
```text
soundnest_templates_pack/
  manifest.json
  reverb_and_space.json
  voice_and_dialogue.json
  filters_and_lofi.json
  ...
```

### `manifest.json` Schema
```json
{
  "schema_version": 1,
  "pack_name": "SoundNest Everyday Studio Pack",
  "generated_at": "2026-12-25",
  "total_templates": 150,
  "categories": [
    {
      "file": "reverb_and_space.json",
      "category": "reverb_and_space",
      "display_name": "Reverb & Space",
      "description": "Echo tails, rooms, halls, and smooth endings that never cut off abruptly.",
      "count": 15
    }
  ]
}
```

### Category JSON File Schema
Every category file MUST follow this exact shape:
```json
{
  "schema_version": 1,
  "category": "voice_and_dialogue",
  "display_name": "Voice & Dialogue",
  "description": "Clear, warm, natural voice chains for YouTube, podcasts, and films.",
  "templates": [
    {
      "id": "voice-phone-call",
      "name": "Phone Call",
      "description": "Sounds like someone speaking through a classic mobile phone with crisp mids and rolled-off bass and highs.",
      "category": "voice_and_dialogue",
      "tags": ["voice", "phone", "call", "lofi", "dialogue", "filter"],
      "keywords": ["telephone", "cellphone", "mobile", "narrow", "bandpass", "tinny"],
      "use_cases": ["Phone call scenes", "Storytelling voiceovers", "Flashback audio"],
      "difficulty": "beginner",
      "quick_controls": [
        { "module_index": 0, "param": "hp.freq_hz", "label": "Low Cut" },
        { "module_index": 0, "param": "lp.freq_hz", "label": "High Cut" },
        { "module_index": 1, "param": "threshold_db", "label": "Squash" }
      ],
      "steps": [
        {
          "type": "eq",
          "params": {
            "hp": { "on": true, "freq_hz": 400, "slope": 24 },
            "lp": { "on": true, "freq_hz": 3200, "slope": 24 },
            "mid": { "on": true, "freq_hz": 1600, "gain_db": 4.0, "q": 1.2 }
          }
        },
        {
          "type": "compressor",
          "params": {
            "threshold_db": -22.0,
            "ratio": 5.0,
            "attack_ms": 5.0,
            "release_ms": 80.0
          }
        }
      ]
    }
  ]
}
```

### Search-Engine Optimization Rules (CRITICAL)
To make SoundNest's template search feel effortless for regular people:
- `name`: 2–4 plain English words. No cryptic studio jargon.
- `description`: 1 clear sentence describing **what it sounds like** and **when to use it**.
- `tags`: 3–6 lowercase words used as clickable tags & auto-tags when saved to Library.
- `keywords`: 3–6 everyday synonyms someone might type in search (e.g., for Underwater include `"muffled"`, `"next room"`, `"through wall"`, `"club outside"`, `"swimming"`, `"deep"`).
- `use_cases`: 1–3 short practical scenarios (`"Music outro"`, `"Horror scene"`, `"YouTube intro"`).
- `difficulty`: `"beginner"` (everyday 1-click) or `"pro"` (deeper shaping/mastering).
- `quick_controls` (optional, 1–3 items): hints for which sliders regular users care about first (pros still see and edit every single parameter inside the Edit rack).

---

## 3. Existing Built-In Templates (DO NOT duplicate IDs)

These 7 already exist in SoundNest. Keep them in mind so you do **not** duplicate their `id`s (you can build richer variations around them, including **5-second**, **8-second**, and **10-second** reverb tails!):

| Existing ID | Name | Category | Steps Summary |
| :--- | :--- | :--- | :--- |
| `builtin-reverb-tail` | Reverb Tail | `reverb_and_space` | `reverb_tail` (end_tail, 1.2s slice, 3.5s runway, 72% room, 3.2s decay, -10 dB) |
| `builtin-cinema-echo` | Cinema Echo | `reverb_and_space` | `reverb_tail` (end_tail, 1.8s slice, 5.5s runway, 88% room, 5.5s decay, -7.5 dB) |
| `builtin-dialogue-ring` | Dialogue Ring | `reverb_and_space` | `reverb_tail` (end_tail, 0.6s slice, 1.8s runway, 45% room, 1.4s decay, -14 dB) |
| `builtin-full-reverb` | Full Reverb | `reverb_and_space` | `reverb_tail` (full_clip, 3.0s runway, 65% room, 2.6s decay, -11 dB) |
| `builtin-smooth-fade` | Smooth Fade | `fades_and_endings` | `fades` (40ms in, 450ms out, cosine) + `normalize` (`peak_dbfs: -1.0`) |
| `builtin-punchy-sfx` | Punchy SFX | `dynamics_and_punch` | `compressor` + `limiter` |
| `builtin-clean-voice` | Clean Voice | `voice_and_dialogue` | `eq` + `compressor` + `de_esser` |

*(Note: Feel free to include these 7 inside the right category files using their exact IDs if you want a completely self-contained unified pack.)*

---

## 4. Exact Verified Modules & Parameter Bounds (STRICT)

**NEVER invent module names or parameter keys.** Every value must stay strictly inside `[min .. max]`. Partial `params` objects are valid (omitted keys take defaults).

### 1. `gain` (Level, v1)
- `gain_db`: number `[-24.0 .. 24.0]`, default `0.0`

### 2. `normalize` (Level, v1)
- `peak_dbfs`: number `[-24.0 .. 0.0]`, default `-1.0` *(NOTE: key is `peak_dbfs`, NOT `target_db`)*

### 3. `clipper` (Dynamics, v2)
- `mix_pct`: number `[0.0 .. 100.0]`, default `100.0`
- `reduction_db`: number `[0.0 .. 12.0]`, default `3.0`
- `knee`: number `[0.0 .. 1.0]`, default `0.5`
- `oversample`: boolean, default `true`

### 4. `compressor` (Dynamics, v1)
- `mix_pct`: number `[0.0 .. 100.0]`, default `100.0`
- `threshold_db`: number `[-60.0 .. 0.0]`, default `-18.0`
- `ratio`: number `[1.0 .. 20.0]`, default `4.0`
- `attack_ms`: number `[0.1 .. 300.0]`, default `10.0`
- `release_ms`: number `[5.0 .. 3000.0]`, default `100.0`
- `knee_db`: number `[0.0 .. 18.0]`, default `6.0`
- `makeup_db`: number `[0.0 .. 36.0]`, default `0.0`
- `auto_makeup`: boolean, default `true`
- `detection`: enum `["rms", "peak"]`, default `"rms"`

### 5. `gate` (Dynamics, v1)
- `mix_pct`: number `[0.0 .. 100.0]`, default `100.0`
- `threshold_db`: number `[-80.0 .. 0.0]`, default `-40.0`
- `ratio`: number `[1.0 .. 20.0]`, default `10.0`
- `range_db`: number `[0.0 .. 80.0]`, default `40.0`
- `attack_ms`: number `[0.1 .. 300.0]`, default `1.0`
- `release_ms`: number `[5.0 .. 3000.0]`, default `100.0`
- `knee_db`: number `[0.0 .. 18.0]`, default `6.0`

### 6. `limiter` (Dynamics, v1)
- `mix_pct`: number `[0.0 .. 100.0]`, default `100.0`
- `drive_db`: number `[0.0 .. 24.0]`, default `0.0`
- `ceiling_db`: number `[-24.0 .. 0.0]`, default `-1.0`
- `attack_ms`: number `[0.1 .. 80.0]`, default `5.0`
- `release_ms`: number `[1.0 .. 8000.0]`, default `50.0`

### 7. `de_esser` (Cleanup, v1)
- `mix_pct`: number `[0.0 .. 100.0]`, default `100.0`
- `intensity_pct`: number `[0.0 .. 100.0]`, default `50.0`
- `max_reduction_db`: number `[0.0 .. 48.0]`, default `12.0`
- `frequency_hz`: number `[500.0 .. 8000.0]`, default `3000.0`

### 8. `fades` (Shape, v1)
- `fade_in_ms`: number `[0.0 .. 60000.0]`, default `0.0`
- `fade_out_ms`: number `[0.0 .. 60000.0]`, default `0.0`
- `curve`: enum `["cosine", "equal-power", "linear"]`, default `"cosine"`

### 9. `reverse` (Shape, v1)
- No parameters — use `"params": {}`

### 10. `utility` (Shape, v1)
- `dc_remove`: boolean, default `false`
- `invert_left`: boolean, default `false`
- `invert_right`: boolean, default `false`
- `swap`: boolean, default `false`
- `width_pct`: number `[0.0 .. 200.0]`, default `100.0` (`0` = mono, `100` = normal, `200` = extra wide)

### 11. `eq` (Tone, v1)
- `mix_pct`: number `[0.0 .. 100.0]`, default `100.0`
- `hp` (high-pass cut): `{ "on": bool, "freq_hz": [20..20000], "slope": 12|24|36|48 }`
- `low` (low shelf/bell): `{ "on": bool, "freq_hz": [20..20000], "gain_db": [-18..18], "q": [0.3..10], "type": "shelf"|"bell" }`
- `mid` (mid bell): `{ "on": bool, "freq_hz": [20..20000], "gain_db": [-18..18], "q": [0.3..10] }`
- `high` (high shelf/bell): `{ "on": bool, "freq_hz": [20..20000], "gain_db": [-18..18], "q": [0.3..10], "type": "shelf"|"bell" }`
- `lp` (low-pass cut): `{ "on": bool, "freq_hz": [20..20000], "slope": 12|24|36|48 }`

### 12. `pitch` (Creative, v1)
- `semitones`: number `[-24.0 .. 24.0]`, default `0.0`
- `cents`: number `[-100.0 .. 100.0]`, default `0.0`

### 13. `reverb_tail` (Creative, v1)
- `mode`: enum `["end_tail", "full_clip"]`, default `"end_tail"`
- `tail_s`: number `[0.05 .. 10.0]`, default `1.2` *(how much of the end feeds the echo)*
- `extra_s`: number `[0.3 .. 12.0]`, default `3.5` *(silent runway added past clip end — e.g. 5s, 8s, 10s, 12s)*
- `room_size_pct`: number `[10.0 .. 100.0]`, default `72.0`
- `decay_s`: number `[0.2 .. 10.0]`, default `3.2` *(reverb ring-out duration up to 10s)*
- `damping_pct`: number `[0.0 .. 100.0]`, default `45.0` *(higher = warmer/darker echo)*
- `wet_db`: number `[-30.0 .. 6.0]`, default `-10.0`
- `seam_ms`: number `[0.0 .. 1000.0]`, default `150.0` *(smooth crossfade into tail)*

---

## 5. Final Validation Checklist Before Zipping

1. Every JSON file parses with zero syntax errors.
2. Every template `id` is globally unique (lowercase, hyphenated).
3. Every `step.type` matches one of the 13 modules above exactly.
4. Every numeric parameter is strictly inside its `[min .. max]` range.
5. Every enum value matches the exact allowed strings/integers.
6. Every template has `tags`, `keywords`, `use_cases`, and a plain-English `description`.
7. Templates are genuinely distinct and sound great — not tiny 1 dB variations.
8. Include `manifest.json` summarizing all category files and counts.
9. Package everything into `soundnest_templates_pack.zip`.

---

## 6. Optional UI Polish Brief (For Parallel Sub-Agent Ideas)

If you want to also contribute **design & UX polish ideas** (do NOT overwrite or break existing JSON files — put suggestions inside an optional `ui_polish_ideas.md` at the root of the ZIP), here is what SoundNest's Studio waveform area currently has:

- **Top timeline scrollbar (`TimelineScrollbar.tsx`)**: 16px horizontal bar above the waveform with draggable viewport thumb, left/right resize grips to zoom, miniature green `IN` / red `OUT` / white playhead ticks, and double-click to fit.
- **Main waveform canvas (`EditorWaveform.tsx`)**:
  - Razor-thin spike needles matching the Library view (silver-white in dark mode, Apple Blue `#007aff` in light mode, muted grey outside the trimmed region).
  - Rounded Apple-style capsule `IN` (green) and `OUT` (red) pill handles with hairline vertical stems and top bracket lips.
  - Rounded capsule playhead scrubber head (white in dark mode, Apple Blue in light mode).
  - Bottom 22px time ruler showing major/minor ticks (`0.0s`, `2.0s`, `4.0s`, ...).
  - Left-drag anywhere on the waveform/ruler scrubs the playhead smoothly; Alt-drag / middle-drag / trackpad swipe pans; scroll wheel zooms.
- **Stage bar above the waveform**: Editable `IN` / `OUT` rounded pills, `Trim silence`, `Output / Delta / Final output` toggle, Zoom `- / + / Fit`.
- **Transport bar below**: Prev, Play/Pause, Stop, Loop toggle, current time / total duration readout, Peak dB & RMS dB readouts.

### Where Ideas Are Most Welcome
1. **Rich IN / OUT handle polish**: e.g., tiny inline timestamp on hover/drag right next to the `IN` and `OUT` pill, selection duration pill centered along the top edge of the trimmed region, snap-to-zero-crossing visual indicator, subtle glass highlight inside the trimmed range.
2. **Timeline & Ruler upgrades**: e.g., clearer hover time tooltip on the ruler, showing the added **Reverb Tail** runway section with a soft translucent tint & `"Echo Tail +3.5s"` label so users immediately see what the reverb added, better minor/major tick spacing when zoomed in to milliseconds.
3. **Playhead & Scrubbing ergonomics**: e.g., subtle hover ghost playhead with timestamp pill, keyboard nudge feedback toast, quick `I` / `O` hotkey badges on the IN/OUT pills.
4. **Equalizer & Rack polish**: e.g., clean mini spectrum/curve visual polish, clearer beginner vs. pro control hierarchy, compact card spacing with zero vertical scrolling.
5. **Dedicated `Templates` tab design** (beside `Edit | Create`): category sidebar, instant search bar with tags & synonym matching, beginner/pro filter pill, live hover description, 1-click **Apply to Edit**, and **Save Current Chain as Template**.

Keep any UI suggestions practical, clean, Apple-inspired (no neon gradients, no cluttered borders), and strictly separated in `ui_polish_ideas.md` inside the zip.

