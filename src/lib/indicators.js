// Port of the Python indicators (pandas ewm with adjust=False: the first
// value seeds the series, then y = alpha*x + (1-alpha)*prev).

export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

// Rate of change: fractional return over the trailing n bars (momentum
// factor); null during warm-up.
export function roc(close, n) {
  const out = new Array(close.length).fill(null);
  for (let i = n; i < close.length; i++) out[i] = close[i] / close[i - n] - 1;
  return out;
}

function ewm(values, alpha) {
  const out = [];
  let prev = null;
  for (const v of values) {
    prev = prev === null ? v : alpha * v + (1 - alpha) * prev;
    out.push(prev);
  }
  return out;
}

export function rsi(close, n = 14) {
  const alpha = 1 / n;
  const out = new Array(close.length).fill(null);
  let up = null;
  let dn = null;
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    const gain = Math.max(d, 0);
    const loss = Math.max(-d, 0);
    up = up === null ? gain : alpha * gain + (1 - alpha) * up;
    dn = dn === null ? loss : alpha * loss + (1 - alpha) * dn;
    out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
  }
  return out;
}

// Bollinger bands: middle = SMA(n), edges at middle ± k*std (population stddev
// of the trailing n closes).
export function bollinger(close, n = 20, k = 2) {
  const middle = sma(close, n);
  const upper = [];
  const lower = [];
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < close.length; i++) {
    sum += close[i];
    sumSq += close[i] * close[i];
    if (i >= n) {
      sum -= close[i - n];
      sumSq -= close[i - n] * close[i - n];
    }
    if (i >= n - 1) {
      const mid = sum / n;
      const sd = Math.sqrt(Math.max(0, sumSq / n - mid * mid));
      upper.push(mid + k * sd);
      lower.push(mid - k * sd);
    } else {
      upper.push(null);
      lower.push(null);
    }
  }
  return { middle, upper, lower };
}

export function macd(close, fast = 12, slow = 26, sig = 9) {
  const emaFast = ewm(close, 2 / (fast + 1));
  const emaSlow = ewm(close, 2 / (slow + 1));
  const line = emaFast.map((v, i) => v - emaSlow[i]);
  const signal = ewm(line, 2 / (sig + 1));
  return { line, signal, hist: line.map((v, i) => v - signal[i]) };
}

// Moving average crossover signal per bar: +1 golden cross (SMA50 crosses
// above SMA200), -1 dead cross (crosses below), 0 otherwise. Bars whose
// previous relationship is unknown (warm-up) never signal.
export function maCrosses(s50, s200) {
  const out = new Array(s50.length).fill(0);
  for (let i = 1; i < s50.length; i++) {
    const a = s50[i - 1];
    const b = s200[i - 1];
    if (a == null || b == null || s50[i] == null || s200[i] == null) continue;
    if (s50[i] > s200[i] && a <= b) out[i] = 1;
    else if (s50[i] < s200[i] && a >= b) out[i] = -1;
  }
  return out;
}

// ADX (Wilder): trend strength 0-100, direction ignored. True range and
// directional moves are smoothed like ewm (alpha = 1/n, first value seeds);
// DX compares the smoothed +DM/-DM, and ADX smooths DX. >25 marks a strong
// trend. null during warm-up (bar 0 has no previous close).
export function adx(highs, lows, closes, n = 14) {
  const tr = [];
  const up = [];
  const dn = [];
  for (let i = 1; i < closes.length; i++) {
    tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
    const u = highs[i] - highs[i - 1];
    const d = lows[i - 1] - lows[i];
    up.push(u > 0 && u > d ? u : 0);
    dn.push(d > 0 && d > u ? d : 0);
  }
  const atr = ewm(tr, 1 / n);
  const apdm = ewm(up, 1 / n);
  const amdm = ewm(dn, 1 / n);
  const dx = atr.map((t, i) => (t === 0 || apdm[i] + amdm[i] === 0 ? 0 : (100 * Math.abs(apdm[i] - amdm[i])) / (apdm[i] + amdm[i])));
  const adxV = ewm(dx, 1 / n);
  const out = new Array(closes.length).fill(null);
  for (let i = 0; i < adxV.length; i++) out[i + 1] = adxV[i];
  return out;
}

// Consecutive up-bar streak ending at each bar: how many bars in a row closed
// above the previous close. 0 when the bar itself is not up (flat breaks it).
export function upStreaks(closes) {
  const out = new Array(closes.length).fill(0);
  for (let i = 1; i < closes.length; i++) {
    out[i] = closes[i] > closes[i - 1] ? out[i - 1] + 1 : 0;
  }
  return out;
}

// Higher highs & higher lows structure: over the trailing n bars the window's
// high and low both sit above the prior n-bar window's — rising swings.
// false during warm-up (needs 2n bars) and whenever the range is not rising.
export function hhHl(highs, lows, n = 20) {
  const out = new Array(highs.length).fill(false);
  for (let i = 2 * n - 1; i < highs.length; i++) {
    const hi = Math.max(...highs.slice(i - n + 1, i + 1));
    const lo = Math.min(...lows.slice(i - n + 1, i + 1));
    const ph = Math.max(...highs.slice(i - 2 * n + 1, i - n + 1));
    const pl = Math.min(...lows.slice(i - 2 * n + 1, i - n + 1));
    out[i] = hi > ph && lo > pl;
  }
  return out;
}

// On-Balance Volume: running total of volume signed by the day's direction.
export function obv(closes, volumes) {
  const out = [];
  let prev = 0;
  for (let i = 0; i < closes.length; i++) {
    if (i > 0) prev += Math.sign(closes[i] - closes[i - 1]) * (volumes[i] ?? 0);
    out.push(prev);
  }
  return out;
}

// Volume spike on an up day with OBV rising — accumulation. Spike: close above
// the previous close on volume >= 1.5x the trailing 20-bar average.
export function volSpikes(closes, volumes) {
  const o = obv(closes, volumes);
  const avgV = sma(volumes.map((v) => v ?? 0), 20);
  return closes.map((c, i) => {
    const v = volumes[i];
    return v != null && avgV[i] > 0 && c > closes[i - 1] && v >= 1.5 * avgV[i] && o[i] > o[i - 1];
  });
}

// Volume confirmation of breakout: close clears the highest high of the
// previous 20 bars (resistance) on volume above the trailing 20-bar average.
// The current bar is excluded from resistance so a fresh high can't block itself.
export function volBreakouts(closes, highs, volumes) {
  const avgV = sma(volumes.map((v) => v ?? 0), 20);
  return closes.map((c, i) => {
    if (i < 20) return false;
    const v = volumes[i];
    return c > Math.max(...highs.slice(i - 20, i)) && v != null && avgV[i] > 0 && v > avgV[i];
  });
}

// Value signal by confluence of the three drawn indicators. Undervalued:
// price stretched below its short-term trend (SMA50) while RSI is oversold
// and MACD momentum is negative. Overvalued: stretched above the long-term
// trend (SMA200) while RSI is overbought and momentum is positive.
// Returns signed strength: magnitude = trend gap from the anchor + how far
// RSI sits past its threshold; sign = side (+ undervalued, - overvalued).
// `minGap`: minimum fractional stretch from the anchor before the confluence
// fires — hourly bars move in fractions of a percent, so a small dip below
// the MA used to flag every minor move; 0 means any touch counts.
export function valueSignals(closes, s50, s200, rsiV, hist, minGap = 0) {
  return closes.map((c, i) => {
    const fast = s50[i];
    const slow = s200[i];
    const r = rsiV[i];
    const h = hist[i];
    if (fast == null || slow == null || r == null || h == null) return 0;
    if (c < fast && (fast - c) / fast >= minGap && r < 30 && h < 0) return (fast - c) / fast + (30 - r) / 30;
    if (c > slow && (c - slow) / slow >= minGap && r > 70 && h > 0) return -((c - slow) / slow + (r - 70) / 30);
    return 0;
  });
}

// Per bar: index of the most recent overvalued signal strictly before it
// (-1 when there is none) — the anchor for "how far since the last ▼".
export function prevOvervalued(sig) {
  const out = new Array(sig.length).fill(-1);
  let last = -1;
  for (let i = 0; i < sig.length; i++) {
    out[i] = last;
    if (sig[i] < 0) last = i;
  }
  return out;
}

// Most recent signal bar within [since, ...] (unix seconds): {side, t,
// strength}, or null when nothing signaled inside the window.
export function recentSignal(closes, times, since) {
  const sig = valueSignals(closes, sma(closes, 50), sma(closes, 200), rsi(closes), macd(closes).hist);
  for (let i = sig.length - 1; i >= 0; i--) {
    if (sig[i] !== 0 && times[i] >= since) {
      return { side: sig[i] > 0 ? 'under' : 'over', t: times[i], strength: sig[i] };
    }
  }
  return null;
}

// Aggregate daily candles into weekly (ISO week, Monday start), biweekly
// (14-day windows anchored at the first candle) or monthly buckets: first
// open, max high, min low, last close. Candles must be sorted.
export function resample(candles, freq) {
  const base = candles.length ? candles[0].t : 0;
  const key =
    freq === 'weekly'
      ? (t) => {
          const d = new Date(t * 1000);
          d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
          return d.toISOString().slice(0, 10);
        }
      : freq === 'biweekly'
        ? (t) => Math.floor((t - base) / 1209600) // 14-day windows from the first candle
        : (t) => new Date(t * 1000).toISOString().slice(0, 7);
  const out = [];
  let cur = null;
  candles.forEach((c, i) => {
    const k = key(c.t);
    if (!cur || cur.k !== k) {
      cur = { k, t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v ?? 0 };
      out.push(cur);
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
      cur.v += c.v ?? 0;
    }
    // index of the last daily bar in the bucket, for overlay alignment
    cur.i = i;
  });
  return out;
}

// Heikin Ashi: smoothed bars — close is the mean of the source OHLC, open is
// the mean of the previous HA open/close; high/low still cover the real wicks.
export function heikinAshi(candles) {
  const out = [];
  let prevO = null;
  let prevC = null;
  for (const c of candles) {
    const close = (c.o + c.h + c.l + c.c) / 4;
    const open = prevO === null ? (c.o + c.c) / 2 : (prevO + prevC) / 2;
    out.push({ t: c.t, v: c.v ?? 0, o: open, c: close, h: Math.max(c.h, open, close), l: Math.min(c.l, open, close) });
    prevO = open;
    prevC = close;
  }
  return out;
}

// Renko bricks on a fixed box: box = pct * mean close. Each brick spans exactly
// one box; a brick carries the time of the source bar that completed it and the
// volume of every source bar folded into it. Up bricks open at the bottom,
// down bricks at the top. Bars inside a box produce no brick.
export function renko(candles, pct = 0.01) {
  if (!candles.length) return [];
  const box = (pct * candles.reduce((s, c) => s + c.c, 0)) / candles.length;
  if (!(box > 0)) return [];
  const out = [];
  let base = Math.round(candles[0].c / box) * box; // top edge of the starting level
  let vol = 0;
  for (const c of candles) {
    vol += c.v ?? 0;
    while (c.c >= base + box || c.c <= base - box) {
      const up = c.c >= base + box;
      const lo = up ? base : base - box;
      const hi = lo + box;
      out.push({ t: c.t, v: vol, o: up ? lo : hi, c: up ? hi : lo, h: hi, l: lo });
      base += up ? box : -box;
      vol = 0;
    }
  }
  return out;
}

// Kagi: close-based lines. A down phase extends while closes make new lows and
// reverses up once a close clears the previous yang high; mirrored for up
// phases. One bar per source candle keeps the time axis true to the candles:
// each bar spans the current segment's open to its running extreme, so every
// unit of time carries a segment and slow phases read wide, quick ones narrow.
export function kagi(candles) {
  const out = [];
  if (!candles.length) return out;
  let dir = -1; // current phase: -1 down (yin), +1 up (yang)
  let high = candles[0].c; // yang reference high
  let low = candles[0].c; // yin reference low
  let open = candles[0].c; // start of the current segment
  let ext = candles[0].c; // current extreme of the segment
  for (const c of candles) {
    const p = c.c;
    if (dir === -1) {
      if (p < low) {
        ext = p;
        low = p;
      } else if (p > high) {
        dir = 1;
        open = ext; // new yang starts at the yin pivot
        ext = p;
        high = p;
      }
    } else {
      if (p > high) {
        ext = p;
        high = p;
      } else if (p < low) {
        dir = -1;
        open = ext; // new yin starts at the yang pivot
        ext = p;
        low = p;
      }
    }
    out.push({ t: c.t, v: c.v ?? 0, o: open, c: ext, h: Math.max(open, ext), l: Math.min(open, ext) });
  }
  return out;
}

// What happened after each signal: forward return over the next `horizon`
// bars. A win is the signal's direction playing out (undervalued -> rose,
// overvalued -> fell). Signals too close to the end are excluded.
export function backtest(closes, signals, side, horizon = 20) {
  let count = 0;
  let sum = 0;
  let wins = 0;
  signals.forEach((s, i) => {
    if (Math.sign(s) !== side || i + horizon >= closes.length) return;
    const r = closes[i + horizon] / closes[i] - 1;
    count++;
    sum += r;
    if (side === 1 ? r > 0 : r < 0) wins++;
  });
  return { count, avg: count ? sum / count : null, wins };
}