// Mirrors value_score in src-tauri/src/server.rs — keep thresholds in sync.
// Each present metric earns good/mid/0 pts (Div caps at 50/25); the score is
// the mean over present metrics, so a metric's share of the score is pts / used.
export const SCORE_RULES = {
  pe: { good: (v) => v > 0 && v < 15, mid: (v) => v > 0 && v <= 25, max: 100 },
  pb: { good: (v) => v < 3, mid: (v) => v <= 5, max: 100 },
  roe: { good: (v) => v > 0.15, mid: (v) => v > 0.05, max: 100 },
  de: { good: (v) => v < 80, mid: (v) => v <= 150, max: 100 },
  margin: { good: (v) => v > 0.1, mid: (v) => v > 0.03, max: 100 },
  dy: { good: (v) => v > 0.02, mid: (v) => v > 0.005, max: 50 },
};

export function metricPoints(key, v) {
  if (v == null) return null;
  const r = SCORE_RULES[key];
  return r.good(v) ? r.max : r.mid(v) ? r.max / 2 : 0;
}