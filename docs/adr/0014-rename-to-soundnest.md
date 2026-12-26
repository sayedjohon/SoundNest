# ADR 0014: Rename the Project to SoundNest

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The project was called `sfx-search`, a description rather than a name. It needed a name that can
stand on its own as the product, the Python package and the CLI.

## Decision

The project is **SoundNest** (display name). Identifiers use the lowercase `soundnest`:

| Surface | Name |
|---|---|
| Python package, import path, CLI command | `soundnest` (was `sfxsearch`) |
| Environment variables | `SOUNDNEST_CONFIG`, `SOUNDNEST_WEB_DIST` |
| npm package | `soundnest-web` |
| GitHub repository | `sayedjohon/soundnest` |
| Browser `localStorage` keys, drag-and-drop MIME types | `soundnest_*`, `application/x-soundnest-*` |

Unchanged on purpose: `SfxStore` and other `sfx` identifiers (they name the sound-effects domain,
not the app) and the `sfx-search-*` CSS classes of the search box.

## Consequences

- Accepted ADRs 0002, 0004, 0008, 0012 and 0013 keep the old name in their text. ADRs are
  append-only; read `sfx-search` there as SoundNest and `sfxsearch` as `soundnest`.
- Existing installs: the CLI command, environment variables and import path change, so scripts and
  MCP client configs that call `sfxsearch` or set `SFXSEARCH_*` must be updated, and `uv sync`
  reinstalls the package under its new name.
- The renamed `localStorage` keys start empty, so a browser's saved query history, last filters
  and density setting reset once.
