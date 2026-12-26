/**
 * SoundNest Audio Timeline Editor — standalone drop-in React component.
 * Supports middle-cutting (ripple delete), multi-clip stitching, automatic
 * equal-power overlap crossfades, magnet snapping, and Studio Export.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioWaveform, FolderOpen, Plus } from "lucide-react";
import { TimelineAudioPlayer, decodeAudioFileToSourceClip, renderTimelineOffline } from "./timelineAudio";
import {
  TimelineClip,
  TimelineSourceClip,
  TimelineState,
  addClipToTimeline,
  canRedo,
  canUndo,
  clamp,
  clearSelection,
  clipEnd,
  commitChange,
  createInitialState,
  deleteClips,
  formatTimecode,
  moveClipsPreview,
  redoState,
  rippleTrimEndToPlayhead,
  rippleTrimStartToPlayhead,
  selectClip,
  setClipFadePreview,
  setClipGain,
  snapTime,
  splitAtPlayhead,
  splitClipAt,
  timelineDuration,
  toggleClipMute,
  trimClipEndPreview,
  trimClipStartPreview,
  undoState,
} from "./timelineModel";
import { TimelineView, hitTestTimeline, renderTimelineCanvas, timeToX, xToTime } from "./timelineRenderer";
import { TimelineToolbar } from "./TimelineToolbar";
import "./timeline.css";

export type { TimelineSourceClip };

export interface TimelineEditorProps {
  /** Initial clips available to drop on the lane (e.g. open Studio tabs). */
  availableClips: TimelineSourceClip[];
  /** Optional clip to auto-place on the timeline at t=0 when opening. */
  initialClip?: TimelineSourceClip | null;
  /** Newly pushed clip from Library/Studio (appends to the end of the timeline each time `seq` increments). */
  incomingClip?: { seq: number; clip: TimelineSourceClip } | null;
  /** Called when the user clicks "Send to Studio" with the stitched final audio. */
  onSendToStudio: (result: { name: string; sampleRate: number; channels: Float32Array[] }) => void;
  /** Called when the user clicks "Add File" to import a local audio file via file input. */
  onRequestAddFile?: () => void;
  /** Called when the user closes/leaves the Timeline view. */
  onClose?: () => void;
}

type DragMode =
  | { kind: "scrub" }
  | {
      kind: "move";
      clipIds: string[];
      startClientX: number;
      initialClips: TimelineClip[];
      initialAnchorStartS: number;
      initialAnchorEndS: number;
    }
  | { kind: "trim-left"; clipId: string; initialClips: TimelineClip[] }
  | { kind: "trim-right"; clipId: string; sourceDurationS: number; initialClips: TimelineClip[] }
  | { kind: "fade-in" | "fade-out"; clipId: string; initialClips: TimelineClip[] }
  | {
      kind: "scrollbar-pan" | "scrollbar-left" | "scrollbar-right";
      startClientX: number;
      initialViewStartS: number;
      initialPps: number;
      trackSpanS: number;
      barWidth: number;
    };

const MIN_PPS = 12;
const MAX_PPS = 1400;

export const TimelineEditor: React.FC<TimelineEditorProps> = ({
  availableClips,
  initialClip,
  incomingClip = null,
  onSendToStudio,
  onRequestAddFile,
  onClose,
}) => {
  const [localSources, setLocalSources] = useState<TimelineSourceClip[]>([]);
  const [state, setState] = useState<TimelineState>(() => createInitialState(initialClip));
  const [previewClips, setPreviewClips] = useState<TimelineClip[] | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [viewStartS, setViewStartS] = useState(0);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(110);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 220 });
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [hoverClipId, setHoverClipId] = useState<string | null>(null);
  const [cursorStyle, setCursorStyle] = useState("default");
  const [snapGuideS, setSnapGuideS] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollTrackRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playerRef = useRef<TimelineAudioPlayer | null>(null);
  const dragRef = useRef<DragMode | null>(null);
  const previewClipsRef = useRef<TimelineClip[] | null>(null);
  const didInitialFitRef = useRef(false);
  const lastIncomingSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!incomingClip || incomingClip.seq === lastIncomingSeqRef.current) {
      return;
    }
    lastIncomingSeqRef.current = incomingClip.seq;
    const clip = incomingClip.clip;
    setLocalSources((prev) => (prev.some((s) => s.id === clip.id) ? prev : [...prev, clip]));
    setState((prev) => {
      const next = addClipToTimeline(prev, clip);
      const total = timelineDuration(next.clips);
      if (canvasSize.width > 200 && total > 0) {
        setPixelsPerSecond(clamp(canvasSize.width / Math.max(1, total * 1.15), MIN_PPS, MAX_PPS));
        setViewStartS(0);
      }
      return next;
    });
  }, [incomingClip, canvasSize.width]);

  const sourcesMap = useMemo(() => {
    const map = new Map<string, TimelineSourceClip>();
    availableClips.forEach((c) => map.set(c.id, c));
    if (initialClip) map.set(initialClip.id, initialClip);
    localSources.forEach((c) => map.set(c.id, c));
    return map;
  }, [availableClips, initialClip, localSources]);

  const activeClips = previewClips ?? state.clips;
  const totalDurS = useMemo(() => timelineDuration(activeClips), [activeClips]);
  const view: TimelineView = useMemo(
    () => ({ viewStartS, pixelsPerSecond, width: canvasSize.width, height: canvasSize.height }),
    [viewStartS, pixelsPerSecond, canvasSize]
  );

  useEffect(() => {
    playerRef.current = new TimelineAudioPlayer();
    return () => {
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = (): void => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setCanvasSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!didInitialFitRef.current && initialClip && canvasSize.width > 200) {
      didInitialFitRef.current = true;
      setPixelsPerSecond(clamp(canvasSize.width / Math.max(1, initialClip.durationS * 1.18), MIN_PPS, MAX_PPS));
      setViewStartS(0);
    }
  }, [initialClip, canvasSize.width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    renderTimelineCanvas({
      ctx,
      canvas,
      clips: activeClips,
      selectedIds: state.selectedIds,
      sourcesMap,
      view,
      playheadS: state.playheadS,
      tool: state.tool,
      hoverX,
      hoverClipId,
      snapGuideS,
    });
  }, [activeClips, state.selectedIds, state.playheadS, state.tool, sourcesMap, view, hoverX, hoverClipId, snapGuideS]);

  const stopPlayback = useCallback((): void => {
    playerRef.current?.stop();
    setIsPlaying(false);
  }, []);

  const handleTogglePlay = useCallback((): void => {
    const player = playerRef.current;
    if (!player || state.clips.length === 0) return;
    if (player.playing) {
      stopPlayback();
      return;
    }
    setIsPlaying(true);
    void player.play(
      state.clips,
      sourcesMap,
      state.playheadS,
      (t) => setState((prev) => ({ ...prev, playheadS: t })),
      () => setIsPlaying(false)
    );
  }, [state.clips, state.playheadS, sourcesMap, stopPlayback]);

  const zoomAroundTime = useCallback(
    (factor: number, anchorTimeS: number): void => {
      setPixelsPerSecond((prevPps) => {
        const nextPps = clamp(prevPps * factor, MIN_PPS, MAX_PPS);
        const anchorOffsetPx = (anchorTimeS - viewStartS) * prevPps;
        setViewStartS(Math.max(0, anchorTimeS - anchorOffsetPx / nextPps));
        return nextPps;
      });
    },
    [viewStartS]
  );

  const handleZoomFit = useCallback((): void => {
    const span = Math.max(0.5, timelineDuration(state.clips)) * 1.12;
    setPixelsPerSecond(clamp(canvasSize.width / span, MIN_PPS, MAX_PPS));
    setViewStartS(0);
  }, [state.clips, canvasSize.width]);

  const handleAddClip = useCallback(
    (source: TimelineSourceClip): void => {
      stopPlayback();
      setState((prev) => addClipToTimeline(prev, source));
    },
    [stopPlayback]
  );

  const handleLocalFiles = useCallback(async (files: FileList | File[]): Promise<void> => {
    setErrorMsg(null);
    for (const file of Array.from(files)) {
      try {
        const decoded = await decodeAudioFileToSourceClip(file, playerRef.current?.getContext() ?? null);
        setLocalSources((prev) => [...prev, decoded]);
        setState((prev) => addClipToTimeline(prev, decoded));
      } catch {
        setErrorMsg(`Could not decode "${file.name}". Please drop a valid WAV, MP3, OGG, or M4A audio file.`);
      }
    }
  }, []);

  const handlePickLocalFile = useCallback((): void => {
    if (onRequestAddFile) onRequestAddFile();
    else fileInputRef.current?.click();
  }, [onRequestAddFile]);

  const handleSendToStudio = useCallback((): void => {
    if (state.clips.length === 0 || isExporting) return;
    stopPlayback();
    setIsExporting(true);
    try {
      const rendered = renderTimelineOffline(state.clips, sourcesMap);
      if (rendered.channels[0].length > 0) {
        const name = state.clips.length === 1 ? `${state.clips[0].name} (Edited)` : `Stitched Timeline (${state.clips.length} clips)`;
        onSendToStudio({ name, sampleRate: rendered.sampleRate, channels: rendered.channels });
      }
    } finally {
      setIsExporting(false);
    }
  }, [state.clips, sourcesMap, isExporting, stopPlayback, onSendToStudio]);

  // Conflict-free keyboard shortcuts (§5D)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
      } else if (mod && key === "z") {
        e.preventDefault();
        stopPlayback();
        setState((p) => (e.shiftKey ? redoState(p) : undoState(p)));
      } else if (mod && (key === "b" || key === "k")) {
        e.preventDefault();
        stopPlayback();
        setState((p) => splitAtPlayhead(p, sourcesMap));
      } else if (!mod && key === "v") {
        e.preventDefault();
        setState((p) => ({ ...p, tool: "select" }));
      } else if (!mod && (key === "b" || key === "c")) {
        e.preventDefault();
        setState((p) => ({ ...p, tool: "blade" }));
      } else if (!mod && (key === "n" || key === "m")) {
        e.preventDefault();
        setState((p) => ({ ...p, snapEnabled: !p.snapEnabled }));
      } else if (!mod && key === "r") {
        e.preventDefault();
        setState((p) => ({ ...p, rippleEnabled: !p.rippleEnabled }));
      } else if (!mod && (e.key === "Delete" || e.key === "Backspace") && state.selectedIds.length > 0) {
        e.preventDefault();
        stopPlayback();
        setState((p) => deleteClips(p, p.selectedIds, e.shiftKey ? true : undefined));
      } else if (!mod && key === "q") {
        e.preventDefault();
        stopPlayback();
        setState((p) => rippleTrimStartToPlayhead(p));
      } else if (!mod && key === "w") {
        e.preventDefault();
        stopPlayback();
        setState((p) => rippleTrimEndToPlayhead(p));
      } else if (!mod && (e.key === "Home" || e.key === "Enter")) {
        e.preventDefault();
        stopPlayback();
        setState((p) => ({ ...p, playheadS: 0 }));
      } else if (!mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const delta = (e.shiftKey ? 0.5 : 0.05) * (e.key === "ArrowLeft" ? -1 : 1);
        setState((p) => ({ ...p, playheadS: Math.max(0, p.playheadS + delta) }));
      } else if (!mod && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        zoomAroundTime(1.25, state.playheadS);
      } else if (!mod && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        zoomAroundTime(0.8, state.playheadS);
      } else if (!mod && key === "f") {
        e.preventDefault();
        handleZoomFit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTogglePlay, handleZoomFit, sourcesMap, state.playheadS, state.selectedIds.length, stopPlayback, zoomAroundTime]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const r = canvasRef.current?.getBoundingClientRect();
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: 0, y: 0 };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    const { x, y } = getCanvasPoint(e);
    const hit = hitTestTimeline(x, y, state.clips, view, state.playheadS);

    if (hit.kind === "ruler" || hit.kind === "playhead") {
      stopPlayback();
      const s = snapTime(hit.timeS, { snapEnabled: state.snapEnabled, bypassAlt: e.altKey, pixelsPerSecond, playheadS: state.playheadS, clips: state.clips, includePlayhead: false });
      setState((p) => ({ ...p, playheadS: s.timeS }));
      setSnapGuideS(s.guideTimeS);
      dragRef.current = { kind: "scrub" };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (state.tool === "blade" && hit.clipId) {
      stopPlayback();
      const s = snapTime(hit.timeS, { snapEnabled: state.snapEnabled, bypassAlt: e.altKey, pixelsPerSecond, playheadS: state.playheadS, clips: state.clips });
      setState((p) => splitClipAt(p, hit.clipId as string, s.timeS, sourcesMap));
      setSnapGuideS(null);
      return;
    }

    if (hit.kind === "empty" || !hit.clipId) {
      setState((p) => ({ ...clearSelection(p), playheadS: hit.timeS }));
      return;
    }

    const clip = state.clips.find((c) => c.id === hit.clipId);
    if (!clip) return;

    const alreadySelected = state.selectedIds.includes(clip.id);
    const nextSelected = e.shiftKey
      ? alreadySelected ? state.selectedIds.filter((id) => id !== clip.id) : [...state.selectedIds, clip.id]
      : alreadySelected ? state.selectedIds : [clip.id];

    setState((p) => selectClip(p, clip.id, e.shiftKey));
    stopPlayback();

    if (hit.kind === "fade-in" || hit.kind === "fade-out") {
      dragRef.current = { kind: hit.kind, clipId: clip.id, initialClips: state.clips };
    } else if (hit.kind === "trim-left") {
      dragRef.current = { kind: "trim-left", clipId: clip.id, initialClips: state.clips };
    } else if (hit.kind === "trim-right") {
      const src = sourcesMap.get(clip.sourceId);
      dragRef.current = { kind: "trim-right", clipId: clip.id, sourceDurationS: src ? src.durationS : clip.sourceOutS, initialClips: state.clips };
    } else {
      dragRef.current = {
        kind: "move",
        clipIds: nextSelected.length > 0 ? nextSelected : [clip.id],
        startClientX: e.clientX,
        initialClips: state.clips,
        initialAnchorStartS: clip.trackStartS,
        initialAnchorEndS: clipEnd(clip),
      };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const { x, y } = getCanvasPoint(e);
    const drag = dragRef.current;

    if (!drag) {
      const hit = hitTestTimeline(x, y, state.clips, view, state.playheadS);
      setHoverClipId(hit.clipId);
      if (state.tool === "blade") {
        const s = snapTime(hit.timeS, { snapEnabled: state.snapEnabled, bypassAlt: e.altKey, pixelsPerSecond, playheadS: state.playheadS, clips: state.clips });
        setHoverX(timeToX(s.timeS, view));
        setSnapGuideS(s.guideTimeS);
        setCursorStyle("crosshair");
      } else {
        setHoverX(null);
        setSnapGuideS(null);
        const curMap: Record<string, string> = { "trim-left": "ew-resize", "trim-right": "ew-resize", "fade-in": "col-resize", "fade-out": "col-resize", "clip-body": "grab", ruler: "pointer", playhead: "pointer" };
        setCursorStyle(curMap[hit.kind] ?? "default");
      }
      return;
    }

    const rawTimeS = xToTime(x, view);
    if (drag.kind === "scrub") {
      const s = snapTime(rawTimeS, { snapEnabled: state.snapEnabled, bypassAlt: e.altKey, pixelsPerSecond, playheadS: state.playheadS, clips: state.clips, includePlayhead: false });
      setState((p) => ({ ...p, playheadS: s.timeS }));
      setSnapGuideS(s.guideTimeS);
    } else if (drag.kind === "move") {
      const rawDelta = (e.clientX - drag.startClientX) / Math.max(1, pixelsPerSecond);
      const candStart = Math.max(0, drag.initialAnchorStartS + rawDelta);
      const candEnd = Math.max(0, drag.initialAnchorEndS + rawDelta);
      const baseOpts = { snapEnabled: state.snapEnabled, bypassAlt: e.altKey, pixelsPerSecond, playheadS: state.playheadS, clips: drag.initialClips, excludeClipIds: drag.clipIds };
      const sStart = snapTime(candStart, baseOpts);
      const sEnd = snapTime(candEnd, baseOpts);

      let delta = rawDelta;
      let guide: number | null = null;
      if (sStart.snapped && (!sEnd.snapped || Math.abs(sStart.timeS - candStart) <= Math.abs(sEnd.timeS - candEnd))) {
        delta = sStart.timeS - drag.initialAnchorStartS;
        guide = sStart.guideTimeS;
      } else if (sEnd.snapped) {
        delta = sEnd.timeS - drag.initialAnchorEndS;
        guide = sEnd.guideTimeS;
      }
      const next = moveClipsPreview(drag.initialClips, drag.clipIds, delta);
      previewClipsRef.current = next;
      setPreviewClips(next);
      setSnapGuideS(guide);
      setCursorStyle("grabbing");
    } else if (drag.kind === "trim-left" || drag.kind === "trim-right") {
      const s = snapTime(rawTimeS, { snapEnabled: state.snapEnabled, bypassAlt: e.altKey, pixelsPerSecond, playheadS: state.playheadS, clips: drag.initialClips, excludeClipIds: [drag.clipId] });
      const next =
        drag.kind === "trim-left"
          ? trimClipStartPreview(drag.initialClips, drag.clipId, s.timeS)
          : trimClipEndPreview(drag.initialClips, drag.clipId, s.timeS, drag.sourceDurationS);
      previewClipsRef.current = next;
      setPreviewClips(next);
      setSnapGuideS(s.guideTimeS);
    } else if (drag.kind === "fade-in" || drag.kind === "fade-out") {
      const clip = drag.initialClips.find((c) => c.id === drag.clipId);
      if (!clip) return;
      const fadeS = drag.kind === "fade-in" ? Math.max(0, rawTimeS - clip.trackStartS) : Math.max(0, clipEnd(clip) - rawTimeS);
      const next = setClipFadePreview(drag.initialClips, drag.clipId, drag.kind === "fade-in" ? "in" : "out", fadeS);
      previewClipsRef.current = next;
      setPreviewClips(next);
      setSnapGuideS(null);
    }
  };

  const finishCanvasDrag = (): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    setSnapGuideS(null);
    const committed = previewClipsRef.current;
    previewClipsRef.current = null;
    setPreviewClips(null);
    if (drag && drag.kind !== "scrub" && committed) setState((p) => commitChange(p, committed));
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    if (state.clips.length === 0) return;
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      e.preventDefault();
      const r = canvasRef.current?.getBoundingClientRect();
      const anchor = xToTime(r ? e.clientX - r.left : canvasSize.width * 0.5, view);
      zoomAroundTime(e.deltaY < 0 ? 1.15 : 0.87, anchor);
    } else if (Math.abs(e.deltaX) > 0) {
      e.preventDefault();
      setViewStartS((p) => Math.max(0, p + e.deltaX / Math.max(1, pixelsPerSecond)));
    }
  };

  const trackSpanS = Math.max(totalDurS * 1.25, viewStartS + canvasSize.width / pixelsPerSecond, 4);
  const visibleDurationS = canvasSize.width / Math.max(1, pixelsPerSecond);
  const thumbLeftPct = clamp((viewStartS / trackSpanS) * 100, 0, 96);
  const thumbWidthPct = clamp((visibleDurationS / trackSpanS) * 100, 4, 100 - thumbLeftPct);

  const startScrollDrag = (kind: "scrollbar-pan" | "scrollbar-left" | "scrollbar-right", e: React.PointerEvent<HTMLDivElement>): void => {
    e.stopPropagation();
    dragRef.current = { kind, startClientX: e.clientX, initialViewStartS: viewStartS, initialPps: pixelsPerSecond, trackSpanS, barWidth: scrollTrackRef.current?.getBoundingClientRect().width || 400 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleScrollMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const d = dragRef.current;
    if (!d || (d.kind !== "scrollbar-pan" && d.kind !== "scrollbar-left" && d.kind !== "scrollbar-right")) return;
    const deltaS = ((e.clientX - d.startClientX) / Math.max(1, d.barWidth)) * d.trackSpanS;
    const initVis = canvasSize.width / Math.max(1, d.initialPps);
    if (d.kind === "scrollbar-pan") {
      setViewStartS(clamp(d.initialViewStartS + deltaS, 0, Math.max(0, d.trackSpanS - initVis)));
    } else if (d.kind === "scrollbar-left") {
      const rightEdge = d.initialViewStartS + initVis;
      const nextLeft = clamp(d.initialViewStartS + deltaS, 0, rightEdge - 0.15);
      setViewStartS(nextLeft);
      setPixelsPerSecond(clamp(canvasSize.width / Math.max(0.15, rightEdge - nextLeft), MIN_PPS, MAX_PPS));
    } else {
      setPixelsPerSecond(clamp(canvasSize.width / Math.max(0.15, initVis + deltaS), MIN_PPS, MAX_PPS));
    }
  };

  const selectedClip = useMemo(() => state.clips.find((c) => c.id === state.selectedIds[0]) ?? null, [state.clips, state.selectedIds]);

  return (
    <div
      className={`sfx-tl-root ${isDragOver ? "sfx-tl-dragover" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files?.length) void handleLocalFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        multiple
        className="sfx-tl-hidden-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleLocalFiles(e.target.files);
            e.target.value = "";
          }
        }}
      />

      <TimelineToolbar
        isPlaying={isPlaying}
        playheadS={state.playheadS}
        totalDurationS={totalDurS}
        tool={state.tool}
        snapEnabled={state.snapEnabled}
        zeroCrossingSnap={state.zeroCrossingSnap}
        rippleEnabled={state.rippleEnabled}
        defaultCrossfadeMs={state.defaultCrossfadeMs}
        canUndo={canUndo(state)}
        canRedo={canRedo(state)}
        hasClips={state.clips.length > 0}
        isExporting={isExporting}
        selectedClip={selectedClip}
        selectedCount={state.selectedIds.length}
        availableClips={availableClips}
        onTogglePlay={handleTogglePlay}
        onJumpStart={() => { stopPlayback(); setState((p) => ({ ...p, playheadS: 0 })); }}
        onSelectTool={(tool) => setState((p) => ({ ...p, tool }))}
        onSplitAtPlayhead={() => { stopPlayback(); setState((p) => splitAtPlayhead(p, sourcesMap)); }}
        onToggleSnap={() => setState((p) => ({ ...p, snapEnabled: !p.snapEnabled }))}
        onToggleZeroCrossing={() => setState((p) => ({ ...p, zeroCrossingSnap: !p.zeroCrossingSnap }))}
        onToggleRipple={() => setState((p) => ({ ...p, rippleEnabled: !p.rippleEnabled }))}
        onChangeCrossfadeMs={(ms) => setState((p) => ({ ...p, defaultCrossfadeMs: ms }))}
        onUndo={() => { stopPlayback(); setState((p) => undoState(p)); }}
        onRedo={() => { stopPlayback(); setState((p) => redoState(p)); }}
        onZoomIn={() => zoomAroundTime(1.3, state.playheadS)}
        onZoomOut={() => zoomAroundTime(0.77, state.playheadS)}
        onZoomFit={handleZoomFit}
        onAddAvailableClip={handleAddClip}
        onPickLocalFile={handlePickLocalFile}
        onSendToStudio={handleSendToStudio}
        onClose={onClose}
        onChangeSelectedGain={(db) => selectedClip && setState((p) => setClipGain(p, selectedClip.id, db))}
        onToggleSelectedMute={() => { if (selectedClip) { stopPlayback(); setState((p) => toggleClipMute(p, selectedClip.id)); } }}
        onDeleteSelected={(forceRipple) => { if (state.selectedIds.length) { stopPlayback(); setState((p) => deleteClips(p, p.selectedIds, forceRipple)); } }}
      />

      {errorMsg && (
        <div className="sfx-tl-banner-error" role="alert">
          <span>{errorMsg}</span>
          <button type="button" className="sfx-tl-btn sfx-tl-btn-sm" onClick={() => setErrorMsg(null)}>Dismiss</button>
        </div>
      )}

      {state.clips.length > 0 && (
        <div className="sfx-tl-scrollbar" ref={scrollTrackRef}>
          <div
            className="sfx-tl-scroll-thumb"
            style={{ left: `${thumbLeftPct}%`, width: `${thumbWidthPct}%` }}
            onPointerDown={(e) => startScrollDrag("scrollbar-pan", e)}
            onPointerMove={handleScrollMove}
            onPointerUp={() => { dragRef.current = null; }}
          >
            <div className="sfx-tl-scroll-grip sfx-tl-scroll-grip-l" onPointerDown={(e) => startScrollDrag("scrollbar-left", e)} onPointerMove={handleScrollMove} onPointerUp={() => { dragRef.current = null; }} />
            <div className="sfx-tl-scroll-grip sfx-tl-scroll-grip-r" onPointerDown={(e) => startScrollDrag("scrollbar-right", e)} onPointerMove={handleScrollMove} onPointerUp={() => { dragRef.current = null; }} />
          </div>
        </div>
      )}

      <div className="sfx-tl-stage" ref={stageRef} onWheel={handleWheel}>
        {state.clips.length === 0 ? (
          <div className="sfx-tl-empty">
            <div className="sfx-tl-empty-icon"><AudioWaveform size={28} /></div>
            <div className="sfx-tl-empty-title">Drop audio files here or pick an open Studio clip to start stitching</div>
            <div className="sfx-tl-empty-sub">Split middle sections with Ripple Delete, overlap clips for smooth crossfades, and send back to Studio Edit.</div>
            <div className="sfx-tl-empty-actions">
              <button type="button" className="sfx-tl-btn sfx-tl-btn-primary" onClick={handlePickLocalFile}>
                <FolderOpen size={14} /><span>Import Audio File</span>
              </button>
              {availableClips.slice(0, 4).map((clip) => (
                <button key={clip.id} type="button" className="sfx-tl-btn" onClick={() => handleAddClip(clip)}>
                  <Plus size={14} /><span>{clip.name} ({formatTimecode(clip.durationS, false)})</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className="sfx-tl-canvas"
            style={{ cursor: cursorStyle }}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={finishCanvasDrag}
            onPointerCancel={finishCanvasDrag}
            onPointerLeave={() => {
              if (!dragRef.current) {
                setHoverX(null);
                setHoverClipId(null);
                setSnapGuideS(null);
              }
            }}
          />
        )}
      </div>

      <div className="sfx-tl-footer">
        <span>Space Play</span><span className="sfx-tl-dot">•</span>
        <span>B Blade</span><span className="sfx-tl-dot">•</span>
        <span>N Snap</span><span className="sfx-tl-dot">•</span>
        <span>Q/W Ripple Trim</span><span className="sfx-tl-dot">•</span>
        <span>Del Cut</span><span className="sfx-tl-dot">•</span>
        <span>Cmd+Z Undo</span><span className="sfx-tl-dot">•</span>
        <span>Hold Alt to Bypass Snap</span>
      </div>
    </div>
  );
};

export default TimelineEditor;
