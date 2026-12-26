#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/Volumes/Transecnd/projects/soundnest"
cd "$APP_DIR"

export UV_CACHE_DIR="$APP_DIR/.cache/uv"
export UV_PYTHON_INSTALL_DIR="$APP_DIR/.cache/python"
export HF_HOME="$APP_DIR/.cache/huggingface"
export npm_config_cache="$APP_DIR/.cache/npm"

mkdir -p "$UV_CACHE_DIR" "$UV_PYTHON_INSTALL_DIR" "$HF_HOME" "$npm_config_cache"

echo "[SoundNest] Starting server on http://127.0.0.1:8765 (all caches & DB on Transcend)..."
exec uv run soundnest serve "$@"
