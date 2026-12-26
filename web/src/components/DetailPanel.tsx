import React, { useEffect, useRef, useState } from "react";
import { formatDuration } from "../formatTime";
import { useHostAccess } from "../hostAccess";
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  Heart,
  Music2,
  PanelRightClose,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
} from "lucide-react";
import {
  analyzeMusical,
  fetchFileDetail,
  getPitchShiftPlan,
  revealInExplorer,
  addUserTag,
  removeUserTag,
  setNote,
  updateMusical,
} from "../api";
import { FileDetail, MusicalFeatures, PitchShiftPlan, SearchHit } from "../types";
import { matchRegion } from "../matchRegion";
import { MiniWaveform } from "./MiniWaveform";

const STANDARD_KEYS = [
  "C major",
  "C# major",
  "D major",
  "Eb major",
  "E major",
  "F major",
  "F# major",
  "G major",
  "Ab major",
  "A major",
  "Bb major",
  "B major",
  "C minor",
  "C# minor",
  "D minor",
  "Eb minor",
  "E minor",
  "F minor",
  "F# minor",
  "G minor",
  "Ab minor",
  "A minor",
  "Bb minor",
  "B minor",
] as const;

interface DetailPanelProps {
  hit: SearchHit;
  isPlaying: boolean;
  currentTimeS: number | null;
  onTogglePlay: () => void;
  onSeek: (timeS: number) => void;
  onClose: () => void;
  onOpenEditor: () => void;
  onAddToTimeline?: () => void;
  onDownload: () => void;
  onFindSimilarFile: (fileId: string, filename?: string) => void;
  onToggleFavorite: () => void;
  onUserUpdated: (
    fileId: string,
    favorite: boolean,
    userTags: string[],
    note: string
  ) => void;
  onMusicalUpdated?: (fileId: string, musical: MusicalFeatures) => void;
  onFindCompatible?: (camelot: string) => void;
  onReportError?: (title: string, err?: unknown) => void;
}

export const DetailPanel: React.FC<DetailPanelProps> = ({
  hit,
  isPlaying,
  currentTimeS,
  onTogglePlay,
  onSeek,
  onClose,
  onOpenEditor,
  onAddToTimeline,
  onDownload,
  onFindSimilarFile,
  onToggleFavorite,
  onUserUpdated,
  onMusicalUpdated,
  onFindCompatible,
  onReportError,
}) => {
  const [detail, setDetail] = useState<FileDetail | null>(null);
  const [tagInput, setTagInput] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>(hit.note || "");
  const [copied, setCopied] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string>("");
  const [analyzingMusical, setAnalyzingMusical] = useState<boolean>(false);
  const [musicalError, setMusicalError] = useState<string>("");
  const [editingMusical, setEditingMusical] = useState<boolean>(false);
  const [editKey, setEditKey] = useState<string>("");
  const [editBpm, setEditBpm] = useState<string>("");
  const [savingMusical, setSavingMusical] = useState<boolean>(false);
  const [targetKey, setTargetKey] = useState<string>("");
  const [pitchPlan, setPitchPlan] = useState<PitchShiftPlan | null>(null);
  const [pitchError, setPitchError] = useState<string>("");
  const savedNoteRef = useRef<string>(hit.note || "");
  const noteDirtyRef = useRef<boolean>(false);
  const copiedTimerRef = useRef<number | null>(null);
  const currentFileIdRef = useRef<string>(hit.file_id);
  currentFileIdRef.current = hit.file_id;
  const tagBusyRef = useRef<boolean>(false);

  // A new file resets the inspector's inputs. A background refresh of the same file (new result
  // objects) must not, or a note being typed is lost.
  useEffect(() => {
    setDetail(null);
    setActionError("");
    setMusicalError("");
    setAnalyzingMusical(false);
    setEditingMusical(false);
    setEditKey("");
    setEditBpm("");
    setSavingMusical(false);
    setTargetKey("");
    setPitchPlan(null);
    setPitchError("");
    setCopied(false);
    setTagInput("");
    noteDirtyRef.current = false;
    savedNoteRef.current = hit.note || "";
    setNoteInput(hit.note || "");
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, [hit.file_id]);

  // The detail is fetched again when the file's own tags change (e.g. it was overwritten by a
  // save), compared by content because every refresh hands over new objects.
  const tagsKey = JSON.stringify(hit.tags ?? {});
  useEffect(() => {
    const controller = new AbortController();
    fetchFileDetail(hit.file_id, controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) {
          setDetail(d);
          savedNoteRef.current = d.note || "";
          if (!noteDirtyRef.current) {
            setNoteInput(d.note || "");
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDetail(null);
        }
      });
    return () => controller.abort();
  }, [hit.file_id, tagsKey]);

  useEffect(() => {
    if (!noteDirtyRef.current) {
      savedNoteRef.current = hit.note || "";
      setNoteInput(hit.note || "");
    }
  }, [hit.note]);

  const reportError = (err: unknown) => {
    setActionError(
      err instanceof Error
        ? err.message
        : typeof err === "string"
        ? err
        : "Action failed"
    );
  };

  const handleToggleFavorite = () => {
    onToggleFavorite();
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tagInput.trim();
    if (!clean || tagBusyRef.current) {
      return;
    }
    const fileId = hit.file_id;
    tagBusyRef.current = true;
    try {
      const updated = await addUserTag(fileId, clean);
      if (currentFileIdRef.current === fileId) {
        setTagInput("");
        setActionError("");
      }
      onUserUpdated(
        fileId,
        updated.favorite,
        updated.user_tags,
        updated.note
      );
    } catch (err) {
      if (currentFileIdRef.current === fileId) {
        reportError(err);
      }
    } finally {
      tagBusyRef.current = false;
    }
  };

  const handleRemoveTag = async (tagToRemove: string) => {
    if (tagBusyRef.current) {
      return;
    }
    const fileId = hit.file_id;
    tagBusyRef.current = true;
    try {
      const updated = await removeUserTag(fileId, tagToRemove);
      if (currentFileIdRef.current === fileId) {
        setActionError("");
      }
      onUserUpdated(
        fileId,
        updated.favorite,
        updated.user_tags,
        updated.note
      );
    } catch (err) {
      if (currentFileIdRef.current === fileId) {
        reportError(err);
      }
    } finally {
      tagBusyRef.current = false;
    }
  };

  const handleSaveNote = async () => {
    // The server trims the note, so surrounding spaces alone are no change.
    if (noteInput.trim() === savedNoteRef.current) {
      return;
    }
    const fileId = hit.file_id;
    const text = noteInput;
    try {
      const updated = await setNote(fileId, text);
      if (currentFileIdRef.current === fileId) {
        savedNoteRef.current = updated.note || "";
        setActionError("");
      }
      onUserUpdated(
        fileId,
        updated.favorite,
        updated.user_tags,
        updated.note
      );
    } catch (err) {
      if (currentFileIdRef.current === fileId) {
        reportError(err);
      }
    }
  };

  const { isLocal } = useHostAccess();

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(hit.path);
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      if (onReportError) {
        onReportError("Copy to clipboard failed", err);
      } else {
        reportError("Copy to clipboard failed");
      }
    }
  };

  const handleAnalyzeMusical = async () => {
    if (analyzingMusical) {
      return;
    }
    const fileId = hit.file_id;
    setAnalyzingMusical(true);
    setMusicalError("");
    try {
      const updated = await analyzeMusical(fileId);
      if (currentFileIdRef.current === fileId) {
        setDetail((prev) => (prev ? { ...prev, musical: updated } : prev));
        setEditingMusical(false);
      }
      onMusicalUpdated?.(fileId, updated);
    } catch (err) {
      if (currentFileIdRef.current === fileId) {
        setMusicalError(
          err instanceof Error ? err.message : "Musical analysis failed"
        );
      }
    } finally {
      if (currentFileIdRef.current === fileId) {
        setAnalyzingMusical(false);
      }
    }
  };

  const openEditMusical = () => {
    setMusicalError("");
    setEditKey(musical?.is_tonal && musical.key_name ? musical.key_name : "");
    setEditBpm(
      musical?.is_rhythmic && musical.bpm !== null
        ? String(Number(musical.bpm.toFixed(1)))
        : ""
    );
    setEditingMusical(true);
  };

  const handleSaveMusical = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingMusical) {
      return;
    }
    const trimmedBpm = editBpm.trim();
    let bpmVal: number | null = null;
    if (trimmedBpm !== "") {
      const parsed = Number(trimmedBpm);
      if (!Number.isFinite(parsed) || parsed < 20 || parsed > 300) {
        setMusicalError("BPM must be between 20 and 300.");
        return;
      }
      bpmVal = parsed;
    }
    const fileId = hit.file_id;
    setSavingMusical(true);
    setMusicalError("");
    try {
      const updated = await updateMusical(fileId, {
        key: editKey,
        is_tonal: editKey !== "",
        bpm: bpmVal,
        is_rhythmic: bpmVal !== null,
      });
      if (currentFileIdRef.current === fileId) {
        setDetail((prev) => (prev ? { ...prev, musical: updated } : prev));
        setEditingMusical(false);
      }
      onMusicalUpdated?.(fileId, updated);
    } catch (err) {
      if (currentFileIdRef.current === fileId) {
        setMusicalError(
          err instanceof Error ? err.message : "Could not save musical details"
        );
      }
    } finally {
      if (currentFileIdRef.current === fileId) {
        setSavingMusical(false);
      }
    }
  };

  const rawTags = detail?.tags || hit.tags || {};
  const musical = detail?.musical !== undefined ? detail.musical : hit.musical ?? null;
  const hasSection = matchRegion(hit) !== null;
  const tuningCents = musical?.tuning_cents ?? 0;
  const showTuningCents = musical !== null && Math.abs(tuningCents) >= 5;
  const bpmAltText =
    musical?.is_rhythmic && musical.bpm_alt_half != null
      ? `half ${Number(musical.bpm_alt_half).toFixed(1).replace(/\.0$/, "")}`
      : musical?.is_rhythmic && musical.bpm_alt_double != null
      ? `×2 ${Number(musical.bpm_alt_double).toFixed(1).replace(/\.0$/, "")}`
      : null;

  useEffect(() => {
    if (!targetKey || !musical?.is_tonal || !musical.key_name) {
      setPitchPlan(null);
      setPitchError("");
      return;
    }
    const controller = new AbortController();
    setPitchError("");
    getPitchShiftPlan(
      musical.key_name,
      targetKey,
      musical.tuning_cents ?? 0,
      musical.is_rhythmic ? musical.bpm : null,
      controller.signal
    )
      .then((plan) => {
        if (!controller.signal.aborted) {
          setPitchPlan(plan);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setPitchPlan(null);
          setPitchError(
            err instanceof Error ? err.message : "Could not calculate shift"
          );
        }
      });
    return () => controller.abort();
  }, [
    hit.file_id,
    targetKey,
    musical?.is_tonal,
    musical?.key_name,
    musical?.tuning_cents,
    musical?.is_rhythmic,
    musical?.bpm,
  ]);

  return (
    <aside className="sfx-inspector">
      <div className="ds-panel-head sfx-inspector-head">
        <div className="sfx-inspector-head-row">
          <div className="sfx-inspector-head-lead">
            <button
              type="button"
              onClick={onClose}
              className="sfx-panel-btn"
              aria-label="Collapse inspector"
              title="Collapse inspector"
            >
              <PanelRightClose size={16} />
            </button>
            <div className="sfx-inspector-file">
              <div className="sfx-inspector-filename" title={hit.filename}>
                {hit.filename}
              </div>
              <div className="sfx-inspector-filepath" title={hit.path}>
                {/* rtl on the box clips a deep folder at its start, keeping the nearest folders in
                    view; bdi keeps the path itself ltr */}
                <bdi dir="ltr">{hit.folder}</bdi>
              </div>
            </div>
          </div>
          <div className="sfx-inspector-head-actions">
            {isLocal && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    revealInExplorer(hit.file_id).catch((err) =>
                      onReportError
                        ? onReportError(
                            /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
                              ? "Show in Finder failed"
                              : "Show in Explorer failed",
                            err
                          )
                        : reportError(err)
                    )
                  }
                  className="sfx-icon-btn"
                  aria-label={/Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? "Show in Finder" : "Show in Explorer"}
                  title={/Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? "Show in Finder" : "Show in Explorer"}
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  type="button"
                  onClick={handleCopyPath}
                  className="sfx-icon-btn"
                  aria-label="Copy file path"
                  title={copied ? "Copied!" : "Copy full path"}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="ds-scroll-subtle" style={{ flex: 1 }}>
        {/* Unified Studio Waveform & Shared Transport */}
        <div className="sfx-inspector-section">
          <div className="sfx-audition-bay">
            <MiniWaveform
              key={hit.file_id}
              fileId={hit.file_id}
              durationS={hit.duration_s}
              bestOffsetS={hit.best_offset_s}
              hasMatch={hit.has_match}
              bestEndS={hit.best_end_s}
              currentTimeS={currentTimeS}
              isPlaying={isPlaying}
              height={80}
              onSeek={onSeek}
            />
            <div className="sfx-audition-transport">
              <button
                type="button"
                onClick={onTogglePlay}
                className="ds-btn ds-btn-secondary ds-btn-sm"
              >
                {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                {isPlaying ? "Pause" : "Play"}
              </button>
              <span className="sfx-audition-time ds-tnum">
                {currentTimeS !== null
                  ? `${formatDuration(currentTimeS)} / ${formatDuration(hit.duration_s)}`
                  : hasSection
                  ? `${formatDuration(hit.best_offset_s)} – ${formatDuration(hit.best_end_s)}`
                  : formatDuration(hit.duration_s)}
              </span>
            </div>
          </div>

          <div className="sfx-similar-actions">
            <button
              type="button"
              onClick={onOpenEditor}
              className="ds-btn ds-btn-primary"
              title="Edit in Studio (E)"
            >
              <Sliders size={14} />
              <span className="sfx-btn-label">Edit in Studio</span>
            </button>
            {onAddToTimeline && (
              <button
                type="button"
                onClick={onAddToTimeline}
                className="ds-btn ds-btn-secondary"
                title="Edit in Timeline for middle-cutting & joining clips"
              >
                <span className="sfx-btn-label">Edit in Timeline</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onFindSimilarFile(hit.file_id, hit.filename)}
              className="ds-btn ds-btn-secondary"
            >
              <Sparkles size={14} />
              <span className="sfx-btn-label">Find similar sounds</span>
            </button>
            <button
              type="button"
              onClick={onDownload}
              className="ds-btn ds-btn-secondary"
              title="Download this sound, choosing name and format"
            >
              <Download size={14} />
              <span className="sfx-btn-label">Download</span>
            </button>
          </div>
        </div>

        {/* 6-Cell Studio Parameter Readout Grid */}
        <div className="sfx-inspector-section">
          <div
            className="ds-panel-title"
            style={{ marginBottom: "var(--space-3)" }}
          >
            Specs
          </div>
          <div className="sfx-param-grid">
            <div className="sfx-param-cell">
              <span className="sfx-param-label">Duration</span>
              <span className="sfx-param-val ds-tnum">
                {formatDuration(hit.duration_s)}
              </span>
            </div>
            <div className="sfx-param-cell">
              <span className="sfx-param-label">Loudness</span>
              <span className="sfx-param-val">
                {hit.lufs_integrated !== null
                  ? `${hit.lufs_integrated.toFixed(1)} LUFS`
                  : "—"}
              </span>
            </div>
            <div className="sfx-param-cell">
              <span className="sfx-param-label">Peak</span>
              <span className="sfx-param-val">
                {hit.peak_dbfs.toFixed(1)} dBFS
              </span>
            </div>
            <div className="sfx-param-cell">
              <span className="sfx-param-label">Sample rate</span>
              <span className="sfx-param-val">
                {(hit.sample_rate / 1000).toFixed(1)} kHz
              </span>
            </div>
            <div className="sfx-param-cell">
              <span className="sfx-param-label">Channels</span>
              <span className="sfx-param-val">
                {hit.channels === 1
                  ? "Mono"
                  : hit.channels === 2
                  ? "Stereo"
                  : `${hit.channels} ch`}
              </span>
            </div>
            <div className="sfx-param-cell">
              <span className="sfx-param-label">Format</span>
              <span className="sfx-param-val">
                {hit.format.split("/")[0].toUpperCase()}
              </span>
            </div>
          </div>
        </div>

        {/* Musical Analysis */}
        <div className="sfx-inspector-section">
          <div className="sfx-musical-head">
            <div className="sfx-musical-head-title">
              <span className="ds-panel-title">Musical</span>
              {musical?.user_override && (
                <span className="sfx-musical-edited" title="Manually edited">
                  Edited
                </span>
              )}
            </div>
            <div className="sfx-musical-head-actions">
              {!editingMusical && (
                <button
                  type="button"
                  onClick={openEditMusical}
                  className="ds-btn ds-btn-ghost ds-btn-sm sfx-musical-reanalyze"
                  title="Edit key and BPM manually"
                >
                  <Pencil size={11} />
                  Edit
                </button>
              )}
              {musical && (
                <button
                  type="button"
                  onClick={() => void handleAnalyzeMusical()}
                  disabled={analyzingMusical || savingMusical}
                  className="ds-btn ds-btn-ghost ds-btn-sm sfx-musical-reanalyze"
                  title="Re-analyze key, BPM, and tonal balance"
                >
                  <RefreshCw
                    size={12}
                    className={analyzingMusical ? "sfx-spin" : undefined}
                  />
                  {analyzingMusical ? "Analyzing…" : "Re-analyze"}
                </button>
              )}
            </div>
          </div>

          {musicalError && (
            <div
              className="ds-input-error"
              style={{ marginBottom: "var(--space-2)" }}
            >
              {musicalError}
            </div>
          )}

          {editingMusical ? (
            <form
              className="sfx-musical-edit-form"
              onSubmit={(e) => void handleSaveMusical(e)}
            >
              <div className="sfx-musical-edit-row">
                <label className="sfx-param-label" htmlFor="sfx-edit-musical-key">
                  Key
                </label>
                <select
                  id="sfx-edit-musical-key"
                  className="sfx-musical-select"
                  value={editKey}
                  disabled={savingMusical}
                  onChange={(e) => setEditKey(e.target.value)}
                >
                  <option value="">Unpitched / SFX</option>
                  {STANDARD_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sfx-musical-edit-row">
                <label className="sfx-param-label" htmlFor="sfx-edit-musical-bpm">
                  BPM
                </label>
                <input
                  id="sfx-edit-musical-bpm"
                  type="number"
                  step="0.1"
                  min="20"
                  max="300"
                  placeholder="No beat"
                  className="sfx-musical-input ds-tnum"
                  value={editBpm}
                  disabled={savingMusical}
                  onChange={(e) => setEditBpm(e.target.value)}
                />
              </div>
              <div className="sfx-musical-edit-actions">
                <button
                  type="button"
                  className="ds-btn ds-btn-ghost ds-btn-sm"
                  disabled={savingMusical}
                  onClick={() => {
                    setEditingMusical(false);
                    setMusicalError("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="ds-btn ds-btn-primary ds-btn-sm"
                  disabled={savingMusical}
                >
                  {savingMusical ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ) : musical ? (
            <div className="sfx-musical-body">
              <div className="sfx-musical-pills">
                {musical.is_tonal && musical.key_name ? (
                  <span
                    className="sfx-musical-pill is-tonal"
                    title={
                      musical.relative_key
                        ? `Relative: ${musical.relative_key} · Confidence: ${Math.round(
                            musical.key_confidence * 100
                          )}%`
                        : `Confidence: ${Math.round(musical.key_confidence * 100)}%`
                    }
                  >
                    <Music2 size={12} />
                    <strong>{musical.key_name}</strong>
                    {musical.camelot && (
                      <span className="sfx-musical-camelot">{musical.camelot}</span>
                    )}
                    {musical.open_key && (
                      <span
                        className="sfx-musical-openkey"
                        title={`Open Key: ${musical.open_key}`}
                      >
                        {musical.open_key}
                      </span>
                    )}
                    {showTuningCents && (
                      <span
                        className="sfx-musical-cents ds-tnum"
                        title={`Tuning offset from A=440Hz: ${tuningCents > 0 ? "+" : ""}${Math.round(tuningCents)} cents`}
                      >
                        {tuningCents > 0 ? "+" : ""}
                        {Math.round(tuningCents)}¢
                      </span>
                    )}
                    <span className="sfx-musical-pct ds-tnum">
                      {Math.round(musical.key_confidence * 100)}%
                    </span>
                  </span>
                ) : (
                  <span
                    className="sfx-musical-pill is-muted"
                    title={`Tonality score: ${Math.round(
                      musical.tonality_score * 100
                    )}%`}
                  >
                    Unpitched / SFX
                  </span>
                )}

                {musical.is_rhythmic && musical.bpm !== null ? (
                  <span
                    className="sfx-musical-pill is-rhythmic ds-tnum"
                    title={`Tempo confidence: ${Math.round(
                      musical.bpm_confidence * 100
                    )}%`}
                  >
                    <strong>{Math.round(musical.bpm)} BPM</strong>
                    {bpmAltText && (
                      <span className="sfx-musical-bpm-alt">{bpmAltText}</span>
                    )}
                    <span className="sfx-musical-pct">
                      {Math.round(musical.bpm_confidence * 100)}%
                    </span>
                  </span>
                ) : (
                  <span className="sfx-musical-pill is-muted">
                    No steady beat
                  </span>
                )}
              </div>

              {musical.is_tonal && (musical.relative_key || (musical.camelot && onFindCompatible)) && (
                <div className="sfx-musical-meta-row">
                  {musical.relative_key ? (
                    <div className="sfx-musical-sub">
                      Relative key: <span>{musical.relative_key}</span>
                    </div>
                  ) : (
                    <span />
                  )}
                  {musical.camelot && onFindCompatible && (
                    <button
                      type="button"
                      className="sfx-musical-compat-btn"
                      onClick={() => onFindCompatible(musical.camelot!)}
                      title={`Search harmonically compatible clips (${musical.camelot})`}
                    >
                      Find compatible
                    </button>
                  )}
                </div>
              )}

              {musical.is_tonal && musical.key_name && (
                <div className="sfx-musical-shift">
                  <div className="sfx-musical-shift-row">
                    <label
                      className="sfx-param-label"
                      htmlFor="sfx-match-target-key"
                    >
                      Match to key
                    </label>
                    <select
                      id="sfx-match-target-key"
                      className="sfx-musical-select"
                      value={targetKey}
                      onChange={(e) => setTargetKey(e.target.value)}
                    >
                      <option value="">Select target…</option>
                      {STANDARD_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </div>
                  {pitchError && (
                    <div className="sfx-musical-shift-err">{pitchError}</div>
                  )}
                  {pitchPlan && (
                    <div
                      className="sfx-musical-shift-result ds-tnum"
                      title={pitchPlan.note || undefined}
                    >
                      <span className="sfx-musical-shift-val">
                        {pitchPlan.semitones > 0 ? "+" : ""}
                        {pitchPlan.semitones} st
                        {Math.round(pitchPlan.cents) !== 0
                          ? ` · ${pitchPlan.cents > 0 ? "+" : ""}${Math.round(pitchPlan.cents)}¢`
                          : ""}
                      </span>
                      {pitchPlan.varispeed_bpm !== null && (
                        <span className="sfx-musical-shift-bpm">
                          varispeed {Number(pitchPlan.varispeed_bpm).toFixed(1).replace(/\.0$/, "")} BPM
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="sfx-musical-grid">
                {musical.dominant_note && (
                  <div className="sfx-param-cell">
                    <span className="sfx-param-label">Dominant note</span>
                    <span className="sfx-param-val ds-tnum">
                      {musical.dominant_note}
                      {musical.dominant_hz !== null
                        ? ` · ${Math.round(musical.dominant_hz)} Hz`
                        : ""}
                    </span>
                  </div>
                )}
                {musical.brightness_hz !== null && (
                  <div className="sfx-param-cell">
                    <span className="sfx-param-label">Brightness</span>
                    <span className="sfx-param-val ds-tnum">
                      {musical.brightness_hz >= 1000
                        ? `${(musical.brightness_hz / 1000).toFixed(1)} kHz`
                        : `${Math.round(musical.brightness_hz)} Hz`}
                    </span>
                  </div>
                )}
              </div>

              {musical.harmonic_ratio !== null && (
                <div className="sfx-harmonic-wrap">
                  <div className="sfx-harmonic-labels ds-tnum">
                    <span>
                      Harmonic {Math.round(musical.harmonic_ratio * 100)}%
                    </span>
                    <span>
                      Percussive{" "}
                      {Math.round((1 - musical.harmonic_ratio) * 100)}%
                    </span>
                  </div>
                  <div className="sfx-harmonic-track">
                    <div
                      className="sfx-harmonic-fill"
                      style={{
                        width: `${Math.max(
                          0,
                          Math.min(100, musical.harmonic_ratio * 100)
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleAnalyzeMusical()}
              disabled={analyzingMusical}
              className="ds-btn ds-btn-secondary ds-btn-sm sfx-musical-analyze-btn"
            >
              {analyzingMusical ? (
                <span className="ds-spinner" style={{ width: 12, height: 12 }} />
              ) : (
                <Music2 size={13} />
              )}
              {analyzingMusical ? "Analyzing…" : "Analyze key & BPM"}
            </button>
          )}
        </div>

        {/* Curation */}
        {isLocal && (
          <div className="sfx-inspector-section">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "var(--space-3)",
              }}
            >
              <span className="ds-panel-title">Curation</span>
              <button
                type="button"
                onClick={handleToggleFavorite}
                className={`ds-btn ds-btn-sm ${
                  hit.favorite ? "ds-btn-danger" : "ds-btn-secondary"
                }`}
              >
                <Heart size={14} />
                {hit.favorite ? "Favorited" : "Favorite"}
              </button>
            </div>
            {actionError && (
              <div className="ds-input-error" style={{ marginBottom: "var(--space-2)" }}>
                {actionError}
              </div>
            )}

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--space-1)",
                marginBottom: "var(--space-3)",
              }}
            >
              {hit.user_tags.map((t) => (
                <span key={t} className="ds-badge ds-badge-accent">
                  {t}
                  <button
                    type="button"
                    aria-label={`Remove tag ${t}`}
                    onClick={() => handleRemoveTag(t)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "inherit",
                      marginLeft: 6,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            <form
              onSubmit={handleAddTag}
              style={{
                display: "flex",
                gap: "var(--space-2)",
                marginBottom: "var(--space-3)",
              }}
            >
              <div className="ds-input-box" style={{ flex: 1 }}>
                <input
                  type="text"
                  aria-label="Add tag"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  placeholder="Add tag"
                  className="ds-input"
                />
              </div>
              <button type="submit" className="ds-btn ds-btn-secondary">
                Add
              </button>
            </form>

            <div className="ds-input-field">
              <label className="ds-input-label" htmlFor="sfx-inspector-notes">
                Notes
              </label>
              <div
                className="ds-input-box"
                style={{
                  height: "auto",
                  padding: "var(--space-2) var(--space-3)",
                }}
              >
                <textarea
                  id="sfx-inspector-notes"
                  rows={2}
                  value={noteInput}
                  onChange={(e) => {
                    noteDirtyRef.current = true;
                    setNoteInput(e.target.value);
                  }}
                  onBlur={handleSaveNote}
                  placeholder="Add production note"
                  className="ds-input"
                  style={{ resize: "vertical" }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Embedded Tags */}
        <div className="sfx-inspector-section">
          <div
            className="ds-panel-title"
            style={{ marginBottom: "var(--space-3)" }}
          >
            Embedded metadata
          </div>
          {Object.keys(rawTags).length === 0 ? (
            <div
              style={{
                fontSize: "var(--font-size-xs)",
                color: "var(--text-tertiary)",
              }}
            >
              No embedded container or BWF/iXML tags.
            </div>
          ) : (
            Object.entries(rawTags).map(([k, v]) => (
              <div key={k} className="sfx-kv-row">
                <span className="sfx-kv-key">{k}</span>
                <span className="sfx-kv-val">{String(v)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
};
