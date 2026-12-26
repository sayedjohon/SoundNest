import React, { useState } from "react";
import { Crosshair, Play, RotateCcw } from "lucide-react";
import { formatDuration } from "../../../formatTime";
import type { ChainModule } from "../model";

function num(p: Record<string, unknown>, key: string, fallback: number): number {
  const v = p[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

interface ReverbTailCardProps {
  module: ChainModule;
  sampleRate: number;
  cropStartSamples: number;
  cropEndSamples: number;
  getPlayheadSample: () => number;
  onChange: (params: Record<string, unknown>, key: string) => void;
  onPreviewFrom: (localSample: number) => void;
}

export const ReverbTailCard: React.FC<ReverbTailCardProps> = ({
  module,
  sampleRate,
  cropStartSamples,
  cropEndSamples,
  getPlayheadSample,
  onChange,
  onPreviewFrom,
}) => {
  const p = module.params;
  const mode = (p.mode === "full_clip" ? "full_clip" : "end_tail") as "end_tail" | "full_clip";
  const tailS = num(p, "tail_s", 1.2);
  const extraS = num(p, "extra_s", 3.5);
  const roomPct = num(p, "room_size_pct", 72);
  const decayS = num(p, "decay_s", 3.2);
  const dampingPct = num(p, "damping_pct", 45);
  const wetDb = num(p, "wet_db", -10);
  const seamMs = num(p, "seam_ms", 150);

  const [notice, setNotice] = useState<string | null>(null);

  const sr = Math.max(1, sampleRate);
  const regionLenS = Math.max(0.05, (cropEndSamples - cropStartSamples) / sr);
  const effectiveTailS = Math.min(tailS, regionLenS);
  const tailStartS = Math.max(0, regionLenS - effectiveTailS);
  const absTailStartS = cropStartSamples / sr + tailStartS;

  const set = (key: string, value: unknown) => {
    setNotice(null);
    onChange({ ...p, [key]: value }, key);
  };

  const handleSetFromPlayhead = () => {
    const localCursor = Math.max(0, Math.min(cropEndSamples - cropStartSamples, getPlayheadSample()));
    const distFromEndS = (cropEndSamples - cropStartSamples - localCursor) / sr;
    if (distFromEndS <= 0.05) {
      setNotice("Playhead is at the very end — move it slightly earlier and try again.");
      return;
    }
    const clamped = Math.max(0.05, Math.min(10.0, Number(distFromEndS.toFixed(2))));
    if (distFromEndS > 10.0) {
      setNotice("Echo slice capped at 10s max. For the whole clip, pick Full clip.");
    } else {
      setNotice(`Echo set to start at ${formatDuration((cropStartSamples + localCursor) / sr)}.`);
    }
    onChange({ ...p, mode: "end_tail", tail_s: clamped }, "tail_s");
  };

  const handleEndOfClip = () => {
    setNotice("Reset to classic end-clip echo (last 1.2s).");
    onChange({ ...p, mode: "end_tail", tail_s: 1.2, extra_s: 3.5 }, "tail_s");
  };

  const handlePreviewTail = () => {
    if (mode === "full_clip") {
      onPreviewFrom(0);
      return;
    }
    const preRollFrames = Math.round(0.9 * sr);
    const startFrame = Math.max(0, Math.round(tailStartS * sr) - preRollFrames);
    onPreviewFrom(startFrame);
  };

  return (
    <div className="sfx-reverb-card">
      <div className="sfx-reverb-top">
        <div className="sfx-reverb-status">
          {mode === "end_tail" ? (
            <>
              <span className="sfx-reverb-badge">Echo starts at {formatDuration(absTailStartS)}</span>
              <span className="sfx-reverb-hint">
                {notice ?? "Move the playhead where you want echo to begin, then click Set from Playhead."}
              </span>
            </>
          ) : (
            <>
              <span className="sfx-reverb-badge">Full clip reverb + {extraS.toFixed(1)}s tail</span>
              <span className="sfx-reverb-hint">
                {notice ?? "Smooth room ambience plays across the whole clip and rings out past the end."}
              </span>
            </>
          )}
        </div>

        <div className="sfx-reverb-actions">
          <button
            type="button"
            className="sfx-reverb-btn primary"
            title="Start the reverb tail right at the current playhead position"
            onClick={handleSetFromPlayhead}
          >
            <Crosshair size={13} />
            Set from Playhead
          </button>
          <button
            type="button"
            className="sfx-reverb-btn"
            title="Reset to the last 1.2 seconds of the clip"
            onClick={handleEndOfClip}
          >
            <RotateCcw size={12} />
            End of Clip
          </button>
          <button
            type="button"
            className="sfx-reverb-btn preview"
            title="Jump right before the reverb starts and listen immediately"
            onClick={handlePreviewTail}
          >
            <Play size={12} />
            Preview Tail
          </button>
        </div>
      </div>

      <div className="sfx-reverb-grid">
        <label className="sfx-reverb-ctrl">
          <span>Mode</span>
          <div className="sfx-reverb-seg" role="group" aria-label="Reverb mode">
            <button
              type="button"
              className={mode === "end_tail" ? "active" : ""}
              onClick={() => set("mode", "end_tail")}
            >
              End tail
            </button>
            <button
              type="button"
              className={mode === "full_clip" ? "active" : ""}
              onClick={() => set("mode", "full_clip")}
            >
              Full clip
            </button>
          </div>
        </label>

        {mode === "end_tail" && (
          <label className="sfx-reverb-ctrl">
            <span>
              Tail slice <b>{tailS.toFixed(2)}s</b>
            </span>
            <input
              type="range"
              min={0.05}
              max={10}
              step={0.05}
              value={tailS}
              onChange={(e) => set("tail_s", Number(e.target.value))}
            />
          </label>
        )}

        <label className="sfx-reverb-ctrl">
          <span>
            Runway <b>{extraS.toFixed(1)}s</b>
          </span>
          <input
            type="range"
            min={0.3}
            max={12}
            step={0.1}
            value={extraS}
            onChange={(e) => set("extra_s", Number(e.target.value))}
          />
        </label>

        <label className="sfx-reverb-ctrl">
          <span>
            Room size <b>{Math.round(roomPct)}%</b>
          </span>
          <input
            type="range"
            min={10}
            max={100}
            step={1}
            value={roomPct}
            onChange={(e) => set("room_size_pct", Number(e.target.value))}
          />
        </label>

        <label className="sfx-reverb-ctrl">
          <span>
            Decay <b>{decayS.toFixed(1)}s</b>
          </span>
          <input
            type="range"
            min={0.2}
            max={10}
            step={0.1}
            value={decayS}
            onChange={(e) => set("decay_s", Number(e.target.value))}
          />
        </label>

        <label className="sfx-reverb-ctrl">
          <span>
            Warmth <b>{Math.round(dampingPct)}%</b>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={dampingPct}
            onChange={(e) => set("damping_pct", Number(e.target.value))}
          />
        </label>

        <label className="sfx-reverb-ctrl">
          <span>
            Echo level <b>{wetDb > 0 ? `+${wetDb.toFixed(1)}` : wetDb.toFixed(1)} dB</b>
          </span>
          <input
            type="range"
            min={-30}
            max={6}
            step={0.5}
            value={wetDb}
            onChange={(e) => set("wet_db", Number(e.target.value))}
          />
        </label>

        {mode === "end_tail" && (
          <label className="sfx-reverb-ctrl">
            <span>
              Crossfade <b>{Math.round(seamMs)} ms</b>
            </span>
            <input
              type="range"
              min={0}
              max={1000}
              step={5}
              value={seamMs}
              onChange={(e) => set("seam_ms", Number(e.target.value))}
            />
          </label>
        )}
      </div>
    </div>
  );
};
