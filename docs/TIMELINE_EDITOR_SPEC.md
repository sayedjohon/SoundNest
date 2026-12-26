# SoundNest Audio Timeline Editor Specification (v1)

> **Purpose**: Hand this document to a coding/architecture AI agent so it builds a standalone, drop-in **Middle-Cut & Multi-Clip Audio Timeline** module (`soundnest_timeline_module.zip`) that plugs directly into **SoundNest** with zero conflicts or rewrites.

---

## 1. Goal (Plain English)

Users already have:
- **Chrome-style multi-Studio tabs** along the top bar (`App.tsx`) so multiple clips can be open at once.
- Single-clip **Edit** (trim IN/OUT, 13 DSP modules, 267 searchable Templates, one-click Reverb Tail).
- **Create → Loop / Variations / Split**.

What they want NEXT is a **video-editor-style Audio Timeline** (`Timeline` tool) that feels as easy as Premiere Pro, DaVinci Resolve, or CapCut — **specifically for audio**:
1. **Middle cutting (Ripple Delete)**: Put the playhead (or blade tool) anywhere inside a clip, split it into pieces, delete the middle piece, and automatically snap the right side closed with a tiny smooth click-free crossfade.
2. **Join 2+ clips together**: Drop or pick clips from open Studio tabs or local files onto a clean horizontal audio timeline, trim each clip's start/end independently, drag/reorder them left or right, overlap edges for automatic crossfades, and export or send the stitched audio straight back into **Studio Edit** (to apply Reverb Tail, EQ, templates, or Save to Library).
3. **Magnet / Snap toggle**: Snaps clip edges, cuts, and playhead neatly to:
   - Other clip start/end edges
   - Playhead position
   - Ruler grid ticks (when zoomed in)
   - Zero-crossings (optional audio snap to avoid pops)

---

## 2. Exact Tech Stack & Integration Contract

SoundNest's frontend (`web/`) is:
- **React 18.3 + TypeScript 5.6 + Vite 6.4**
- **Icons**: `lucide-react` (`^0.460.0`)
- **Styling**: Plain CSS using existing design tokens (NO Tailwind, NO external UI kits)
- **Audio**: Web Audio API (`AudioContext`, `Float32Array[]` planar channels per clip, `sampleRate` Hz)

### Existing CSS Design Tokens (Use these so light/dark modes work automatically)
- Backgrounds: `--surface-app`, `--surface-panel`, `--surface-hover`, `--surface-overlay`
- Borders: `--border-subtle`, `--border-strong`, `--border-width`
- Text: `--text-primary`, `--text-secondary`, `--text-tertiary`
- Accents: Apple Blue `#007aff` (active buttons, snap highlight, playhead in light mode), `#30d158` / `#28cd41` (IN / safe), `#ff453a` / `#ff3b30` (OUT / delete / blade cut)
- Radius: `--radius-sm`, `--radius-md`, `--radius-full`
- Font: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "DM Sans", ui-sans-serif, system-ui, sans-serif` (NO `Inter` default, NO neon/purple gradients)

---

## 3. Output Format (ZIP Package)

Deliver a single ZIP file named `soundnest_timeline_module.zip` containing ONLY self-contained files:

```text
soundnest_timeline_module/
  README.md                  # Exact 5-line integration steps + props reference
  TimelineEditor.tsx         # Main React component (< 700 lines)
  timelineModel.ts           # Pure immutable state, undo/redo, split, ripple delete, snap math
  timelineAudio.ts           # Web Audio preview playback + offline render to single Float32Array[]
  timelineRenderer.ts        # Crisp 60fps HTML5 Canvas waveform, clip blocks, crossfades, ruler, snap guides
  TimelineToolbar.tsx        # Tool buttons (Select / Blade / Snap / Ripple / Crossfade / Zoom / Undo / Redo / Add Clip / Send to Studio)
  timeline.css               # Scoped `.sfx-tl-*` styles only (never override global selectors)
```

> **Code rule**: Keep every single file cleanly modular and **under 700 lines**. No extra npm dependencies beyond `react`, `react-dom`, and `lucide-react`.

---

## 4. Required Props Interface (`TimelineEditor.tsx`)

```ts
export interface TimelineSourceClip {
  id: string;
  name: string;
  sampleRate: number;
  channels: Float32Array[]; // planar: channels[0] = L, channels[1] = R
  durationS: number;
}

export interface TimelineEditorProps {
  /** Initial clips available to drop on the lane (e.g. open Studio tabs). */
  availableClips: TimelineSourceClip[];
  /** Optional clip to auto-place on the timeline at t=0 when opening. */
  initialClip?: TimelineSourceClip | null;
  /** Called when the user clicks "Send to Studio" with the stitched final audio. */
  onSendToStudio: (result: { name: string; sampleRate: number; channels: Float32Array[] }) => void;
  /** Called when the user clicks "Add File" to import a local audio file via file input. */
  onRequestAddFile?: () => void;
  /** Called when the user closes/leaves the Timeline view. */
  onClose?: () => void;
}
```

---

## 5. Required Core Features

### A. Non-Destructive Timeline Data Model (`timelineModel.ts`)
- Each **clip instance** on the track has:
  - `id`: unique string
  - `sourceId`: references a loaded `TimelineSourceClip`
  - `name`: display label
  - `trackStartS`: position on the timeline (seconds, `>= 0`)
  - `sourceInS`: trim start inside the source audio (seconds)
  - `sourceOutS`: trim end inside the source audio (seconds)
  - `fadeInS`: optional head fade-in duration (seconds)
  - `fadeOutS`: optional tail fade-out duration (seconds)
  - `gainDb`: per-clip volume trim (`-24` to `+12` dB)
  - `muted`: boolean
  - `color`: subtle clip tint tag
- **Multiple lanes (optional bonus, max 2–3 audio lanes)** OR a rock-solid **single main lane + overlap crossfade lane** (preferred for simplicity — users can stack/overlap two clips cleanly).
- Full **Undo / Redo** stack (minimum 50 steps) with `history.past` / `history.future`.
- **Automatic crossfade** on overlap (equal-power curve) and configurable default micro-fade (`8ms`–`50ms`) on every blade cut / ripple delete so cuts never pop or click.

### B. Editing Operations
1. **Select & Move (`V`)**: Click a clip to select it (Shift+Click for multi-select). Drag horizontally to reposition.
2. **Blade / Split (`B` or `C`)**: Hover shows a vertical cut preview line following the mouse (or snapped to magnet targets). Clicking splits the clip under the cursor into two independent clips. Also support **Split at Playhead** (`S`? Note: keep `S` for Snap/Magnet toggle or `N` for Snap — see exact table below!).
3. **Edge Trim**: Drag the left or right edge of any clip to trim `sourceInS` / `sourceOutS` non-destructively (you can drag it back out later to restore trimmed audio).
4. **Delete & Ripple Delete (`Delete` / `Backspace`)**:
   - **Normal Delete** (when Ripple mode is OFF): Removes the selected clip, leaves a gap.
   - **Ripple Delete** (default ON or `Shift+Delete`): Removes the selected clip AND pulls every clip to its right leftward to close the gap cleanly, with an optional micro-crossfade.
5. **Fade Handles**: Drag tiny rounded dots at the top-left / top-right corners of any clip to adjust fade-in and fade-out visually.
6. **Per-Clip Gain**: Quick gain slider/readout in the selected clip bar (`-24 dB` to `+12 dB`) + Mute toggle.
7. **Join / Add Clip**: Drag-and-drop local audio files onto the timeline OR click **Add Clip** to pick from `availableClips` (open Studio tabs) or browse disk.
8. **Send to Studio**: Offline-renders the stitched timeline at the highest sample rate (resampling mismatched sample rates cleanly with linear or sinc interpolation, mono→stereo upmix as needed), passes planar `Float32Array[]` to `onSendToStudio`.

### C. Magnet / Snap System (Required!)
- Prominent toolbar toggle button: **Magnet / Snap** (icon: `Magnet` from `lucide-react`) showing clearly ON (Apple Blue `#007aff`) vs. OFF.
- Snap targets when enabled (within `~10px` screen-space tolerance):
  1. Playhead position
  2. Other clips' start and end edges
  3. Timeline start (`0.000s`)
  4. Visible ruler tick intervals
- Show a crisp vertical **snap guide line** (subtle glowing blue hairline) whenever a dragged edge or playhead magnet-snaps to a target!
- Holding `Alt` / `Option` while dragging temporarily bypasses snap (standard Premiere/Resolve UX).

### D. Keyboard Shortcuts (Industry-Standard, Conflict-Free)
| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause from playhead |
| `V` | Select / Move tool |
| `B` (or `C`) | Blade / Split tool |
| `Ctrl/Cmd + B` (or `Ctrl/Cmd + K`) | Split clip(s) at playhead |
| `N` (or `M`) | Toggle **Magnet / Snap** ON/OFF |
| `R` | Toggle **Ripple Delete** mode ON/OFF |
| `Delete` / `Backspace` | Delete selected clip (ripples if Ripple mode ON) |
| `Shift + Delete` | Force Ripple Delete regardless of toggle |
| `Q` | Ripple-trim selected clip START to playhead (Premiere/Resolve classic!) |
| `W` | Ripple-trim selected clip END to playhead |
| `Home` / `Enter` | Jump playhead to start (`0.0s`) |
| `←` / `→` | Nudge playhead (hold `Shift` for larger step) |
| `Ctrl/Cmd + Z` | Undo |
| `Ctrl/Cmd + Shift + Z` | Redo |
| `+` / `-` or Scroll Wheel | Zoom timeline in / out around pointer or playhead |
| `F` | Fit entire timeline in view |
| `Alt` (hold while dragging) | Temporarily disable Magnet/Snap |

---

## 6. Visual Polish Rules (Match SoundNest's Apple UI)
- Razor-thin continuous spike waveforms inside each clip (silver-white in dark mode, Apple Blue `#007aff` in light mode — matching `MiniWaveform` and `EditorWaveform`).
- Clean **top timeline scroll & zoom bar** (draggable thumb + left/right zoom grips).
- Clear **rounded playhead scrubber head** with crisp vertical stem running through the ruler and clips.
- Visible translucent **crossfade X-curves** whenever two clips overlap.
- Clean **empty state** with big friendly drop zone ("Drop audio files here or pick an open Studio clip to start stitching").
- Bottom compact **shortcut hint bar** showing the key tools (`Space Play • B Blade • N Snap • Q/W Ripple Trim • Del Cut • Cmd+Z Undo`).

---

## 7. Self-Check Before Zipping
1. Verify TypeScript compiles cleanly with strict mode (`tsc --noEmit` — zero errors, zero `any` leaks).
2. Verify NO imports outside `react`, `react-dom`, `lucide-react`, and local sibling files inside the zip.
3. Verify offline render handles mixed mono + stereo clips AND mixed sample rates (e.g. `44100 Hz` + `48000 Hz`).
4. Verify zero-length clips or negative `trackStartS` are impossible after splitting/trimming/ripple deleting.
5. Verify undo/redo restores clip positions, trims, fades, gains, and deletions cleanly.
6. Package all files into `soundnest_timeline_module.zip`.
