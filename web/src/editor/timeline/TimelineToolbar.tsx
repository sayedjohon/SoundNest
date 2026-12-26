/**
 * Apple-styled toolbar and selected-clip inspector strip for SoundNest Audio Timeline.
 */

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  FolderOpen,
  Magnet,
  Maximize2,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  Send,
  SkipBack,
  SplitSquareHorizontal,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  MAX_GAIN_DB,
  MIN_GAIN_DB,
  TimelineClip,
  TimelineSourceClip,
  TimelineTool,
  clipDuration,
  formatTimecode,
} from "./timelineModel";

export interface TimelineToolbarProps {
  isPlaying: boolean;
  playheadS: number;
  totalDurationS: number;
  tool: TimelineTool;
  snapEnabled: boolean;
  zeroCrossingSnap: boolean;
  rippleEnabled: boolean;
  defaultCrossfadeMs: number;
  canUndo: boolean;
  canRedo: boolean;
  hasClips: boolean;
  isExporting: boolean;
  selectedClip: TimelineClip | null;
  selectedCount: number;
  availableClips: readonly TimelineSourceClip[];
  onTogglePlay: () => void;
  onJumpStart: () => void;
  onSelectTool: (tool: TimelineTool) => void;
  onSplitAtPlayhead: () => void;
  onToggleSnap: () => void;
  onToggleZeroCrossing: () => void;
  onToggleRipple: () => void;
  onChangeCrossfadeMs: (ms: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onAddAvailableClip: (clip: TimelineSourceClip) => void;
  onPickLocalFile: () => void;
  onSendToStudio: () => void;
  onClose?: () => void;
  onChangeSelectedGain: (gainDb: number) => void;
  onToggleSelectedMute: () => void;
  onDeleteSelected: (forceRipple?: boolean) => void;
}

const CROSSFADE_OPTIONS: readonly number[] = [8, 15, 30, 50] as const;

export const TimelineToolbar: React.FC<TimelineToolbarProps> = ({
  isPlaying,
  playheadS,
  totalDurationS,
  tool,
  snapEnabled,
  zeroCrossingSnap,
  rippleEnabled,
  defaultCrossfadeMs,
  canUndo,
  canRedo,
  hasClips,
  isExporting,
  selectedClip,
  selectedCount,
  availableClips,
  onTogglePlay,
  onJumpStart,
  onSelectTool,
  onSplitAtPlayhead,
  onToggleSnap,
  onToggleZeroCrossing,
  onToggleRipple,
  onChangeCrossfadeMs,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onAddAvailableClip,
  onPickLocalFile,
  onSendToStudio,
  onClose,
  onChangeSelectedGain,
  onToggleSelectedMute,
  onDeleteSelected,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  return (
    <div className="sfx-tl-header">
      <div className="sfx-tl-toolbar">
        {/* Transport */}
        <div className="sfx-tl-group">
          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-icon"
            onClick={onJumpStart}
            disabled={!hasClips}
            title="Jump to Start (Home)"
            aria-label="Jump to Start"
          >
            <SkipBack size={15} />
          </button>
          <button
            type="button"
            className={`sfx-tl-btn sfx-tl-btn-icon ${isPlaying ? "sfx-tl-active" : ""}`}
            onClick={onTogglePlay}
            disabled={!hasClips}
            title="Play / Pause (Space)"
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <div className="sfx-tl-timecode" title="Playhead / Total Duration">
            <span className="sfx-tl-time-now">{formatTimecode(playheadS)}</span>
            <span className="sfx-tl-time-sep">/</span>
            <span className="sfx-tl-time-total">{formatTimecode(totalDurationS)}</span>
          </div>
        </div>

        <div className="sfx-tl-divider" />

        {/* Edit Tools */}
        <div className="sfx-tl-group sfx-tl-segmented" role="group" aria-label="Editing Tools">
          <button
            type="button"
            className={`sfx-tl-btn ${tool === "select" ? "sfx-tl-active" : ""}`}
            onClick={() => onSelectTool("select")}
            title="Select & Move Tool (V)"
          >
            <MousePointer2 size={14} />
            <span>Select</span>
          </button>
          <button
            type="button"
            className={`sfx-tl-btn ${tool === "blade" ? "sfx-tl-active-danger" : ""}`}
            onClick={() => onSelectTool("blade")}
            title="Blade / Split Tool (B or C)"
          >
            <Scissors size={14} />
            <span>Blade</span>
          </button>
        </div>

        <button
          type="button"
          className="sfx-tl-btn"
          onClick={onSplitAtPlayhead}
          disabled={!hasClips}
          title="Split Clip at Playhead (Cmd/Ctrl + B)"
        >
          <SplitSquareHorizontal size={14} />
          <span>Split</span>
        </button>

        <div className="sfx-tl-divider" />

        {/* Snap, Ripple & Micro-Crossfade */}
        <div className="sfx-tl-group">
          <button
            type="button"
            className={`sfx-tl-btn ${snapEnabled ? "sfx-tl-active" : ""}`}
            onClick={onToggleSnap}
            title="Magnet / Snap ON/OFF (N) — Hold Alt while dragging to bypass"
            aria-pressed={snapEnabled}
          >
            <Magnet size={14} />
            <span>Snap</span>
          </button>
          <button
            type="button"
            className={`sfx-tl-btn ${rippleEnabled ? "sfx-tl-active" : ""}`}
            onClick={onToggleRipple}
            title="Ripple Delete Mode ON/OFF (R)"
            aria-pressed={rippleEnabled}
          >
            <ArrowLeftRight size={14} />
            <span>Ripple</span>
          </button>
          <label className="sfx-tl-select-wrap" title="Automatic cut crossfade smoothing">
            <span className="sfx-tl-select-label">Fade</span>
            <select
              className="sfx-tl-select"
              value={defaultCrossfadeMs}
              onChange={(e) => onChangeCrossfadeMs(Number(e.target.value))}
              aria-label="Cut crossfade milliseconds"
            >
              {CROSSFADE_OPTIONS.map((ms) => (
                <option key={ms} value={ms}>
                  {ms}ms
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="sfx-tl-divider" />

        {/* Undo / Redo & Zoom */}
        <div className="sfx-tl-group">
          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-icon"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Cmd/Ctrl + Z)"
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-icon"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Cmd/Ctrl + Shift + Z)"
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-icon"
            onClick={onZoomOut}
            title="Zoom Out (-)"
            aria-label="Zoom Out"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-icon"
            onClick={onZoomIn}
            title="Zoom In (+)"
            aria-label="Zoom In"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-icon"
            onClick={onZoomFit}
            disabled={!hasClips}
            title="Fit Entire Timeline (F)"
            aria-label="Fit Timeline"
          >
            <Maximize2 size={14} />
          </button>
        </div>

        <div className="sfx-tl-spacer" />

        {/* Add Clip & Send to Studio */}
        <div className="sfx-tl-group">
          <div className="sfx-tl-dropdown" ref={menuRef}>
            <button
              type="button"
              className="sfx-tl-btn"
              onClick={() => setMenuOpen((prev) => !prev)}
              title="Add clip from open Studio tabs or disk"
            >
              <Plus size={14} />
              <span>Add Clip</span>
            </button>
            {menuOpen && (
              <div className="sfx-tl-menu" role="menu">
                <button
                  type="button"
                  className="sfx-tl-menu-item sfx-tl-menu-primary"
                  onClick={() => {
                    setMenuOpen(false);
                    onPickLocalFile();
                  }}
                >
                  <FolderOpen size={14} />
                  <span>Import Audio File...</span>
                </button>
                {availableClips.length > 0 && (
                  <>
                    <div className="sfx-tl-menu-heading">Open Studio Tabs</div>
                    {availableClips.map((clip) => (
                      <button
                        key={clip.id}
                        type="button"
                        className="sfx-tl-menu-item"
                        onClick={() => {
                          setMenuOpen(false);
                          onAddAvailableClip(clip);
                        }}
                      >
                        <span className="sfx-tl-menu-name">{clip.name}</span>
                        <span className="sfx-tl-menu-dur">
                          {formatTimecode(clip.durationS, false)}
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className="sfx-tl-btn sfx-tl-btn-primary"
            onClick={onSendToStudio}
            disabled={!hasClips || isExporting}
            title="Render stitched timeline and open in Studio Edit"
          >
            <Send size={14} />
            <span>{isExporting ? "Rendering..." : "Send to Studio"}</span>
          </button>

          {onClose && (
            <button
              type="button"
              className="sfx-tl-btn sfx-tl-btn-icon"
              onClick={onClose}
              title="Close Timeline"
              aria-label="Close Timeline"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Selected Clip Inspector Strip */}
      {selectedClip && (
        <div className="sfx-tl-inspector">
          <div className="sfx-tl-inspector-name">
            <span
              className="sfx-tl-color-dot"
              style={{ backgroundColor: selectedClip.color }}
            />
            <strong>{selectedClip.name}</strong>
            <span className="sfx-tl-inspector-meta">
              {selectedCount > 1
                ? `${selectedCount} clips selected`
                : `${formatTimecode(clipDuration(selectedClip))} • Start ${formatTimecode(selectedClip.trackStartS)}`}
            </span>
          </div>

          <div className="sfx-tl-inspector-controls">
            <label className="sfx-tl-gain-wrap" title="Per-clip volume trim">
              <span className="sfx-tl-inspector-label">Gain</span>
              <input
                type="range"
                className="sfx-tl-slider"
                min={MIN_GAIN_DB}
                max={MAX_GAIN_DB}
                step={0.5}
                value={selectedClip.gainDb}
                onChange={(e) => onChangeSelectedGain(Number(e.target.value))}
              />
              <span className="sfx-tl-gain-val">
                {selectedClip.gainDb > 0 ? "+" : ""}
                {selectedClip.gainDb.toFixed(1)} dB
              </span>
            </label>

            <button
              type="button"
              className={`sfx-tl-btn sfx-tl-btn-sm ${selectedClip.muted ? "sfx-tl-active-danger" : ""}`}
              onClick={onToggleSelectedMute}
              title="Mute / Unmute selected clip"
            >
              {selectedClip.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
              <span>{selectedClip.muted ? "Muted" : "Mute"}</span>
            </button>

            <button
              type="button"
              className={`sfx-tl-btn sfx-tl-btn-sm ${zeroCrossingSnap ? "sfx-tl-active" : ""}`}
              onClick={onToggleZeroCrossing}
              title="Snap blade cuts to nearest audio zero-crossing to eliminate clicks"
            >
              <span>Zero-Cross</span>
            </button>

            <button
              type="button"
              className="sfx-tl-btn sfx-tl-btn-sm sfx-tl-btn-danger"
              onClick={() => onDeleteSelected(true)}
              title="Ripple Delete selected clip (Shift+Del)"
            >
              <Trash2 size={13} />
              <span>Ripple Cut</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
