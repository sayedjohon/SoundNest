"""Resumable parallel backfill runner for the audio_musical companion table."""

from __future__ import annotations

import argparse
import logging
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

from .config import load_config
from .decode import decode_audio_pcm
from .ffmpeg import AUTO
from .musical import ANALYZER_VERSION, extract_musical_features
from .store import MusicalRecord, SfxStore

logger = logging.getLogger(__name__)

MUSICAL_SAMPLE_RATE = 22050


def _analyze_one(
    row: dict[str, Any],
    ffmpeg_bin: str = AUTO,
) -> tuple[str, MusicalRecord | None, str | None]:
    file_id = str(row["file_id"])
    path = str(row["path"])
    try:
        from .musical_tags import apply_explicit_hints_to_record

        samples = decode_audio_pcm(path, ffmpeg_bin=ffmpeg_bin, target_sr=MUSICAL_SAMPLE_RATE)
        features = extract_musical_features(samples, MUSICAL_SAMPLE_RATE)
        rec = MusicalRecord.from_features(file_id, features)
        apply_explicit_hints_to_record(rec, path, row.get("tags_json"))
        return file_id, rec, None
    except Exception as exc:
        logger.warning("Musical backfill failed for %s (%s): %s", path, file_id, exc)
        return file_id, None, str(exc)


def run_backfill(
    store: SfxStore,
    *,
    limit: int | None = None,
    file_ids: Sequence[str] | None = None,
    force: bool = False,
    workers: int = 2,
    batch_size: int = 25,
    ffmpeg_bin: str = AUTO,
    progress_cb: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Backfill audio_musical for ok files without touching files, chunks, or user_data."""
    t0 = time.perf_counter()
    rows = store.list_ok_file_rows(limit=limit, file_ids=file_ids)
    total_candidates = len(rows)

    overridden = store.list_overridden_musical_file_ids()
    if not force:
        already_done = store.list_musical_file_ids(min_version=ANALYZER_VERSION)
        skip_ids = already_done | overridden
    else:
        skip_ids = overridden
    pending_rows = [r for r in rows if r["file_id"] not in skip_ids]

    skipped = total_candidates - len(pending_rows)
    to_analyze = len(pending_rows)
    analyzed_ok = 0
    errors = 0
    batch: list[MusicalRecord] = []
    safe_workers = max(1, int(workers))
    safe_batch = max(1, int(batch_size))

    def _emit() -> None:
        if progress_cb is None:
            return
        elapsed = max(1e-6, time.perf_counter() - t0)
        done = analyzed_ok + errors
        try:
            progress_cb(
                {
                    "total_candidates": total_candidates,
                    "skipped_already_analyzed": skipped,
                    "to_analyze": to_analyze,
                    "analyzed_ok": analyzed_ok,
                    "errors": errors,
                    "done": done,
                    "elapsed_seconds": round(elapsed, 2),
                    "files_per_sec": round(done / elapsed, 2),
                }
            )
        except Exception:
            pass

    if to_analyze > 0:
        with ThreadPoolExecutor(max_workers=safe_workers) as pool:
            futures = [pool.submit(_analyze_one, row, ffmpeg_bin) for row in pending_rows]
            for fut in as_completed(futures):
                _file_id, record, err = fut.result()
                if record is not None and err is None:
                    batch.append(record)
                    analyzed_ok += 1
                    if len(batch) >= safe_batch:
                        store.upsert_musical(batch)
                        batch.clear()
                else:
                    errors += 1
                _emit()

        if batch:
            store.upsert_musical(batch)
            batch.clear()

    elapsed = max(1e-6, time.perf_counter() - t0)
    done = analyzed_ok + errors
    return {
        "total_candidates": total_candidates,
        "skipped_already_analyzed": skipped,
        "to_analyze": to_analyze,
        "analyzed_ok": analyzed_ok,
        "errors": errors,
        "elapsed_seconds": round(elapsed, 2),
        "files_per_sec": round(done / elapsed, 2),
        "stats": store.musical_stats(),
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Backfill SoundNest's audio_musical companion table."
    )
    parser.add_argument("--config", default=None, help="Path to config.toml")
    parser.add_argument("--limit", type=int, default=None, help="Max files to inspect")
    parser.add_argument("--workers", type=int, default=2, help="Parallel worker threads")
    parser.add_argument("--batch-size", type=int, default=25, help="Rows per LanceDB upsert batch")
    parser.add_argument(
        "--force", action="store_true", help="Re-analyze files even if already at current version"
    )
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = load_config(args.config, required=True)
    store = SfxStore(cfg.db_dir)

    def _log_progress(info: dict[str, Any]) -> None:
        done = info["done"]
        total = info["to_analyze"]
        if done == total or done % 25 == 0:
            logger.info(
                "Backfill progress: %d/%d (ok=%d, errors=%d, %.2f files/s)",
                done,
                total,
                info["analyzed_ok"],
                info["errors"],
                info["files_per_sec"],
            )

    summary = run_backfill(
        store,
        limit=args.limit,
        force=args.force,
        workers=args.workers,
        batch_size=args.batch_size,
        ffmpeg_bin=cfg.paths.ffmpeg,
        progress_cb=_log_progress,
    )
    logger.info("Backfill complete: %s", summary)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
