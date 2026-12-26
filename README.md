# Value Trading App

Personal local value-trading tool: screener with value scores (0–100) plus
candlestick charts with SMA50/200, RSI and MACD. Yahoo Finance is the data
source; everything runs locally in one self-contained desktop app (Tauri).

## Dev

```sh
npm install
npm run tauri dev
```

## Test

```sh
cd src-tauri && cargo test   # value_score rules (Python port)
npm test                     # frontend indicators
```

## Build

```sh
npm run tauri build
```

## Layout

- `src/` — Svelte frontend; talks to the backend via Tauri `invoke`
- `src-tauri/src/server.rs` — Yahoo client, value_score, Tauri commands