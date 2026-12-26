// Export/import payload for all app data: the watchlist, the current ticker,
// and every per-ticker trade journal. The file's top-level keys mirror the
// localStorage keys they came from ("ticker", "watchlist", "trades:TICKER"),
// so an import maps straight back. Pure (no DOM/localStorage) so it can be
// unit-tested without the UI.

export const APP_ID = 'trading';

// `items` maps localStorage key -> stored string. Trade journals are parsed
// into arrays so the exported file stays readable; everything else is kept
// verbatim.
export function buildExport(items) {
  const data = { app: APP_ID, version: 1, exportedAt: new Date().toISOString() };
  for (const [k, v] of Object.entries(items)) {
    data[k] = k.startsWith('trades:') ? JSON.parse(v) : v;
  }
  return data;
}

// A trade journal row computePortfolio can safely consume — a malformed row
// would crash the trade view, and the file is user-supplied.
function isTrade(t) {
  return (
    t !== null && typeof t === 'object' &&
    typeof t.id === 'string' &&
    (t.side === 'Buy' || t.side === 'Sell') &&
    Number.isFinite(t.qty) && t.qty > 0 &&
    Number.isFinite(t.price) && t.price > 0 &&
    typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date) &&
    (t.from == null || typeof t.from === 'string')
  );
}

// Parses an export file into localStorage-ready key -> string pairs.
// Unknown keys (e.g. from a future version) are skipped.
// Throws Error with a readable message on anything that isn't a valid export.
export function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('not valid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.app !== APP_ID) {
    throw new Error('not a trading export file');
  }
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'ticker' || k === 'watchlist') {
      if (typeof v !== 'string') throw new Error(`${k} must be a string`);
      out[k] = v;
    } else if (k.startsWith('trades:')) {
      if (!/^trades:\S+$/.test(k)) throw new Error(`bad trades key: ${k}`);
      if (!Array.isArray(v)) throw new Error(`${k} must be an array`);
      if (!v.every(isTrade)) throw new Error(`${k} contains an invalid trade`);
      out[k] = JSON.stringify(v);
    }
  }
  return out;
}