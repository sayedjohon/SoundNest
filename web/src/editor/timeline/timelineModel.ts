/**
 * Pure immutable data model, editing operations, undo/redo history,
 * overlap detection, and magnet/snap math for SoundNest Audio Timeline.
 */

export interface TimelineSourceClip {
  id: string;
  name: string;
  sampleRate: number;
  channels: Float32Array[]; // planar: channels[0] = L, channels[1] = R
  durationS: number;
}

export interface TimelineClip {
  id: string;
  sourceId: string;
  name: string;
  trackStartS: number;
  sourceInS: number;
  sourceOutS: number;
  fadeInS: number;
  fadeOutS: number;
  gainDb: number;
  muted: boolean;
  color: string;
}

export type TimelineTool = "select" | "blade";
export type SnapTargetKind = "playhead" | "clip-start" | "clip-end" | "origin" | "grid" | "zero-crossing";

export interface SnapResult {
  timeS: number;
  snapped: boolean;
  targetKind: SnapTargetKind | null;
  guideTimeS: number | null;
}

export interface OverlapRegion {
  leftClipId: string;
  rightClipId: string;
  startS: number;
  endS: number;
  durationS: number;
}

export interface TimelineSnapshot {
  clips: TimelineClip[];
  selectedIds: string[];
}

export interface TimelineState {
  clips: TimelineClip[];
  selectedIds: string[];
  playheadS: number;
  tool: TimelineTool;
  snapEnabled: boolean;
  zeroCrossingSnap: boolean;
  rippleEnabled: boolean;
  defaultCrossfadeMs: number;
  history: { past: TimelineSnapshot[]; future: TimelineSnapshot[] };
}

export const MIN_CLIP_DURATION_S = 0.02;
export const MAX_HISTORY_STEPS = 100;
export const MIN_GAIN_DB = -24;
export const MAX_GAIN_DB = 12;
export const CLIP_TINTS: readonly string[] = ["#007aff", "#30d158", "#5e5ce6", "#ff9f0a", "#32ade6", "#ff375f"];

let clipIdCounter = 1;
export const generateClipId = (): string => `tl-clip-${Date.now().toString(36)}-${++clipIdCounter}`;
export const clamp = (v: number, min: number, max: number): number => (Number.isNaN(v) ? min : Math.max(min, Math.min(max, v)));
export const clipDuration = (clip: TimelineClip): number => Math.max(MIN_CLIP_DURATION_S, clip.sourceOutS - clip.sourceInS);
export const clipEnd = (clip: TimelineClip): number => clip.trackStartS + clipDuration(clip);

export function timelineDuration(clips: readonly TimelineClip[]): number {
  let maxEnd = 0;
  for (let i = 0; i < clips.length; i += 1) maxEnd = Math.max(maxEnd, clipEnd(clips[i]));
  return maxEnd;
}

export function sortClips(clips: readonly TimelineClip[]): TimelineClip[] {
  return [...clips].sort((a, b) => (a.trackStartS !== b.trackStartS ? a.trackStartS - b.trackStartS : a.id.localeCompare(b.id)));
}

function clampFadesForClip(clip: TimelineClip): TimelineClip {
  const dur = clipDuration(clip);
  const fadeInS = clamp(clip.fadeInS, 0, dur * 0.5);
  const fadeOutS = clamp(clip.fadeOutS, 0, Math.min(dur * 0.5, dur - fadeInS));
  return { ...clip, trackStartS: Math.max(0, clip.trackStartS), fadeInS, fadeOutS, gainDb: clamp(clip.gainDb, MIN_GAIN_DB, MAX_GAIN_DB) };
}

export function createClipFromSource(source: TimelineSourceClip, trackStartS: number, colorIndex = 0): TimelineClip {
  return {
    id: generateClipId(),
    sourceId: source.id,
    name: source.name,
    trackStartS: Math.max(0, trackStartS),
    sourceInS: 0,
    sourceOutS: Math.max(MIN_CLIP_DURATION_S, source.durationS),
    fadeInS: 0,
    fadeOutS: 0,
    gainDb: 0,
    muted: false,
    color: CLIP_TINTS[Math.abs(colorIndex) % CLIP_TINTS.length],
  };
}

export function createInitialState(initialClip?: TimelineSourceClip | null): TimelineState {
  const clips: TimelineClip[] = [];
  const selectedIds: string[] = [];
  if (initialClip && initialClip.durationS >= MIN_CLIP_DURATION_S) {
    const placed = createClipFromSource(initialClip, 0, 0);
    clips.push(placed);
    selectedIds.push(placed.id);
  }
  return {
    clips,
    selectedIds,
    playheadS: 0,
    tool: "select",
    snapEnabled: true,
    zeroCrossingSnap: false,
    rippleEnabled: true,
    defaultCrossfadeMs: 15,
    history: { past: [], future: [] },
  };
}

export const canUndo = (state: TimelineState): boolean => state.history.past.length > 0;
export const canRedo = (state: TimelineState): boolean => state.history.future.length > 0;
const cloneClips = (clips: readonly TimelineClip[]): TimelineClip[] => clips.map((c) => ({ ...c }));

export function commitChange(
  state: TimelineState,
  nextClips: TimelineClip[],
  nextSelectedIds?: string[],
  nextPlayheadS?: number
): TimelineState {
  const past = [...state.history.past, { clips: cloneClips(state.clips), selectedIds: [...state.selectedIds] }];
  if (past.length > MAX_HISTORY_STEPS) past.splice(0, past.length - MAX_HISTORY_STEPS);
  const normalized = sortClips(nextClips.map(clampFadesForClip));
  const validIds = new Set(normalized.map((c) => c.id));
  return {
    ...state,
    clips: normalized,
    selectedIds: (nextSelectedIds ?? state.selectedIds).filter((id) => validIds.has(id)),
    playheadS: nextPlayheadS !== undefined ? Math.max(0, nextPlayheadS) : state.playheadS,
    history: { past, future: [] },
  };
}

export function undoState(state: TimelineState): TimelineState {
  if (state.history.past.length === 0) return state;
  const prev = state.history.past[state.history.past.length - 1];
  const cur: TimelineSnapshot = { clips: cloneClips(state.clips), selectedIds: [...state.selectedIds] };
  return {
    ...state,
    clips: cloneClips(prev.clips),
    selectedIds: [...prev.selectedIds],
    history: { past: state.history.past.slice(0, -1), future: [cur, ...state.history.future].slice(0, MAX_HISTORY_STEPS) },
  };
}

export function redoState(state: TimelineState): TimelineState {
  if (state.history.future.length === 0) return state;
  const next = state.history.future[0];
  const cur: TimelineSnapshot = { clips: cloneClips(state.clips), selectedIds: [...state.selectedIds] };
  return {
    ...state,
    clips: cloneClips(next.clips),
    selectedIds: [...next.selectedIds],
    history: { past: [...state.history.past, cur].slice(-MAX_HISTORY_STEPS), future: state.history.future.slice(1) },
  };
}

export function addClipToTimeline(state: TimelineState, source: TimelineSourceClip, trackStartS?: number): TimelineState {
  const start = trackStartS !== undefined ? Math.max(0, trackStartS) : timelineDuration(state.clips);
  const newClip = createClipFromSource(source, start, state.clips.length);
  return commitChange(state, [...state.clips, newClip], [newClip.id]);
}

export function selectClip(state: TimelineState, clipId: string, additive = false): TimelineState {
  if (!additive) return { ...state, selectedIds: [clipId] };
  const exists = state.selectedIds.includes(clipId);
  return { ...state, selectedIds: exists ? state.selectedIds.filter((id) => id !== clipId) : [...state.selectedIds, clipId] };
}

export function clearSelection(state: TimelineState): TimelineState {
  return state.selectedIds.length === 0 ? state : { ...state, selectedIds: [] };
}

export function moveClipsPreview(clips: readonly TimelineClip[], clipIds: readonly string[], deltaS: number): TimelineClip[] {
  const idSet = new Set(clipIds);
  let minStart = Infinity;
  for (let i = 0; i < clips.length; i += 1) {
    if (idSet.has(clips[i].id) && clips[i].trackStartS < minStart) minStart = clips[i].trackStartS;
  }
  if (!Number.isFinite(minStart)) return cloneClips(clips);
  const safeDelta = Math.max(-minStart, deltaS);
  return sortClips(clips.map((c) => (idSet.has(c.id) ? { ...c, trackStartS: Math.max(0, c.trackStartS + safeDelta) } : { ...c })));
}

export function moveClips(state: TimelineState, clipIds: readonly string[], deltaS: number): TimelineState {
  if (clipIds.length === 0 || Math.abs(deltaS) < 1e-6) return state;
  return commitChange(state, moveClipsPreview(state.clips, clipIds, deltaS));
}

export function trimClipStartPreview(clips: readonly TimelineClip[], clipId: string, newTrackStartS: number): TimelineClip[] {
  return clips.map((c) => {
    if (c.id !== clipId) return { ...c };
    const clampedStart = clamp(newTrackStartS, Math.max(0, c.trackStartS - c.sourceInS), clipEnd(c) - MIN_CLIP_DURATION_S);
    const nextSourceIn = clamp(c.sourceInS + (clampedStart - c.trackStartS), 0, c.sourceOutS - MIN_CLIP_DURATION_S);
    return clampFadesForClip({ ...c, trackStartS: clampedStart, sourceInS: nextSourceIn });
  });
}

export function trimClipEndPreview(clips: readonly TimelineClip[], clipId: string, newTrackEndS: number, sourceDurationS: number): TimelineClip[] {
  return clips.map((c) => {
    if (c.id !== clipId) return { ...c };
    const minEnd = c.trackStartS + MIN_CLIP_DURATION_S;
    const maxEnd = Math.max(minEnd, c.trackStartS + (sourceDurationS - c.sourceInS));
    const clampedEnd = clamp(newTrackEndS, minEnd, maxEnd);
    const nextSourceOut = clamp(c.sourceInS + (clampedEnd - c.trackStartS), c.sourceInS + MIN_CLIP_DURATION_S, sourceDurationS);
    return clampFadesForClip({ ...c, sourceOutS: nextSourceOut });
  });
}

export function findZeroCrossingS(source: TimelineSourceClip, timeInSourceS: number, searchWindowS = 0.005): number {
  const ch = source.channels[0];
  if (!ch || ch.length < 2) return timeInSourceS;
  const sr = source.sampleRate;
  const centerIdx = clamp(Math.round(timeInSourceS * sr), 1, ch.length - 1);
  const radius = Math.max(1, Math.round(searchWindowS * sr));
  let bestIdx = centerIdx;
  let bestDist = Infinity;
  for (let i = Math.max(1, centerIdx - radius); i <= Math.min(ch.length - 1, centerIdx + radius); i += 1) {
    if ((ch[i - 1] <= 0 && ch[i] >= 0) || (ch[i - 1] >= 0 && ch[i] <= 0)) {
      const dist = Math.abs(i - centerIdx);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
  }
  return bestIdx / sr;
}

export function splitClipAt(
  state: TimelineState,
  clipId: string,
  splitTimeS: number,
  sourcesMap?: ReadonlyMap<string, TimelineSourceClip>
): TimelineState {
  const target = state.clips.find((c) => c.id === clipId);
  if (!target) return state;

  let effectiveSplitS = splitTimeS;
  if (state.zeroCrossingSnap && sourcesMap) {
    const src = sourcesMap.get(target.sourceId);
    if (src) {
      const snappedSrc = findZeroCrossingS(src, target.sourceInS + (splitTimeS - target.trackStartS));
      effectiveSplitS = target.trackStartS + (snappedSrc - target.sourceInS);
    }
  }

  const endS = clipEnd(target);
  if (effectiveSplitS <= target.trackStartS + MIN_CLIP_DURATION_S || effectiveSplitS >= endS - MIN_CLIP_DURATION_S) {
    return state;
  }

  const offsetInClip = effectiveSplitS - target.trackStartS;
  const splitSourceS = target.sourceInS + offsetInClip;
  const microFadeS = clamp(state.defaultCrossfadeMs / 1000, 0.004, 0.05);

  const leftClip = clampFadesForClip({
    ...target,
    sourceOutS: splitSourceS,
    fadeOutS: Math.max(target.fadeOutS, Math.min(microFadeS, offsetInClip * 0.25)),
  });
  const rightClip = clampFadesForClip({
    ...target,
    id: generateClipId(),
    trackStartS: effectiveSplitS,
    sourceInS: splitSourceS,
    fadeInS: Math.max(0, Math.min(microFadeS, (endS - effectiveSplitS) * 0.25)),
  });

  const nextClips = state.clips.flatMap((c) => (c.id === clipId ? [leftClip, rightClip] : [{ ...c }]));
  return commitChange(state, nextClips, [rightClip.id]);
}

export function splitAtPlayhead(state: TimelineState, sourcesMap?: ReadonlyMap<string, TimelineSourceClip>): TimelineState {
  const ph = state.playheadS;
  const under = state.clips.filter((c) => ph > c.trackStartS + MIN_CLIP_DURATION_S && ph < clipEnd(c) - MIN_CLIP_DURATION_S);
  if (under.length === 0) return state;
  const selectedUnder = under.filter((c) => state.selectedIds.includes(c.id));
  const targets = selectedUnder.length > 0 ? selectedUnder : [under[0]];
  let working = state;
  for (let i = 0; i < targets.length; i += 1) working = splitClipAt(working, targets[i].id, ph, sourcesMap);
  return working;
}

export function deleteClips(state: TimelineState, clipIds: readonly string[], forceRipple?: boolean): TimelineState {
  if (clipIds.length === 0) return state;
  const removeSet = new Set(clipIds);
  const toRemove = state.clips.filter((c) => removeSet.has(c.id));
  if (toRemove.length === 0) return state;

  const remaining = state.clips.filter((c) => !removeSet.has(c.id)).map((c) => ({ ...c }));
  if (!(forceRipple ?? state.rippleEnabled)) return commitChange(state, remaining, []);

  const sortedRemoved = sortClips(toRemove);
  const microFadeS = clamp(state.defaultCrossfadeMs / 1000, 0.008, 0.05);
  const spans: Array<{ startS: number; endS: number }> = [];
  for (let i = 0; i < sortedRemoved.length; i += 1) {
    const s = sortedRemoved[i].trackStartS;
    const e = clipEnd(sortedRemoved[i]);
    if (spans.length === 0 || s > spans[spans.length - 1].endS) spans.push({ startS: s, endS: e });
    else if (e > spans[spans.length - 1].endS) spans[spans.length - 1].endS = e;
  }

  const shifted = remaining.map((clip) => {
    let shift = 0;
    let touchesSeam = false;
    for (let i = 0; i < spans.length; i += 1) {
      if (clip.trackStartS >= spans[i].endS - 1e-4) {
        shift += spans[i].endS - spans[i].startS;
        if (Math.abs(clip.trackStartS - spans[i].endS) < 0.05) touchesSeam = true;
      }
    }
    return clampFadesForClip({
      ...clip,
      trackStartS: Math.max(0, clip.trackStartS - shift),
      fadeInS: touchesSeam ? Math.max(clip.fadeInS, microFadeS) : clip.fadeInS,
    });
  });

  const smoothed = shifted.map((clip) => {
    for (let i = 0; i < spans.length; i += 1) {
      if (Math.abs(clipEnd(clip) - spans[i].startS) < 0.05) {
        return clampFadesForClip({ ...clip, fadeOutS: Math.max(clip.fadeOutS, microFadeS) });
      }
    }
    return clip;
  });

  return commitChange(state, smoothed, [], Math.max(0, spans[0].startS));
}

export function rippleTrimStartToPlayhead(state: TimelineState): TimelineState {
  const ph = state.playheadS;
  const target =
    state.clips.find((c) => state.selectedIds.includes(c.id) && ph > c.trackStartS + 1e-4 && ph < clipEnd(c) - MIN_CLIP_DURATION_S) ??
    state.clips.find((c) => ph > c.trackStartS + 1e-4 && ph < clipEnd(c) - MIN_CLIP_DURATION_S);
  if (!target) return state;

  const cutAmount = ph - target.trackStartS;
  const microFadeS = clamp(state.defaultCrossfadeMs / 1000, 0.008, 0.05);
  const nextClips = state.clips.map((c) => {
    if (c.id === target.id) return clampFadesForClip({ ...c, sourceInS: c.sourceInS + cutAmount, fadeInS: Math.max(c.fadeInS, microFadeS) });
    if (c.trackStartS > target.trackStartS) return { ...c, trackStartS: Math.max(0, c.trackStartS - cutAmount) };
    return { ...c };
  });
  return commitChange(state, nextClips, [target.id], target.trackStartS);
}

export function rippleTrimEndToPlayhead(state: TimelineState): TimelineState {
  const ph = state.playheadS;
  const target =
    state.clips.find((c) => state.selectedIds.includes(c.id) && ph > c.trackStartS + MIN_CLIP_DURATION_S && ph < clipEnd(c) - 1e-4) ??
    state.clips.find((c) => ph > c.trackStartS + MIN_CLIP_DURATION_S && ph < clipEnd(c) - 1e-4);
  if (!target) return state;

  const oldEnd = clipEnd(target);
  const cutAmount = oldEnd - ph;
  const microFadeS = clamp(state.defaultCrossfadeMs / 1000, 0.008, 0.05);
  const nextClips = state.clips.map((c) => {
    if (c.id === target.id) return clampFadesForClip({ ...c, sourceOutS: c.sourceInS + (ph - c.trackStartS), fadeOutS: Math.max(c.fadeOutS, microFadeS) });
    if (c.trackStartS >= oldEnd - 1e-4) return clampFadesForClip({ ...c, trackStartS: Math.max(0, c.trackStartS - cutAmount), fadeInS: Math.max(c.fadeInS, microFadeS) });
    return { ...c };
  });
  return commitChange(state, nextClips, [target.id], ph);
}

export function setClipFadePreview(clips: readonly TimelineClip[], clipId: string, edge: "in" | "out", fadeS: number): TimelineClip[] {
  return clips.map((c) => {
    if (c.id !== clipId) return { ...c };
    const dur = clipDuration(c);
    if (edge === "in") return { ...c, fadeInS: clamp(fadeS, 0, Math.min(dur * 0.5, dur - c.fadeOutS)) };
    return { ...c, fadeOutS: clamp(fadeS, 0, Math.min(dur * 0.5, dur - c.fadeInS)) };
  });
}

export function setClipGain(state: TimelineState, clipId: string, gainDb: number): TimelineState {
  const clamped = clamp(gainDb, MIN_GAIN_DB, MAX_GAIN_DB);
  return commitChange(state, state.clips.map((c) => (c.id === clipId ? { ...c, gainDb: clamped } : { ...c })));
}

export function toggleClipMute(state: TimelineState, clipId: string): TimelineState {
  return commitChange(state, state.clips.map((c) => (c.id === clipId ? { ...c, muted: !c.muted } : { ...c })));
}

export function computeOverlaps(clips: readonly TimelineClip[]): OverlapRegion[] {
  const active = sortClips(clips.filter((c) => !c.muted));
  const overlaps: OverlapRegion[] = [];
  for (let i = 0; i < active.length; i += 1) {
    const a = active[i];
    const aEnd = clipEnd(a);
    for (let j = i + 1; j < active.length; j += 1) {
      const b = active[j];
      if (b.trackStartS >= aEnd - 1e-4) break;
      const startS = Math.max(a.trackStartS, b.trackStartS);
      const endS = Math.min(aEnd, clipEnd(b));
      if (endS - startS > 0.002) overlaps.push({ leftClipId: a.id, rightClipId: b.id, startS, endS, durationS: endS - startS });
    }
  }
  return overlaps;
}

const RULER_STEPS: readonly number[] = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];

export function computeRulerStep(pixelsPerSecond: number): { majorStepS: number; minorDivisions: number } {
  for (let i = 0; i < RULER_STEPS.length; i += 1) {
    const step = RULER_STEPS[i];
    if (step * pixelsPerSecond >= 76) return { majorStepS: step, minorDivisions: step >= 1 && step % 1 === 0 ? 4 : 5 };
  }
  return { majorStepS: 120, minorDivisions: 4 };
}

export interface SnapOptions {
  snapEnabled: boolean;
  bypassAlt: boolean;
  pixelsPerSecond: number;
  tolerancePx?: number;
  playheadS: number;
  clips: readonly TimelineClip[];
  excludeClipIds?: readonly string[];
  includePlayhead?: boolean;
}

export function snapTime(rawTimeS: number, opts: SnapOptions): SnapResult {
  const clamped = Math.max(0, rawTimeS);
  if (!opts.snapEnabled || opts.bypassAlt) return { timeS: clamped, snapped: false, targetKind: null, guideTimeS: null };

  const toleranceS = (opts.tolerancePx ?? 10) / Math.max(1, opts.pixelsPerSecond);
  const exclude = new Set(opts.excludeClipIds ?? []);
  let bestTime = clamped;
  let bestDist = toleranceS;
  let bestKind: SnapTargetKind | null = null;

  const tryTarget = (t: number, kind: SnapTargetKind, bias = 0): void => {
    const d = Math.abs(clamped - t);
    if (d <= toleranceS && d + bias < bestDist) {
      bestDist = d + bias;
      bestTime = Math.max(0, t);
      bestKind = kind;
    }
  };

  tryTarget(0, "origin", -1e-6);
  if (opts.includePlayhead !== false) tryTarget(opts.playheadS, "playhead", -5e-7);
  for (let i = 0; i < opts.clips.length; i += 1) {
    const c = opts.clips[i];
    if (exclude.has(c.id)) continue;
    tryTarget(c.trackStartS, "clip-start", -4e-7);
    tryTarget(clipEnd(c), "clip-end", -4e-7);
  }
  const { majorStepS, minorDivisions } = computeRulerStep(opts.pixelsPerSecond);
  const gridStep = (majorStepS / minorDivisions) * opts.pixelsPerSecond >= 16 ? majorStepS / minorDivisions : majorStepS;
  tryTarget(Math.round(clamped / gridStep) * gridStep, "grid", 1e-6);

  return { timeS: bestTime, snapped: bestKind !== null, targetKind: bestKind, guideTimeS: bestKind !== null ? bestTime : null };
}

export function formatTimecode(seconds: number, showMillis = true): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60).toString().padStart(2, "0");
  if (!showMillis) return `${mins}:${secs}`;
  const ms = Math.floor((safe - Math.floor(safe)) * 1000).toString().padStart(3, "0");
  return `${mins}:${secs}.${ms}`;
}
