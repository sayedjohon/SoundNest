# SoundNest Studio — UI & UX Polish Ideas

Practical, Apple-inspired (HIG-grounded) polish proposals for SoundNest Studio. Zero neon gradients, zero heavy borders, strict light/dark parity, and full keyboard/accessibility coverage.

---

## Shared Apple HIG Color & Motion Tokens

| Token Role | Light Mode | Dark Mode | Studio Usage |
| :--- | :--- | :--- | :--- |
| Primary Accent (`systemBlue`) | `#007AFF` | `#0A84FF` | Light waveform needles, playhead scrubber, active focus rings, active tab/filter pills |
| IN Handle (`systemGreen`) | `#34C759` (native `#62BA46`) | `#32D74B` | IN capsule pill, hairline stem, top bracket lip, mini scrollbar tick |
| OUT Handle (`systemRed`) | `#FF3B30` (native `#FF5257`) | `#FF453A` | OUT capsule pill, hairline stem, top bracket lip, mini scrollbar tick |
| Neutral (`systemGray`) | OS `systemGray` | `#98989D` | Muted needles outside trim, minor ticks, hairline dividers |
| Reverb Tail Runway (`systemIndigo`) | `rgba(88, 86, 214, 0.08)` | `rgba(94, 92, 230, 0.14)` | Translucent runway tint + `1px` dashed boundary for `reverb_tail.extra_s` |
| Snap / Pro Accent (`systemOrange`) | OS `systemOrange` | `#FF9F0A` | Subtle zero-crossing snap tick, muted `Pro` outline badge |
| Selection Glass Wash | `rgba(0, 122, 255, 0.05)` | `rgba(255, 255, 255, 0.04)` | Subtle fill inside trimmed `[IN .. OUT]` range |

### Cross-Cutting Accessibility & Motion Rules
- **Never rely on color alone**: Pair every handle color with explicit labels (`IN`, `OUT`, `"Echo Tail +3.5s"`) and bracket direction.
- **Hit targets**: Keep visual capsules slim (`18px` tall), but expand invisible pointer hitboxes to at least `24×24px` (WCAG 2.2 SC 2.5.8).
- **Keyboard parity**: Every pointer drag (`IN`, `OUT`, playhead, EQ node) has a keyboard nudge equivalent and direct numeric entry.
- **Reduced motion**: Under `prefers-reduced-motion: reduce`, replace spring/scale transitions with `0ms` state swaps or `<=100ms` opacity fades.

---

## 1. Rich IN / OUT Handle Polish (`EditorWaveform.tsx` + `TimelineScrollbar.tsx`)

- **Geometry & Glass Highlight**:
  - Capsule pill: `18px` height, `min-width: 28px`, `border-radius: 9999px`, `1px` subtle inner top highlight (`rgba(255,255,255,0.28)` light / `0.18` dark); `1.5px` hairline stem snapped to device pixel grid (`Math.round(x * dpr) / dpr`) so stems stay razor-sharp on Retina displays.
  - Inside trimmed region: subtle glass wash (`rgba(255,255,255,0.04)` dark / `rgba(0,122,255,0.05)` light); outside trimmed region: keep muted needles (`opacity: 0.35–0.45`).
- **Inline Timestamp on Hover / Drag**:
  - Floating micro-pill (`height: 18px`, `11px/500`, `font-variant-numeric: tabular-nums`, `backdrop-filter: blur(8px)`) positioned `4px` beside the `IN` or `OUT` capsule.
  - Auto-flips inward when within `56px` of the left/right canvas edge so it never clips.
  - Shows millisecond precision (`00:01.240`) when zoomed under a 2s window, and appends drag delta during active drag (`1.24s (+0.18s)`).
- **Centered Selection Duration Pill**:
  - Anchored along the top edge (`top: 4px`, `height: 18px`, `padding: 0 8px`, `border-radius: 9999px`) centered between `IN` and `OUT`.
  - Displays `Δ 2.84s` (or `420 ms` under `1.0s`). Auto-hides cleanly when pixel span between `IN` and `OUT` is `< 72px`.
  - Clicking the pill focuses quick numeric duration editing.
- **Snap-to-Zero-Crossing Indicator**:
  - Magnet toggle in Stage bar (default ON for trim handles; temporarily bypassed while holding `Alt`/`Option`).
  - When a dragged handle snaps to a nearby rising zero crossing, render a `5px` hollow circle ring on the waveform centerline intersecting the stem plus a subtle `1px` tick flash.
  - Guard against silent/DC-offset regions: if no crossing exists within the search window, leave the handle un-snapped rather than jumping.
- **Scrollbar Sync & Edge-Case Guards**:
  - While dragging `IN` or `OUT`, thicken the corresponding miniature green/red tick in `TimelineScrollbar.tsx` from `1px` to `2px`.
  - Clamp `IN < OUT` with a minimum `10ms` span so handles never invert or overlap destructively.

---

## 2. Timeline & Ruler Upgrades (`EditorWaveform.tsx` + Reverb Tail Runway)

- **Adaptive Tick Spacing (`1 / 2 / 5 × 10^n`)**:
  - Maintain `64px–96px` minimum spacing between major tick labels with `4` or `5` minor sub-ticks (`4px` tall) per major interval (`8px` tall + `10px/500 tabular-nums` label):
    - `> 60s` visible: `10s` or `30s` major (`0:10`, `1:00`)
    - `20s–60s`: `5s` major (`0.0s`, `5.0s`)
    - `6s–20s`: `2s` major (`0.0s`, `2.0s`)
    - `2s–6s`: `0.5s` or `1s` major (`1.5s`, `2.0s`)
    - `0.5s–2s`: `200ms` or `250ms` major (`400ms`, `600ms`)
    - `< 0.5s`: `50ms` / `10ms` major (`120ms`, `170ms`)
- **Translucent Reverb Tail Runway Overlay**:
  - Whenever the active chain includes a `reverb_tail` step (`extra_s` in `[0.3 .. 12.0]`), paint `[clipEnd .. clipEnd + extra_s]` with a soft translucent indigo tint and a `1px` dashed vertical divider at `clipEnd`.
  - Top-left pill inside the runway (`top: 6px`): `"Echo Tail +3.5s"` (dynamically bound to `extra_s`, e.g., `+5.0s`, `+10.0s`). Auto-collapses to `"+3.5s"` when runway width `< 48px`.
  - Mirror the tail runway as a tinted end-segment in `TimelineScrollbar.tsx` and include `clipEnd + extra_s` in the `Fit` zoom calculation when `Final output` is active.
- **Ruler Hover Time Tooltip**:
  - Hovering the `22px` bottom ruler displays a crisp pill directly above the cursor (`00:04.320`, or `00:04.320 · Tail +1.1s` inside the reverb runway), clamped within canvas edges.

---

## 3. Playhead & Scrubbing Ergonomics

- **Ghost Hover Playhead**:
  - On pointer hover (not dragging), show a `1px` dashed vertical hairline tracking `x` with a subtle timestamp pill at the ruler edge. Hide automatically when hovering within `4px` of the real playhead or inside `IN`/`OUT` hitboxes.
  - Throttle updates via `requestAnimationFrame` for silky 120Hz trackpad performance.
- **Shift-Scrub Fine Precision (`0.1×`)**:
  - Holding `Shift` while scrubbing the playhead or dragging `IN`/`OUT` switches horizontal sensitivity to `0.1×` and shows a tiny `"Fine 0.1×"` tag beside the timestamp pill.
  - Reset `{ anchorX, anchorTime }` on `Shift` keydown/keyup so the playhead never jumps mid-drag.
- **Keyboard Nudge HUD & Shortcuts**:
  - `←` / `→`: nudge playhead `10ms` (`50ms` when zoomed out); `Option+←/→`: fine `1ms` nudge; `Shift+←/→`: `100ms`/`1s` jump.
  - `I` / `O`: set `IN` / `OUT` at playhead; `Shift+I` / `Shift+O`: jump to `IN` / `OUT`; `Option+I` / `Option+O`: reset trim bounds; `Z`: snap to nearest zero crossing.
  - Render a single non-stacking translucent HUD pill (`top: 28px`, `height: 22px`, `backdrop-filter: blur(12px)`, `pointer-events: none`) showing e.g. `Playhead → +10 ms (00:02.410)` that updates in place and fades after `900ms`.
- **`I` / `O` Keycap Hints**:
  - Append a subtle `14×14px` `<kbd>` badge (`I`, `O`) on the trailing edge of the Stage bar `IN` and `OUT` pills (hidden on touch/narrow viewports).
  - Always suppress single-key shortcuts while focus is inside any text input or search bar.

---

## 4. Equalizer & Rack Polish

- **Mini Interactive Frequency Curve (`eq` module)**:
  - Compact `96px–112px` height logarithmic `20 Hz – 20 kHz` canvas (`-18 dB .. +18 dB`) plotting the combined response of `hp`, `low`, `mid`, `high`, and `lp`.
  - Five draggable nodes (`10px` dot, `24px` hit target): drag X = `freq_hz`, drag Y = `gain_db`, scroll wheel on node = `q` or `slope` (`12|24|36|48`), double-click = reset `gain_db` to `0.0`.
  - Strictly clamp dragged values to schema bounds (`[20..20000]` Hz, `[-18..18]` dB).
- **Simple vs. Pro Progressive Disclosure**:
  - Segmented `[ Simple | Pro ]` toggle in the Rack header (persisted in `localStorage`).
  - **Simple mode** renders only the `1–3` plain-English sliders declared in a template's `quick_controls` (e.g., `Low Cut`, `High Cut`, `Squash`, `Tail Length`, `Echo Level`), so everyday users can customize any preset in seconds without getting overwhelmed.
  - **Pro mode** reveals all verified module parameters with zero rounding drift when toggling back and forth.
- **Compact Cards & Click-Free A/B**:
  - Card padding `10px 12px`, `10px` radius, `6px–8px` gap, `28px` collapsible header (drag grip · module name · power bypass dot · chevron) so typical 3-step chains fit without vertical scroll.
  - Rack-level `[ A | B ]` toggle + `A → B` copy + global `Bypass` (`B` hotkey) with independent A/B undo history.

---

## 5. Dedicated `Templates` Tab Design (beside `Edit | Create`)

- **Navigation**: Native segmented strip `[ Edit | Create | Templates ]` (`⌘1`, `⌘2`, `⌘3`).
- **Two-Column Layout**:
  - **Left Category Sidebar** (`196px` fixed, collapsible `< 900px`): `All Templates`, `My Saved`, hairline divider, then the 10 categories from `manifest.json` with right-aligned `tabular-nums` counts.
  - **Top Control Bar** (`36px`):
    - Instant Search (`⌘F` / `/`) matching across `name`, `description`, `tags`, `keywords` (everyday synonyms like `"muffled"`, `"5s"`, `"tiktok"`), and `use_cases`.
    - Difficulty Filter Pill: `[ All | Beginner | Pro ]`.
    - Trailing button: `+ Save Current Chain`.
- **Scannable Template Cards (`repeat(auto-fill, minmax(240px, 1fr))`, `gap: 10px`)**:
  - Resting state: `name` (`13px/600`), muted `Beginner`/`Pro` outline pill, 1-line `description`, and compact execution-order module chips (e.g., `EQ → Comp → De-Ess` or `Reverb Tail +5.0s`, max 3 + `+N`).
  - Hover / Focus state: reveals full `description`, `use_cases`, clickable `tags`, **`Apply to Edit`** (1-click, pushes previous chain onto Undo stack with `"Applied 'Phone Call' · Undo"` toast—never blocking modals), and **`Preview / A-B`** (non-destructive audition that cleanly releases audio buffers on tab switch).
- **Save Current Chain as Template**:
  - Clean `380px` macOS sheet: `Name`, `Category`, `Description`, `Difficulty`, auto-suggested `Tags`, and read-only validated chain preview. Saves to `My Saved` using the exact same unified v1 schema with `user-<slug>-<shortid>` IDs so user presets never collide with built-in or pack IDs.
