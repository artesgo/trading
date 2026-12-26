# Product

<!-- impeccable:product-schema 1 -->

## Platform

desktop (Tauri)

## Users

One primary user: the owner (Jinzo), on their own Windows machine, running a
personal daily value-trading tool. No shared or public audience.

## Product Purpose

Web replacement for the owner's old Tkinter desktop app. It combines a value
screener and technical charts in one local tool: find candidate stocks via
value scores, then study their charts and indicators in the same loop.

## Positioning

The owner's own value-scoring rules (a Python `value_score` ported verbatim to
Rust: weighted P/E, P/B, ROE, D/E) applied to Yahoo Finance data, fully local —
no cloud service, no account, and a neighboring hosted screener cannot copy the
personal rule set or the no-login local workflow.

## Operating Context

- Launched by double-clicking one self-contained exe; it opens a native desktop
  window.
- Dev mode: `npm run tauri dev` at the repo root (one command: Vite frontend +
  Rust backend).
- The UI is bundled into the app at build time; any UI change requires
  rebuilding.

## Capabilities and Constraints

- Screener table with value scores (0–100) computed in Rust from Yahoo Finance
  metrics; scoring rules pinned by tests in `src-tauri/src/server.rs` (must
  keep matching the original Python rules).
- Candlestick charts with SMA50/200, RSI, and MACD.
- Rust/Tauri backend (`src-tauri/src/server.rs`, IPC commands — no HTTP server),
  Svelte frontend (`src/`).
- Tests: `cargo test` in `src-tauri/`, `npm test` at the root.
- Hard constraints (user-confirmed): single self-contained exe, local-only
  (no cloud, no login), Yahoo Finance as the data source.

## Evidence on Hand

- `README.md` — build/run/test instructions and app history.
- `src-tauri/src/server.rs` — value_score implementation and Python-rule tests.
- `src/lib/Chart.svelte`, `src/lib/indicators.js` — chart and indicator code.
- No brand assets, logo, palette, or typography commitments exist; none
  invented here.

## Product Principles

- Screener and charts are one loop: neither is secondary; design serves the
  move from candidate to chart and back.
- Built for one person's daily workflow; skip multi-user onboarding, accounts,
  and settings that only a hosted service would need.
- Local-first and self-contained: never add cloud dependencies, servers, or
  logins to the shipped artifact.
- Yahoo Finance stays the data source; changing it is a user decision, not a
  design one.