/**
 * Crisp 60fps HTML5 Canvas renderer and hit-tester for the SoundNest Audio Timeline:
 * time ruler, razor-thin spike waveforms, clip headers, fade handles,
 * equal-power overlap crossfade X-curves, blade preview, snap guides, and playhead.
 */

import {
  OverlapRegion,
  TimelineClip,
  TimelineSourceClip,
  TimelineTool,
  clipDuration,
  computeOverlaps,
  computeRulerStep,
  formatTimecode,
} from "./timelineModel";

export const RULER_HEIGHT = 28;
export const TRACK_PADDING_Y = 14;
export const CLIP_HEADER_HEIGHT = 22;
export const TRIM_HANDLE_PX = 8;
export const FADE_HANDLE_RADIUS = 6;

export interface TimelineView {
  viewStartS: number;
  pixelsPerSecond: number;
  width: number;
  height: number;
}

export interface TimelineRenderParams {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  clips: readonly TimelineClip[];
  selectedIds: readonly string[];
  sourcesMap: ReadonlyMap<string, TimelineSourceClip>;
  view: TimelineView;
  playheadS: number;
  tool: TimelineTool;
  hoverX: number | null;
  hoverClipId: string | null;
  snapGuideS: number | null;
}

export type HitTargetKind =
  | "ruler"
  | "playhead"
  | "fade-in"
  | "fade-out"
  | "trim-left"
  | "trim-right"
  | "clip-body"
  | "empty";

export interface HitTestResult {
  kind: HitTargetKind;
  clipId: string | null;
  timeS: number;
}

interface ThemeColors {
  isDark: boolean;
  bgApp: string;
  bgPanel: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  accentBlue: string;
  accentRed: string;
  waveformColor: string;
  waveformMuted: string;
}

function parseRgbLuminance(colorStr: string): number {
  const m = colorStr.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return 0.1;
  const r = Number(m[1]) / 255;
  const g = Number(m[2]) / 255;
  const b = Number(m[3]) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function resolveTheme(canvas: HTMLCanvasElement): ThemeColors {
  const cs = getComputedStyle(canvas);
  const bgApp = cs.getPropertyValue("--surface-app").trim() || cs.backgroundColor || "#1c1c1e";
  const bgPanel = cs.getPropertyValue("--surface-panel").trim() || "#2c2c2e";
  const borderSubtle = cs.getPropertyValue("--border-subtle").trim() || "rgba(128,128,128,0.22)";
  const borderStrong = cs.getPropertyValue("--border-strong").trim() || "rgba(128,128,128,0.4)";
  const textPrimary = cs.getPropertyValue("--text-primary").trim() || "#f5f5f7";
  const textSecondary = cs.getPropertyValue("--text-secondary").trim() || "#aeaeb2";
  const textTertiary = cs.getPropertyValue("--text-tertiary").trim() || "#8e8e93";

  let isDark = true;
  if (bgApp.startsWith("rgb")) {
    isDark = parseRgbLuminance(bgApp) < 0.5;
  } else if (bgApp.startsWith("#") && bgApp.length >= 7) {
    const r = parseInt(bgApp.slice(1, 3), 16) / 255;
    const g = parseInt(bgApp.slice(3, 5), 16) / 255;
    const b = parseInt(bgApp.slice(5, 7), 16) / 255;
    isDark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
  } else if (typeof window !== "undefined" && window.matchMedia) {
    isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  return {
    isDark,
    bgApp,
    bgPanel,
    borderSubtle,
    borderStrong,
    textPrimary,
    textSecondary,
    textTertiary,
    accentBlue: "#007aff",
    accentRed: isDark ? "#ff453a" : "#ff3b30",
    waveformColor: isDark ? "rgba(245, 245, 247, 0.9)" : "#007aff",
    waveformMuted: isDark ? "rgba(174, 174, 178, 0.35)" : "rgba(142, 142, 147, 0.45)",
  };
}

export function timeToX(timeS: number, view: TimelineView): number {
  return (timeS - view.viewStartS) * view.pixelsPerSecond;
}

export function xToTime(x: number, view: TimelineView): number {
  return Math.max(0, view.viewStartS + x / Math.max(1, view.pixelsPerSecond));
}

function getClipRect(
  clip: TimelineClip,
  view: TimelineView
): { x: number; y: number; w: number; h: number } {
  const x = timeToX(clip.trackStartS, view);
  const w = Math.max(4, clipDuration(clip) * view.pixelsPerSecond);
  const y = RULER_HEIGHT + TRACK_PADDING_Y;
  const h = Math.max(72, view.height - RULER_HEIGHT - TRACK_PADDING_Y * 2);
  return { x, y, w, h };
}

export function hitTestTimeline(
  x: number,
  y: number,
  clips: readonly TimelineClip[],
  view: TimelineView,
  playheadS: number
): HitTestResult {
  const timeS = xToTime(x, view);
  const playheadX = timeToX(playheadS, view);

  if (y <= RULER_HEIGHT) {
    if (Math.abs(x - playheadX) <= 10) {
      return { kind: "playhead", clipId: null, timeS };
    }
    return { kind: "ruler", clipId: null, timeS };
  }

  // Test clips in reverse order (topmost / later drawn clips first)
  for (let i = clips.length - 1; i >= 0; i -= 1) {
    const clip = clips[i];
    const rect = getClipRect(clip, view);
    if (x < rect.x - 4 || x > rect.x + rect.w + 4 || y < rect.y || y > rect.y + rect.h) {
      continue;
    }

    const fadeInX = rect.x + clip.fadeInS * view.pixelsPerSecond;
    const fadeOutX = rect.x + rect.w - clip.fadeOutS * view.pixelsPerSecond;
    const handleY = rect.y + CLIP_HEADER_HEIGHT + 8;

    if (Math.hypot(x - fadeInX, y - handleY) <= FADE_HANDLE_RADIUS + 4) {
      return { kind: "fade-in", clipId: clip.id, timeS };
    }
    if (Math.hypot(x - fadeOutX, y - handleY) <= FADE_HANDLE_RADIUS + 4) {
      return { kind: "fade-out", clipId: clip.id, timeS };
    }

    if (x >= rect.x - 4 && x <= rect.x + Math.min(TRIM_HANDLE_PX, rect.w * 0.25)) {
      return { kind: "trim-left", clipId: clip.id, timeS };
    }
    if (x >= rect.x + rect.w - Math.min(TRIM_HANDLE_PX, rect.w * 0.25) && x <= rect.x + rect.w + 4) {
      return { kind: "trim-right", clipId: clip.id, timeS };
    }

    if (x >= rect.x && x <= rect.x + rect.w) {
      return { kind: "clip-body", clipId: clip.id, timeS };
    }
  }

  return { kind: "empty", clipId: null, timeS };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(0, 122, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Lightweight peak cache per source clip to keep zooming/panning at 60fps
const monoPeakCache = new WeakMap<TimelineSourceClip, Float32Array>();

function getMonoMix(source: TimelineSourceClip): Float32Array {
  const cached = monoPeakCache.get(source);
  if (cached) return cached;
  const ch0 = source.channels[0];
  if (!ch0) return new Float32Array(0);
  if (source.channels.length === 1) {
    monoPeakCache.set(source, ch0);
    return ch0;
  }
  const ch1 = source.channels[1];
  const len = Math.min(ch0.length, ch1.length);
  const mix = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    mix[i] = (ch0[i] + ch1[i]) * 0.5;
  }
  monoPeakCache.set(source, mix);
  return mix;
}

function drawRuler(
  ctx: CanvasRenderingContext2D,
  view: TimelineView,
  theme: ThemeColors
): void {
  ctx.fillStyle = theme.bgPanel;
  ctx.fillRect(0, 0, view.width, RULER_HEIGHT);

  ctx.strokeStyle = theme.borderSubtle;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_HEIGHT - 0.5);
  ctx.lineTo(view.width, RULER_HEIGHT - 0.5);
  ctx.stroke();

  const { majorStepS, minorDivisions } = computeRulerStep(view.pixelsPerSecond);
  const minorStepS = majorStepS / minorDivisions;
  const viewEndS = view.viewStartS + view.width / Math.max(1, view.pixelsPerSecond);
  const firstTick = Math.max(0, Math.floor(view.viewStartS / minorStepS) * minorStepS);

  ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", "DM Sans", sans-serif';
  ctx.textBaseline = "top";

  for (let t = firstTick; t <= viewEndS + minorStepS; t += minorStepS) {
    const x = Math.round(timeToX(t, view)) + 0.5;
    if (x < -10 || x > view.width + 10) continue;

    const majorIndex = Math.round(t / majorStepS);
    const isMajor = Math.abs(t - majorIndex * majorStepS) < minorStepS * 0.15;

    ctx.strokeStyle = isMajor ? theme.borderStrong : theme.borderSubtle;
    ctx.beginPath();
    ctx.moveTo(x, isMajor ? RULER_HEIGHT - 12 : RULER_HEIGHT - 6);
    ctx.lineTo(x, RULER_HEIGHT);
    ctx.stroke();

    if (isMajor) {
      ctx.fillStyle = theme.textSecondary;
      const label =
        majorStepS < 1 ? formatTimecode(t, true).slice(0, -1) : formatTimecode(t, false);
      ctx.fillText(label, x + 4, 5);
    }
  }
}

function drawClip(
  ctx: CanvasRenderingContext2D,
  clip: TimelineClip,
  source: TimelineSourceClip | undefined,
  view: TimelineView,
  theme: ThemeColors,
  isSelected: boolean,
  isHovered: boolean
): void {
  const rect = getClipRect(clip, view);
  if (rect.x + rect.w < -2 || rect.x > view.width + 2) return;

  ctx.save();
  drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
  ctx.clip();

  // Clip surface fill
  ctx.fillStyle = clip.muted
    ? theme.isDark
      ? "rgba(72, 72, 74, 0.35)"
      : "rgba(174, 174, 178, 0.2)"
    : hexToRgba(clip.color, theme.isDark ? 0.16 : 0.1);
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  // Header strip
  ctx.fillStyle = clip.muted
    ? theme.isDark
      ? "rgba(99, 99, 102, 0.45)"
      : "rgba(142, 142, 147, 0.25)"
    : hexToRgba(clip.color, theme.isDark ? 0.32 : 0.18);
  ctx.fillRect(rect.x, rect.y, rect.w, CLIP_HEADER_HEIGHT);

  // Clip title & gain/mute badge
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", "DM Sans", sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillStyle = clip.muted ? theme.textTertiary : theme.textPrimary;
  const gainTag =
    clip.muted
      ? " [Muted]"
      : Math.abs(clip.gainDb) >= 0.1
        ? ` (${clip.gainDb > 0 ? "+" : ""}${clip.gainDb.toFixed(1)} dB)`
        : "";
  const titleText = `${clip.name}${gainTag}`;
  if (rect.w > 24) {
    ctx.fillText(titleText, rect.x + 8, rect.y + CLIP_HEADER_HEIGHT * 0.5 + 0.5);
  }

  // Razor-thin continuous spike waveform
  const waveTop = rect.y + CLIP_HEADER_HEIGHT + 4;
  const waveHeight = rect.h - CLIP_HEADER_HEIGHT - 8;
  const waveMidY = waveTop + waveHeight * 0.5;
  const halfAmp = waveHeight * 0.46;

  // Centerline hairline
  ctx.strokeStyle = theme.borderSubtle;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rect.x, Math.round(waveMidY) + 0.5);
  ctx.lineTo(rect.x + rect.w, Math.round(waveMidY) + 0.5);
  ctx.stroke();

  if (source) {
    const mono = getMonoMix(source);
    const sr = source.sampleRate;
    const gainScale = clip.muted ? 0.35 : Math.min(2.0, Math.pow(10, clip.gainDb / 20));
    const drawStartPx = Math.max(0, Math.floor(rect.x));
    const drawEndPx = Math.min(view.width, Math.ceil(rect.x + rect.w));

    ctx.strokeStyle = clip.muted ? theme.waveformMuted : theme.waveformColor;
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (let px = drawStartPx; px < drawEndPx; px += 1) {
      const t0 = xToTime(px, view) - clip.trackStartS;
      const t1 = xToTime(px + 1, view) - clip.trackStartS;
      const s0 = Math.max(0, Math.floor((clip.sourceInS + t0) * sr));
      const s1 = Math.min(mono.length - 1, Math.ceil((clip.sourceInS + t1) * sr));
      if (s1 < s0 || s0 >= mono.length) continue;

      const stride = Math.max(1, Math.floor((s1 - s0) / 32));
      let peak = 0;
      for (let i = s0; i <= s1; i += stride) {
        const a = Math.abs(mono[i]);
        if (a > peak) peak = a;
      }

      // Visually reflect fade-in / fade-out attenuation
      const dur = clipDuration(clip);
      let fadeFactor = 1;
      if (clip.fadeInS > 1e-4 && t0 < clip.fadeInS) {
        fadeFactor *= Math.sin(Math.max(0, t0 / clip.fadeInS) * Math.PI * 0.5);
      }
      if (clip.fadeOutS > 1e-4 && dur - t0 < clip.fadeOutS) {
        fadeFactor *= Math.sin(Math.max(0, (dur - t0) / clip.fadeOutS) * Math.PI * 0.5);
      }

      const h = Math.max(1, Math.min(1, peak * gainScale * fadeFactor) * halfAmp);
      const xPos = px + 0.5;
      ctx.moveTo(xPos, waveMidY - h);
      ctx.lineTo(xPos, waveMidY + h);
    }
    ctx.stroke();
  }

  // Fade-in overlay & curve
  if (clip.fadeInS > 0.002) {
    const fw = clip.fadeInS * view.pixelsPerSecond;
    ctx.fillStyle = theme.isDark ? "rgba(0,0,0,0.32)" : "rgba(0,0,0,0.08)";
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + CLIP_HEADER_HEIGHT);
    ctx.lineTo(rect.x + fw, rect.y + CLIP_HEADER_HEIGHT);
    ctx.quadraticCurveTo(rect.x + fw * 0.35, rect.y + CLIP_HEADER_HEIGHT, rect.x, rect.y + rect.h);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = theme.textPrimary;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + rect.h);
    ctx.quadraticCurveTo(
      rect.x + fw * 0.35,
      rect.y + CLIP_HEADER_HEIGHT,
      rect.x + fw,
      rect.y + CLIP_HEADER_HEIGHT
    );
    ctx.stroke();
  }

  // Fade-out overlay & curve
  if (clip.fadeOutS > 0.002) {
    const fw = clip.fadeOutS * view.pixelsPerSecond;
    const rightX = rect.x + rect.w;
    ctx.fillStyle = theme.isDark ? "rgba(0,0,0,0.32)" : "rgba(0,0,0,0.08)";
    ctx.beginPath();
    ctx.moveTo(rightX, rect.y + CLIP_HEADER_HEIGHT);
    ctx.lineTo(rightX - fw, rect.y + CLIP_HEADER_HEIGHT);
    ctx.quadraticCurveTo(
      rightX - fw * 0.35,
      rect.y + CLIP_HEADER_HEIGHT,
      rightX,
      rect.y + rect.h
    );
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = theme.textPrimary;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(rightX - fw, rect.y + CLIP_HEADER_HEIGHT);
    ctx.quadraticCurveTo(
      rightX - fw * 0.35,
      rect.y + CLIP_HEADER_HEIGHT,
      rightX,
      rect.y + rect.h
    );
    ctx.stroke();
  }

  ctx.restore();

  // Clip border
  drawRoundedRect(ctx, rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1, 8);
  ctx.strokeStyle = isSelected
    ? theme.accentBlue
    : isHovered
      ? theme.borderStrong
      : hexToRgba(clip.color, 0.5);
  ctx.lineWidth = isSelected ? 2 : 1;
  ctx.stroke();

  // Fade handle dots (visible when selected or hovered)
  if ((isSelected || isHovered) && rect.w > 28) {
    const handleY = rect.y + CLIP_HEADER_HEIGHT + 8;
    const inX = rect.x + clip.fadeInS * view.pixelsPerSecond;
    const outX = rect.x + rect.w - clip.fadeOutS * view.pixelsPerSecond;
    const dots = [inX, outX];
    for (let i = 0; i < dots.length; i += 1) {
      ctx.beginPath();
      ctx.arc(dots[i], handleY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = theme.bgPanel;
      ctx.fill();
      ctx.strokeStyle = theme.accentBlue;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

function drawOverlaps(
  ctx: CanvasRenderingContext2D,
  overlaps: readonly OverlapRegion[],
  view: TimelineView,
  theme: ThemeColors
): void {
  const y = RULER_HEIGHT + TRACK_PADDING_Y + CLIP_HEADER_HEIGHT;
  const h = Math.max(50, view.height - RULER_HEIGHT - TRACK_PADDING_Y * 2 - CLIP_HEADER_HEIGHT);

  for (let i = 0; i < overlaps.length; i += 1) {
    const ov = overlaps[i];
    const x1 = timeToX(ov.startS, view);
    const x2 = timeToX(ov.endS, view);
    const w = x2 - x1;
    if (w < 2 || x2 < 0 || x1 > view.width) continue;

    ctx.save();
    ctx.fillStyle = theme.isDark
      ? "rgba(0, 122, 255, 0.18)"
      : "rgba(0, 122, 255, 0.14)";
    ctx.fillRect(x1, y, w, h);

    // Equal-power X-curves
    ctx.strokeStyle = theme.accentBlue;
    ctx.lineWidth = 1.5;

    // Outgoing cos curve
    ctx.beginPath();
    ctx.moveTo(x1, y + 2);
    ctx.quadraticCurveTo(x1 + w * 0.62, y + 2, x2, y + h - 2);
    ctx.stroke();

    // Incoming sin curve
    ctx.beginPath();
    ctx.moveTo(x1, y + h - 2);
    ctx.quadraticCurveTo(x1 + w * 0.38, y + 2, x2, y + 2);
    ctx.stroke();

    ctx.restore();
  }
}

function drawPlayhead(
  ctx: CanvasRenderingContext2D,
  playheadS: number,
  view: TimelineView,
  theme: ThemeColors
): void {
  const x = Math.round(timeToX(playheadS, view)) + 0.5;
  if (x < -12 || x > view.width + 12) return;

  ctx.save();
  // Vertical stem
  ctx.strokeStyle = theme.accentBlue;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, RULER_HEIGHT - 8);
  ctx.lineTo(x, view.height);
  ctx.stroke();

  // Rounded scrubber head
  ctx.fillStyle = theme.accentBlue;
  ctx.beginPath();
  ctx.moveTo(x - 6, 4);
  ctx.lineTo(x + 6, 4);
  ctx.quadraticCurveTo(x + 7, 4, x + 7, 6);
  ctx.lineTo(x + 7, 15);
  ctx.lineTo(x, 22);
  ctx.lineTo(x - 7, 15);
  ctx.lineTo(x - 7, 6);
  ctx.quadraticCurveTo(x - 7, 4, x - 6, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function renderTimelineCanvas(params: TimelineRenderParams): void {
  const { ctx, canvas, clips, selectedIds, sourcesMap, view, playheadS, tool, hoverX, hoverClipId, snapGuideS } = params;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const targetW = Math.max(1, Math.floor(view.width * dpr));
  const targetH = Math.max(1, Math.floor(view.height * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);

  const theme = resolveTheme(canvas);

  // Track lane background
  ctx.fillStyle = theme.bgApp;
  ctx.fillRect(0, 0, view.width, view.height);

  // Subtle lane guides
  const laneY = RULER_HEIGHT + TRACK_PADDING_Y;
  const laneH = Math.max(72, view.height - RULER_HEIGHT - TRACK_PADDING_Y * 2);
  ctx.fillStyle = theme.isDark ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.02)";
  ctx.fillRect(0, laneY, view.width, laneH);

  drawRuler(ctx, view, theme);

  const selectedSet = new Set(selectedIds);
  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i];
    drawClip(
      ctx,
      clip,
      sourcesMap.get(clip.sourceId),
      view,
      theme,
      selectedSet.has(clip.id),
      clip.id === hoverClipId
    );
  }

  const overlaps = computeOverlaps(clips);
  drawOverlaps(ctx, overlaps, view, theme);

  // Magnet snap guide line (subtle glowing Apple Blue hairline)
  if (snapGuideS !== null) {
    const sx = Math.round(timeToX(snapGuideS, view)) + 0.5;
    if (sx >= 0 && sx <= view.width) {
      ctx.save();
      ctx.strokeStyle = "rgba(0, 122, 255, 0.35)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(sx, RULER_HEIGHT);
      ctx.lineTo(sx, view.height);
      ctx.stroke();

      ctx.strokeStyle = theme.accentBlue;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, RULER_HEIGHT);
      ctx.lineTo(sx, view.height);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Blade tool hover preview line
  if (tool === "blade" && hoverX !== null && hoverX >= 0 && hoverX <= view.width) {
    const bx = Math.round(hoverX) + 0.5;
    ctx.save();
    ctx.strokeStyle = theme.accentRed;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(bx, RULER_HEIGHT);
    ctx.lineTo(bx, view.height);
    ctx.stroke();
    ctx.restore();
  }

  drawPlayhead(ctx, playheadS, view, theme);
  ctx.restore();
}
