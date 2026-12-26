import React, { useImperativeHandle, useRef } from "react";

export interface TimelineScrollState {
  viewStart: number;
  viewEnd: number;
  length: number;
  pad: number;
  playhead: number | null;
  loopStart: number | null;
  loopEnd: number | null;
}

export interface TimelineScrollbarHandle {
  update: (s: TimelineScrollState) => void;
}

interface TimelineScrollbarProps {
  onViewChange: (viewStart: number, viewEnd: number) => void;
  onResetView: () => void;
  getState: () => TimelineScrollState;
}

const MIN_VIEW_SAMPLES = 256;
const MIN_THUMB_PX = 24;

/**
 * Premiere Pro / Adobe Audition style horizontal timeline scrollbar sitting above the waveform.
 * - Drag the middle of the thumb to pan smoothly across the timeline.
 * - Drag the left or right edge of the thumb to zoom in/out from that side.
 * - Click the empty track to jump the view window there (and drag immediately).
 * - Double-click to fit the entire file in view.
 * Updated imperatively from the waveform's render loop for zero-jank 60fps response.
 */
export const TimelineScrollbar = React.forwardRef<
  TimelineScrollbarHandle,
  TimelineScrollbarProps
>(({ onViewChange, onResetView, getState }, ref) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const regionRef = useRef<HTMLDivElement | null>(null);
  const inTickRef = useRef<HTMLDivElement | null>(null);
  const outTickRef = useRef<HTMLDivElement | null>(null);
  const playTickRef = useRef<HTMLDivElement | null>(null);

  const dragRef = useRef<{
    mode: "pan" | "left" | "right";
    startX: number;
    origStart: number;
    origEnd: number;
    trackW: number;
  } | null>(null);

  const applyDOM = (s: TimelineScrollState) => {
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!track || !thumb) {
      return;
    }
    const lo = -s.pad;
    const hi = s.length + s.pad;
    const total = Math.max(1, hi - lo);

    if (s.length <= 0) {
      thumb.style.display = "none";
      if (regionRef.current) regionRef.current.style.display = "none";
      if (inTickRef.current) inTickRef.current.style.display = "none";
      if (outTickRef.current) outTickRef.current.style.display = "none";
      if (playTickRef.current) playTickRef.current.style.display = "none";
      return;
    }

    const trackW = track.clientWidth || 1;
    const fStart = Math.max(0, Math.min(1, (s.viewStart - lo) / total));
    const fEnd = Math.max(0, Math.min(1, (s.viewEnd - lo) / total));
    const rawLeft = fStart * trackW;
    const rawW = (fEnd - fStart) * trackW;
    const width = Math.max(MIN_THUMB_PX, Math.min(trackW, rawW));
    const left = Math.max(0, Math.min(trackW - width, rawLeft));
    const isFull = fStart <= 0.002 && fEnd >= 0.998;

    thumb.style.display = "block";
    thumb.style.left = `${left}px`;
    thumb.style.width = `${width}px`;
    thumb.dataset.full = isFull ? "true" : "false";

    const pct = (sample: number) => `${Math.max(0, Math.min(100, ((sample - lo) / total) * 100))}%`;

    if (s.loopStart !== null && s.loopEnd !== null && s.loopEnd > s.loopStart) {
      const l = Math.max(0, Math.min(100, ((s.loopStart - lo) / total) * 100));
      const r = Math.max(0, Math.min(100, ((s.loopEnd - lo) / total) * 100));
      if (regionRef.current) {
        regionRef.current.style.display = "block";
        regionRef.current.style.left = `${l}%`;
        regionRef.current.style.width = `${Math.max(0, r - l)}%`;
      }
      if (inTickRef.current) {
        inTickRef.current.style.display = "block";
        inTickRef.current.style.left = `${l}%`;
      }
      if (outTickRef.current) {
        outTickRef.current.style.display = "block";
        outTickRef.current.style.left = `${r}%`;
      }
    } else {
      if (regionRef.current) regionRef.current.style.display = "none";
      if (inTickRef.current) inTickRef.current.style.display = "none";
      if (outTickRef.current) outTickRef.current.style.display = "none";
    }

    if (playTickRef.current) {
      if (s.playhead !== null) {
        playTickRef.current.style.display = "block";
        playTickRef.current.style.left = pct(s.playhead);
      } else {
        playTickRef.current.style.display = "none";
      }
    }
  };

  useImperativeHandle(ref, () => ({ update: applyDOM }), []);

  const startDrag = (
    e: React.PointerEvent,
    mode: "pan" | "left" | "right",
    overrideStart?: number,
    overrideEnd?: number
  ) => {
    const track = trackRef.current;
    const s = getState();
    if (!track || s.length <= 0 || e.button !== 0) {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = {
      mode,
      startX: e.clientX,
      origStart: overrideStart ?? s.viewStart,
      origEnd: overrideEnd ?? s.viewEnd,
      trackW: Math.max(1, track.clientWidth),
    };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) {
      return;
    }
    const s = getState();
    if (s.length <= 0) {
      return;
    }
    const lo = -s.pad;
    const hi = s.length + s.pad;
    const total = hi - lo;
    const dxSamples = ((e.clientX - d.startX) / d.trackW) * total;

    if (d.mode === "pan") {
      const span = d.origEnd - d.origStart;
      let nextStart = d.origStart + dxSamples;
      nextStart = Math.max(lo, Math.min(hi - span, nextStart));
      onViewChange(nextStart, nextStart + span);
    } else if (d.mode === "left") {
      const nextStart = Math.max(
        lo,
        Math.min(d.origEnd - MIN_VIEW_SAMPLES, d.origStart + dxSamples)
      );
      onViewChange(nextStart, d.origEnd);
    } else {
      const nextEnd = Math.max(
        d.origStart + MIN_VIEW_SAMPLES,
        Math.min(hi, d.origEnd + dxSamples)
      );
      onViewChange(d.origStart, nextEnd);
    }
  };

  const onEnd = () => {
    dragRef.current = null;
  };

  const onTrackPointerDown = (e: React.PointerEvent) => {
    const track = trackRef.current;
    const s = getState();
    if (!track || s.length <= 0 || e.button !== 0) {
      return;
    }
    const rect = track.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const lo = -s.pad;
    const hi = s.length + s.pad;
    const total = hi - lo;
    const span = s.viewEnd - s.viewStart;
    const targetCenter = lo + frac * total;
    const nextStart = Math.max(lo, Math.min(hi - span, targetCenter - span / 2));
    const nextEnd = nextStart + span;
    onViewChange(nextStart, nextEnd);
    startDrag(e, "pan", nextStart, nextEnd);
  };

  const onWheel = (e: React.WheelEvent) => {
    const s = getState();
    if (s.length <= 0) {
      return;
    }
    e.preventDefault();
    const lo = -s.pad;
    const hi = s.length + s.pad;
    const span = s.viewEnd - s.viewStart;
    const trackW = Math.max(1, trackRef.current?.clientWidth || 1);
    if (e.altKey || e.ctrlKey || e.metaKey) {
      const factor = Math.exp(e.deltaY * 0.002);
      const mid = (s.viewStart + s.viewEnd) / 2;
      const nextSpan = Math.max(MIN_VIEW_SAMPLES, Math.min(hi - lo, span * factor));
      const nextStart = Math.max(lo, Math.min(hi - nextSpan, mid - nextSpan / 2));
      onViewChange(nextStart, nextStart + nextSpan);
      return;
    }
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const shift = (delta / trackW) * (hi - lo) * 0.35;
    const nextStart = Math.max(lo, Math.min(hi - span, s.viewStart + shift));
    onViewChange(nextStart, nextStart + span);
  };

  return (
    <div
      ref={trackRef}
      className="sfx-timeline-scroll"
      role="scrollbar"
      aria-orientation="horizontal"
      aria-label="Timeline scroll and zoom bar. Drag thumb to scroll, drag edges to zoom, double-click to fit."
      title="Drag bar to scroll timeline • Drag edges to zoom • Double-click to fit"
      onPointerDown={onTrackPointerDown}
      onPointerMove={onMove}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onResetView();
      }}
      onWheel={onWheel}
    >
      <div ref={regionRef} className="sfx-timeline-region" />
      <div ref={inTickRef} className="sfx-timeline-tick in" />
      <div ref={outTickRef} className="sfx-timeline-tick out" />
      <div ref={playTickRef} className="sfx-timeline-tick playhead" />
      <div
        ref={thumbRef}
        className="sfx-timeline-thumb"
        onPointerDown={(e) => startDrag(e, "pan")}
      >
        <div
          className="sfx-timeline-grip left"
          title="Drag edge to zoom"
          onPointerDown={(e) => startDrag(e, "left")}
        />
        <div className="sfx-timeline-thumb-bars" aria-hidden="true" />
        <div
          className="sfx-timeline-grip right"
          title="Drag edge to zoom"
          onPointerDown={(e) => startDrag(e, "right")}
        />
      </div>
    </div>
  );
});
TimelineScrollbar.displayName = "TimelineScrollbar";
