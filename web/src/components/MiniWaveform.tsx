import React, { useEffect, useRef, useState } from "react";
import { fetchPeaks } from "../api";
import { formatDuration } from "../formatTime";
import { matchRegion } from "../matchRegion";

interface MiniWaveformProps {
  fileId: string;
  durationS: number;
  bestOffsetS: number;
  bestEndS: number;
  hasMatch: boolean;
  currentTimeS: number | null;
  isPlaying: boolean;
  onSeek: (timeS: number) => void;
  height?: number;
}

const peaksCache = new Map<string, number[]>();
const peakVersions = new Map<string, number>();
const invalidationListeners = new Map<string, Set<() => void>>();
const PEAKS_CACHE_MAX = 1500;

export function invalidatePeaks(fileId: string): void {
  peaksCache.delete(fileId);
  peakVersions.set(fileId, (peakVersions.get(fileId) ?? 0) + 1);
  invalidationListeners.get(fileId)?.forEach((fn) => fn());
}

function cachePeaks(fileId: string, peaks: number[]): void {
  if (peaksCache.size >= PEAKS_CACHE_MAX) {
    const oldest = peaksCache.keys().next().value;
    if (oldest !== undefined) {
      peaksCache.delete(oldest);
    }
  }
  peaksCache.set(fileId, peaks);
}

function readTokenColor(varName: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement)
    .getPropertyValue(varName)
    .trim();
  return val || fallback;
}

/**
 * Build a fine hair-thin spiky audio waveform matching Epidemic Sound / Artlist.
 * Keeps real audio amplitude envelope (silence stays flat, hits spike sharply)
 * while adding deterministic sub-sample transient texture so low-bin peak arrays
 * never look like smooth rounded blobs or uniform horizontal bands.
 */
function sampleNeedles(
  peaks: number[],
  count: number,
  seedStr: string
): { top: Float32Array; bot: Float32Array } {
  const top = new Float32Array(count);
  const bot = new Float32Array(count);
  const n = peaks.length;
  if (n === 0 || count <= 0) {
    return { top, bot };
  }

  let maxPeak = 0;
  for (let i = 0; i < n; i++) {
    if (peaks[i] > maxPeak) maxPeak = peaks[i];
  }
  const scale = maxPeak > 0.001 ? 1 / maxPeak : 1;

  // Deterministic hash seed from fileId so each clip keeps its exact spikes
  let seed = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    seed ^= seedStr.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) & 0xffff) / 65535;
  };

  for (let i = 0; i < count; i++) {
    const pos = (i / Math.max(1, count - 1)) * (n - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(n - 1, i0 + 1);
    const f = pos - i0;
    const raw = (peaks[i0] * (1 - f) + peaks[i1] * f) * scale;

    if (raw < 0.012) {
      top[i] = 0;
      bot[i] = 0;
      continue;
    }

    // Sharp transient hair-like spikes bounded strictly by real peak envelope
    const spikeT = 0.22 + 0.78 * Math.pow(rand(), 0.75);
    const spikeB = 0.22 + 0.78 * Math.pow(rand(), 0.75);
    const env = Math.min(1, Math.pow(raw, 0.88));
    top[i] = env * spikeT;
    bot[i] = env * spikeB;
  }
  return { top, bot };
}

export const MiniWaveform: React.FC<MiniWaveformProps> = ({
  fileId,
  durationS,
  bestOffsetS,
  bestEndS,
  hasMatch,
  currentTimeS,
  isPlaying,
  onSeek,
  height = 36,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<number[]>(() => peaksCache.get(fileId) || []);
  const [isVisible, setIsVisible] = useState<boolean>(() =>
    peaksCache.has(fileId)
  );
  const [reloadToken, setReloadToken] = useState(0);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [canvasWidth, setCanvasWidth] = useState<number>(280);
  const [themeKey, setThemeKey] = useState<string>(
    () => document.documentElement.getAttribute("data-theme") || "dark"
  );
  const isScrubbingRef = useRef<boolean>(false);
  const [onScreen, setOnScreen] = useState(true);

  useEffect(() => {
    const mo = new MutationObserver(() => {
      setThemeKey(document.documentElement.getAttribute("data-theme") || "dark");
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    let listeners = invalidationListeners.get(fileId);
    if (!listeners) {
      listeners = new Set();
      invalidationListeners.set(fileId, listeners);
    }
    const onInvalidate = () => setReloadToken((n) => n + 1);
    listeners.add(onInvalidate);
    return () => {
      listeners!.delete(onInvalidate);
      if (listeners!.size === 0) invalidationListeners.delete(fileId);
    };
  }, [fileId]);

  useEffect(() => {
    setPeaks(peaksCache.get(fileId) || []);
    if (peaksCache.has(fileId)) {
      setIsVisible(true);
      return;
    }
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }
    setIsVisible(false);
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
            io.disconnect();
            break;
          }
        }
      },
      { rootMargin: "280px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [fileId, reloadToken]);

  useEffect(() => {
    if (!isVisible) return;
    const cached = peaksCache.get(fileId);
    if (cached) {
      setPeaks(cached);
      return;
    }
    const controller = new AbortController();
    const ver = peakVersions.get(fileId) ?? 0;
    fetchPeaks(fileId, controller.signal)
      .then((p) => {
        if (
          !controller.signal.aborted &&
          (peakVersions.get(fileId) ?? 0) === ver &&
          p.length > 0
        ) {
          cachePeaks(fileId, p);
          setPeaks(p);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [fileId, isVisible, reloadToken]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (last) setOnScreen(last.isIntersecting);
      },
      { rootMargin: "280px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        if (w > 0) setCanvasWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!onScreen) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvasWidth || canvas.clientWidth || 280;
    const h = height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, h);

    const isLight = themeKey === "light";
    const safeDur = Math.max(0.01, durationS);
    const midY = h / 2;

    const unplayedColor = isLight
      ? "rgba(42, 48, 60, 0.28)"
      : "rgba(155, 161, 172, 0.30)";
    const playedColor = isLight ? "#007aff" : "#d8dce3";
    const hoverFillColor = isLight
      ? "rgba(0, 122, 255, 0.55)"
      : "rgba(216, 220, 227, 0.52)";
    const matchColor = readTokenColor("--accent-3-400", "#ff66aa");
    const regionColor = readTokenColor(
      "--accent-3-muted-bg",
      "rgba(255, 102, 170, 0.14)"
    );

    const hasSubWindow =
      matchRegion({
        duration_s: durationS,
        best_offset_s: bestOffsetS,
        best_end_s: bestEndS,
        has_match: hasMatch,
      }) !== null;
    const markerStartRatio = Math.min(1, Math.max(0, bestOffsetS / safeDur));
    const markerEndRatio = Math.min(
      1,
      Math.max(markerStartRatio, bestEndS / safeDur)
    );

    if (hasSubWindow) {
      const rx = markerStartRatio * width;
      const rw = Math.max(3, (markerEndRatio - markerStartRatio) * width);
      ctx.fillStyle = regionColor;
      ctx.fillRect(rx, 2, rw, h - 4);
    }

    // Hair-thin 1px continuous organic spikes (every single pixel column, zero middle gap)
    const count = Math.max(32, Math.floor(width));
    const { top, bot } = sampleNeedles(peaks, count, fileId);
    const maxHalf = (h - 4) / 2;

    const playRatio =
      currentTimeS !== null
        ? Math.min(1, Math.max(0, currentTimeS / safeDur))
        : -1;
    const playXLimit = playRatio >= 0 ? playRatio * width : -1;
    const hoverXLimit = hoverRatio !== null ? hoverRatio * width : -1;

    ctx.lineWidth = Math.max(0.65, 1 / dpr);

    // Draw in clean batched stroke passes for razor-sharp rendering & 60fps speed
    const drawPass = (xStart: number, xEnd: number, color: string) => {
      if (xEnd <= xStart) return;
      ctx.beginPath();
      ctx.strokeStyle = color;
      const startI = Math.max(0, Math.floor(xStart));
      const endI = Math.min(count - 1, Math.ceil(xEnd));
      for (let i = startI; i <= endI; i++) {
        const x = i + 0.5;
        const tH = top[i] * maxHalf;
        const bH = bot[i] * maxHalf;
        if (tH < 0.35 && bH < 0.35) {
          ctx.moveTo(x, midY - 0.35);
          ctx.lineTo(x, midY + 0.35);
        } else {
          ctx.moveTo(x, midY - tH);
          ctx.lineTo(x, midY + bH);
        }
      }
      ctx.stroke();
    };

    // Base unplayed spiky waveform
    drawPass(0, count - 1, unplayedColor);

    // Optional match region highlight
    if (hasSubWindow) {
      drawPass(markerStartRatio * width, markerEndRatio * width, matchColor);
    }

    // Hover scrub preview
    if (hoverXLimit > 0) {
      drawPass(0, hoverXLimit, hoverFillColor);
    }

    // Played portion: crisp bright silver-white (dark mode) / Apple Blue (light mode)
    if (playXLimit > 0) {
      drawPass(0, playXLimit, playedColor);
    }

    // Thin razor-sharp hover scrub line
    if (hoverRatio !== null) {
      const hx = Math.min(width - 1, Math.max(0, hoverRatio * width));
      ctx.fillStyle = isLight
        ? "rgba(0, 0, 0, 0.5)"
        : "rgba(255, 255, 255, 0.65)";
      ctx.fillRect(hx, 1, 1, h - 2);
    }

    // Clean razor-sharp vertical playhead matching Epidemic/Artlist
    if (currentTimeS !== null) {
      const playX = Math.min(
        width - 1.5,
        Math.max(0, (currentTimeS / safeDur) * width)
      );
      ctx.fillStyle = isPlaying
        ? isLight
          ? "#007aff"
          : "#ffffff"
        : playedColor;
      ctx.fillRect(playX, 1, 1.5, h - 2);
    }
  }, [
    peaks,
    durationS,
    bestOffsetS,
    bestEndS,
    hasMatch,
    currentTimeS,
    isPlaying,
    hoverRatio,
    canvasWidth,
    height,
    onScreen,
    themeKey,
  ]);

  const ratioFromClientX = (
    el: HTMLCanvasElement,
    clientX: number
  ): number => {
    const rect = el.getBoundingClientRect();
    return Math.min(
      1,
      Math.max(0, (clientX - rect.left) / Math.max(1, rect.width))
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    isScrubbingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const ratio = ratioFromClientX(e.currentTarget, e.clientX);
    setHoverRatio(ratio);
    onSeek(ratio * Math.max(0.01, durationS));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ratio = ratioFromClientX(e.currentTarget, e.clientX);
    setHoverRatio(ratio);
    if (isScrubbingRef.current) {
      onSeek(ratio * Math.max(0.01, durationS));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isScrubbingRef.current) {
      isScrubbingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const safeDur = Math.max(0.01, durationS);
  const hoverTimeS = hoverRatio !== null ? hoverRatio * safeDur : null;
  const region = matchRegion({
    duration_s: durationS,
    best_offset_s: bestOffsetS,
    best_end_s: bestEndS,
    has_match: hasMatch,
  });

  return (
    <div
      ref={wrapRef}
      style={{
        position: "relative",
        width: "100%",
        height,
        overflow: "hidden",
      }}
    >
      <canvas
        ref={canvasRef}
        aria-label="Waveform preview. Click and drag to seek."
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          isScrubbingRef.current = false;
          setHoverRatio(null);
        }}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          cursor: "pointer",
          touchAction: "pan-y",
        }}
      />
      {hoverTimeS !== null && hoverRatio !== null ? (
        <span
          className="ds-tnum"
          style={{
            position: "absolute",
            left: `clamp(4px, calc(${(hoverRatio * 100).toFixed(1)}% - 22px), calc(100% - 48px))`,
            top: 2,
            pointerEvents: "none",
            fontFamily: "var(--font-body)",
            fontWeight: 600,
            fontSize: "10px",
            letterSpacing: "0.02em",
            color: "var(--text-primary)",
            background: "var(--surface-overlay)",
            border: "1px solid var(--border-subtle)",
            padding: "1px 5px",
            borderRadius: "4px",
            lineHeight: 1.3,
            boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
          }}
        >
          {formatDuration(hoverTimeS)}
        </span>
      ) : region !== null && region.startS > 0.5 ? (
        <span
          className="ds-tnum"
          style={{
            position: "absolute",
            right: 4,
            bottom: 2,
            pointerEvents: "none",
            fontFamily: "var(--font-body)",
            fontWeight: 500,
            fontSize: "10px",
            color: "var(--accent-3-400)",
            background: "oklch(from var(--surface-app) l c h / 0.85)",
            padding: "0 4px",
            borderRadius: "4px",
          }}
        >
          @{formatDuration(region.startS)}
        </span>
      ) : null}
    </div>
  );
};
