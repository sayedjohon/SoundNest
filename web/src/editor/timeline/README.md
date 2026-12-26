# SoundNest Audio Timeline Editor (`soundnest_timeline_module`)

A standalone, zero-conflict **Middle-Cut & Multi-Clip Audio Timeline** module built for **SoundNest** (React 18 + TypeScript 5.6 + Web Audio API + HTML5 Canvas + `lucide-react`).

## 5-Line Drop-In Integration

1. Copy the `soundnest_timeline_module/` folder into `web/src/components/timeline/` (or `web/src/timeline/`).
2. Import `TimelineEditor` (and optionally `TimelineSourceClip`) in `App.tsx`:

```tsx
import { TimelineEditor, TimelineSourceClip } from "./timeline/TimelineEditor";

<TimelineEditor
  availableClips={openStudioTabsAsSourceClips}
  initialClip={activeStudioClip}
  onSendToStudio={({ name, sampleRate, channels }) => openNewStudioTab(name, sampleRate, channels)}
  onClose={() => setActiveTool("edit")}
/>
```

No extra npm packages are required beyond SoundNest's existing `react`, `react-dom`, and `lucide-react`. All CSS classes are strictly scoped under `.sfx-tl-*` and inherit SoundNest's light/dark CSS tokens automatically.

---

## Props Reference (`TimelineEditorProps`)

| Prop | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `availableClips` | `TimelineSourceClip[]` | Yes | Clips available to add onto the timeline (e.g. open Studio tabs). |
| `initialClip` | `TimelineSourceClip \| null` | No | Optional clip auto-placed at `0.000s` when opening the Timeline view. |
| `onSendToStudio` | `(result: { name: string; sampleRate: number; channels: Float32Array[] }) => void` | Yes | Invoked when clicking **Send to Studio** with the offline-rendered planar audio. |
| `onRequestAddFile` | `() => void` | No | Optional hook if the host app wants to trigger its own file picker; otherwise the module opens a built-in `<input type="file" accept="audio/*" multiple />` and decodes via Web Audio. |
| `onClose` | `() => void` | No | Optional close button handler for leaving the Timeline view. |

### `TimelineSourceClip`

```ts
export interface TimelineSourceClip {
  id: string;
  name: string;
  sampleRate: number;
  channels: Float32Array[]; // planar: channels[0] = L, channels[1] = R
  durationS: number;
}
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause from playhead |
| `V` | Select & Move tool |
| `B` or `C` | Blade / Split tool |
| `Cmd/Ctrl + B` or `Cmd/Ctrl + K` | Split clip(s) at playhead |
| `N` or `M` | Toggle **Magnet / Snap** ON / OFF |
| `R` | Toggle **Ripple Delete** mode ON / OFF |
| `Delete` / `Backspace` | Delete selected clip (ripples when Ripple mode is ON) |
| `Shift + Delete` | Force Ripple Delete regardless of toggle |
| `Q` | Ripple-trim clip START to playhead |
| `W` | Ripple-trim clip END to playhead |
| `Home` / `Enter` | Jump playhead to `0:00.000` |
| `←` / `→` | Nudge playhead (`Shift` for larger 0.5s step) |
| `Cmd/Ctrl + Z` | Undo (100-step history) |
| `Cmd/Ctrl + Shift + Z` | Redo |
| `+` / `-` or Mouse Wheel | Zoom timeline in / out around pointer or playhead |
| `F` | Fit entire timeline in view |
| `Alt` (hold while dragging) | Temporarily bypass Magnet / Snap |

---

## Module Architecture

- **`TimelineEditor.tsx`** — Main React component, pointer drag state machine, top scroll/zoom bar, drag-and-drop file ingestion, and keyboard shortcuts.
- **`TimelineToolbar.tsx`** — Transport, Select/Blade tools, Magnet Snap, Ripple mode, micro-crossfade selector (`8ms`–`50ms`), Undo/Redo, Zoom, Add Clip menu, Send to Studio, and Selected-Clip Inspector (Gain, Mute, Zero-Cross, Ripple Cut).
- **`timelineModel.ts`** — Pure immutable state, 100-step undo/redo, non-destructive trim/split/ripple-delete/Q/W ripple-trim, overlap detection, zero-crossing detection, and magnet snap math.
- **`timelineAudio.ts`** — Sample-accurate Web Audio preview player + offline renderer with Catmull-Rom cubic resampling, mono→stereo upmix, equal-power overlap crossfades, and soft peak limiting.
- **`timelineRenderer.ts`** — 60fps high-DPI HTML5 Canvas waveform, clip headers, fade handles, overlap X-curves, ruler, snap guides, blade preview, and hit-tester.
- **`timeline.css`** — Scoped `.sfx-tl-*` styling using SoundNest's Apple HIG design tokens.
