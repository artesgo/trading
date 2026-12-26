// Trade journal math: per-trade P/L and FIFO dividend attribution.
// Pure (no DOM/state) so it can be unit-tested without the UI.

// Walks trades in date order, interleaving dividends by ex-date. A sell's
// realized P/L is measured against the entry cost of the shares it actually
// consumed: a sell carrying `from` (started from a buy row via its Sell
// button) consumes that lot first, the rest oldest-first (FIFO). Buys show
// unrealized P/L against `currentPrice` for the shares of the lot still held
// after all trades — a sold lot contributes 0 and its P/L lives on the sell
// row. Dividends are attributed to the buy lots they were earned by (FIFO),
// so the per-trade `earned` sums to `divTotal`. Returns rows newest-first
// plus the dividend totals; each row carries `held` = shares of that lot
// still held after all trades (0 for sells / fully sold).
export function computePortfolio(trades, dividends, currentPrice) {
  const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date));
  const lots = new Map(); // trade id -> { qty, price, earned }, kept in date order
  for (const t of sorted) lots.set(t.id, { qty: 0, price: t.price, earned: 0 });
  let qty = 0; // shares held
  let di = 0;
  let divCount = 0;
  let divTotal = 0;
  const rows = [];

  const applyTrade = (t) => {
    if (t.side === 'Buy') {
      qty += t.qty;
      lots.get(t.id).qty += t.qty;
      rows.push({ t, lot: lots.get(t.id), basis: null, pl: null }); // buy pl is set at the end, from held
      return;
    }
    let rem = t.qty;
    let cost = 0; // entry cost of the shares this sell actually consumes
    const consume = (lot) => {
      const take = Math.min(lot.qty, rem);
      cost += lot.price * take;
      lot.qty -= take;
      rem -= take;
    };
    const from = t.from != null ? lots.get(t.from) : null;
    if (from != null && from.qty > 0) consume(from); // the buy row the Sell button was pressed on
    for (const lot of lots.values()) {
      if (rem <= 0) break;
      if (lot !== from) consume(lot);
    }
    qty -= t.qty;
    const basis = cost / t.qty;
    rows.push({ t, lot: lots.get(t.id), basis, pl: (t.price - basis) * t.qty });
  };

  for (const dv of dividends) {
    const d = new Date(dv.t * 1000).toISOString().slice(0, 10);
    // trades strictly before the ex-date count as held for it
    while (di < sorted.length && sorted[di].date < d) applyTrade(sorted[di++]);
    let held = 0;
    for (const lot of lots.values()) held += lot.qty;
    if (held > 0) {
      divCount++;
      divTotal += dv.a * held;
      for (const lot of lots.values()) lot.earned += dv.a * lot.qty;
    }
  }
  while (di < sorted.length) applyTrade(sorted[di++]);

  const out = rows.reverse().map((r) => ({
    t: r.t,
    pl: r.t.side === 'Buy' ? (currentPrice == null ? null : (currentPrice - r.t.price) * r.lot.qty) : r.pl,
    basis: r.basis,
    earned: r.lot.earned,
    held: r.lot.qty,
  }));
  return { rows: out, divCount, divTotal, qty }; // qty = shares still held after all trades
}

// Maps journal trades onto candle indices for chart markers: exact date match,
// else the last bar on or before the trade date (weekend/holiday entries land
// on the prior bar). Trades older than the first candle are skipped.
export function tradeMarks(trades, dates) {
  const out = [];
  for (const t of trades) {
    let i = dates.indexOf(t.date);
    if (i < 0) i = dates.findLastIndex((d) => d <= t.date);
    if (i >= 0) out.push({ i, t });
  }
  return out;
}

// Maps ex-dividend dates onto candle indices for chart markers: exact date
// match, else the last bar on or before the ex-date. Dates outside the candle
// range are skipped.
export function dividendMarks(dividends, dates) {
  const out = [];
  for (const d of dividends) {
    const date = new Date(d.t * 1000).toISOString().slice(0, 10);
    let i = dates.indexOf(date);
    if (i < 0) i = dates.findLastIndex((dt) => dt <= date);
    if (i >= 0) out.push({ i, a: d.a, date });
  }
  return out;
}

// Pairs each sell with the buy trades it consumes, using the journal's own
// matching rules (computePortfolio): the sell's `from` lot first, then
// oldest-first (FIFO). A sell can consume parts of several buys; sells with
// nothing left to consume produce no pair. Returns [{ sell, buys: [trade] }].
export function tradePairs(trades) {
  const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date));
  const lots = new Map(); // buy id -> { trade, qty }
  const pairs = [];
  for (const t of sorted) {
    if (t.side === 'Buy') {
      const lot = lots.get(t.id) ?? { trade: t, qty: 0 };
      lot.qty += t.qty;
      lots.set(t.id, lot);
      continue;
    }
    let rem = t.qty;
    const buys = [];
    const consume = (id) => {
      const lot = lots.get(id);
      const take = Math.min(lot?.qty ?? 0, rem);
      if (take > 0) {
        buys.push(lot.trade);
        lot.qty -= take;
        rem -= take;
      }
    };
    if (t.from != null) consume(t.from);
    for (const [id, lot] of lots) {
      if (rem <= 0) break;
      if (id !== t.from) consume(id);
    }
    if (buys.length) pairs.push({ sell: t, buys });
  }
  return pairs;
}