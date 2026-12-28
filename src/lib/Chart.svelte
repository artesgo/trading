<script>
  import { adx, backtest, bollinger, heikinAshi, hhHl, kagi, macd, maCrosses, prevOvervalued, resample, renko, roc, rsi, sma, upStreaks, valueSignals, volBreakouts, volSpikes } from './indicators.js';
  import { dividendMarks, tradeMarks, tradePairs } from './portfolio.js';
  import { keyTarget, panWindow, remapWindow, zoomWindow } from './zoom.js';

  let { candles, tf = 'daily', trades = [], dividends = [], nextDiv = null } = $props();

  // Time machine: `cut` is the index of the last visible bar. Dragging the
  // swipe bar left hides everything after that date, as if it did not exist
  // yet; swipe right (or click the bar) brings it back.
  let cut = $state(null);
  // Kagi indexes 2-week sequences, not daily candles: the cut lands on a
  // bucket, so the slice hides whole sequences up to that bucket's last candle.
  let bucketEnds = $derived(resample(candles, 'biweekly').map((b) => b.i));
  let shown = $derived(
    cut == null ? candles : candles.slice(0, (barType === 'kagi' ? bucketEnds[Math.min(cut, bucketEnds.length - 1)] : cut) + 1)
  );

  // Bar type: standard candles, Heikin Ashi smoothing, Renko bricks, or Kagi
  // built from 2-week sequences — each kagi bar spans one fortnight.
  // Renko's box is a fixed 1% of the mean close.
  // shortcut: fixed-percent box, not volatility-adaptive; ATR sizing if bricks misfit.
  let barType = $state('candles');
  let src = $derived(
    barType === 'heikin' ? heikinAshi(shown) : barType === 'renko' ? renko(shown) : barType === 'kagi' ? kagi(resample(shown, 'biweekly')) : shown
  );

  const W = 1000;
  const H_PRICE = 340;
  const H_RSI = 110;
  const H_MACD = 130;
  const H_ROC = 110;
  const PADX = 10;
  const UP = '#26a26a';
  const DOWN = '#e04545';

  let closes = $derived(src.map((c) => c.c));
  let s50 = $derived(sma(closes, 50));
  let s200 = $derived(sma(closes, 200));
  let rsiV = $derived(rsi(closes));
  let macdOut = $derived(macd(closes));
  let bb = $derived(bollinger(closes));
  let mLine = $derived(macdOut.line);
  let mSig = $derived(macdOut.signal);
  let mHist = $derived(macdOut.hist);
  // Classic 12-month momentum: ~12 months of bars on each timeframe
  // (hourly: 252 trading days x 6.5 bars; 4h: 252 days x 2 bars).
  const ROC_N = { daily: 252, weekly: 52, monthly: 12, hourly: 1638, '4h': 504 };
  const ROC_COLOR = '#e5c07b';
  let rocV = $derived(roc(closes, ROC_N[tf]));
  // Trend quality (🕶️ in the tooltip): ADX strength, up-bar streak, HH/HL structure.
  const TREND_COLOR = '#56b6c2';
  const STREAK_UNIT = { daily: 'day', weekly: 'week', monthly: 'month', hourly: 'hour', '4h': '4h' };
  let adxV = $derived(adx(src.map((c) => c.h), src.map((c) => c.l), closes));
  let streak = $derived(upStreaks(closes));
  let hhHlV = $derived(hhHl(src.map((c) => c.h), src.map((c) => c.l)));
  // Intraday timeframes need a real stretch from the anchor MA before the
  // confluence fires, or every minor dip/rally flags a marker. Fraction of price.
  const SIG_GAP = { daily: 0, hourly: 0.01, '4h': 0.01, weekly: 0, monthly: 0 };
  let sig = $derived(valueSignals(closes, s50, s200, rsiV, mHist, SIG_GAP[tf]));
  let cross = $derived(maCrosses(s50, s200));
  let crossMarks = $derived(cross.flatMap((s, i) => (s === 0 ? [] : [{ i, s }])));
  let vols = $derived(src.map((c) => c.v ?? null));
  let spikes = $derived(volSpikes(closes, vols));
  let spikeMarks = $derived(spikes.flatMap((s, i) => (s ? [i] : [])));
  let breakouts = $derived(volBreakouts(closes, src.map((c) => c.h), vols));
  let breakoutMarks = $derived(breakouts.flatMap((s, i) => (s ? [i] : [])));
  let avgVol = $derived(sma(vols.map((v) => v ?? 0), 20));
  let prevOver = $derived(prevOvervalued(sig));
  let btUnder = $derived(backtest(closes, sig, 1));
  let btOver = $derived(backtest(closes, sig, -1));
  // marker geometry per signal bar, sized by strength; sqrt spreads out the
  // weak-strength band where most signals sit, so size differences read clearly
  let marks = $derived(
    sig.flatMap((s, i) =>
      s === 0 ? [] : [{ i, s, size: 11 + 20 * Math.sqrt(Math.min(1, Math.abs(s))) }]
    )
  );

  const pct = (v) => (v == null ? 'n/a' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

  // Close diff between bar i and the anchor bar, formatted for the tooltip.
  function anchorDelta(i) {
    const d = closes[i] - closes[anchor];
    return `${d >= 0 ? '+' : ''}${d.toFixed(2)} (${pct(d / closes[anchor])})`;
  }

  function extent(...series) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      for (const v of s) {
        if (v === null || Number.isNaN(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return [lo, hi];
  }

  let n = $derived(src.length);

  // Right-side buffer: empty room past the last bar for the anticipated
  // ex-dividend date. At least 2 weeks of bars, stretched to reach the date
  // when it falls further out.
  const BUFFER_MIN_DAYS = 14;
  let bufDays = $derived(
    nextDiv == null || n < 2 || nextDiv <= candles.at(-1).t ? 0 : Math.max(BUFFER_MIN_DAYS, (nextDiv - candles.at(-1).t) / 86400)
  );
  let barsPerDay = $derived(n >= 2 ? (n - 1) / ((candles.at(-1).t - candles[0].t) / 86400) : 0);
  let bufBars = $derived(bufDays * barsPerDay);
  let limit = $derived(n + bufBars); // window bound: data plus buffer
  let nextMark = $derived(
    bufBars > 0
      ? { i: n - 1 + ((nextDiv - candles.at(-1).t) / 86400) * barsPerDay, date: new Date(nextDiv * 1000).toISOString().slice(0, 10) }
      : null
  );

  // Horizontal zoom: the visible window in bar indices. `view` eases toward
  // `target` each animation frame; a stale window (first paint, after a
  // timeframe switch) falls back to the full range.
  const MIN_SPAN = 20;
  let view = $state({ lo: 0, hi: 0 });
  let target = { lo: 0, hi: 0 };
  let raf = null;
  // set while the swipe bar is dragged: the window stays put for the duration
  let cutDrag = $state(null);

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // A stale window (first paint, after a timeframe switch) falls back to the
  // full range. While time-travelling (`cut` set or its drag active) the
  // window is kept as-is even past the end of the data, so swiping right has
  // room to reveal hidden bars again.
  let win = $derived(view.hi > view.lo && (view.hi <= limit || cut != null || cutDrag) ? view : { lo: 0, hi: limit });
  let step = $derived((W - 2 * PADX) / Math.max(1, win.hi - win.lo));
  let bw = $derived(Math.max(1, step * 0.7));
  let x = (i) => PADX + (i - win.lo) * step + step / 2;
  // Only render bars inside the window, so zooming stays cheap.
  function visibleIndices() {
    const from = Math.max(0, Math.floor(win.lo));
    const to = Math.min(n, Math.ceil(win.hi));
    return Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
  }
  let vis = $derived(visibleIndices());
  let visBars = $derived(vis.map((i) => ({ i, c: bars[i] })));
  let histBars = $derived(
    vis.flatMap((i) => {
      const v = mHist[i];
      return v !== null && !Number.isNaN(v) ? [{ i, v }] : [];
    })
  );
  // Axis labels track the visible window.
  function labelIndices() {
    const i0 = Math.min(n - 1, Math.max(0, Math.floor(win.lo)));
    const i1 = Math.min(n - 1, Math.max(0, Math.floor(win.hi) - 1));
    return [dates[i0], dates[Math.floor((i0 + i1) / 2)], dates[i1]];
  }
  let dateLabels = $derived(labelIndices());

  function tick() {
    const dl = target.lo - view.lo;
    const dh = target.hi - view.hi;
    if (Math.abs(dl) < 0.01 && Math.abs(dh) < 0.01) {
      view = { ...target };
      raf = null;
      return;
    }
    view = { lo: view.lo + dl * 0.22, hi: view.hi + dh * 0.22 };
    raf = requestAnimationFrame(tick);
  }

  function onWheel(e) {
    if (n < 2) return;
    e.preventDefault();
    const svg = e.currentTarget.ownerSVGElement ?? e.currentTarget;
    const r = svg.getBoundingClientRect();
    if (e.deltaY) {
      const frac = Math.min(1, Math.max(0, (((e.clientX - r.left) / r.width) * W - PADX) / (W - 2 * PADX)));
      target = zoomWindow(win, frac, e.deltaY, limit, MIN_SPAN);
    }
    if (e.deltaX) {
      // horizontal scroll pans: screen px → viewBox units → bars; chain onto
      // the pending zoom target so diagonal gestures compose
      const base = target.hi > target.lo ? target : win;
      target = panWindow(base, (e.deltaX * (W / r.width)) / step, limit);
    }
    if (reduceMotion) view = { ...target };
    else if (!raf) raf = requestAnimationFrame(tick);
  }

  // Drag-to-pan: press and drag the chart sideways. Moves 1:1 with the cursor
  // (no easing); the window at press is the anchor so the pan can't drift.
  // Dragging right reveals older bars.
  let drag = $state(null);

  // Anchor bar: click selects it; while an anchor is set, the tooltip shows
  // the close diff between the hovered bar and the anchor. Clicking the same
  // bar clears it. A new candle set (load / timeframe switch) drops it.
  let anchor = $state(null);
  $effect(() => {
    candles;
    barType; // switching bar type re-indexes the bars: drop anchor, cut and hover
    anchor = null;
    cut = null; // a new candle set (load / timeframe switch) ends time travel too
    hover = null; // hover indices are stale once bars re-index
  });

  // Bar-type switch: renko folds the bars, so the zoom window is remapped
  // by date to stay on the same date range instead of jumping elsewhere.
  function setBarType(bt) {
    if (bt === barType) return;
    const old = src;
    const oldWin = view.hi > view.lo ? win : null;
    barType = bt;
    if (oldWin) {
      const next = remapWindow(old, src, oldWin.lo, oldWin.hi);
      if (next) view = target = next;
    }
  }

  // Bar index under a clientX, same mapping as onMove.
  function barAt(clientX, svg) {
    const r = svg.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.floor(win.lo + ((clientX - r.left) / r.width * W - PADX) / step)));
  }

  function onPointerDown(e) {
    if (n < 2) return;
    e.preventDefault();
    drag = {
      x0: e.clientX,
      lo: win.lo,
      hi: win.hi,
      w: e.currentTarget.ownerSVGElement.getBoundingClientRect().width,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    hover = null;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = null;
    }
  }

  function onPointerMove(e) {
    if (!drag) return;
    const bars = ((e.clientX - drag.x0) * (W / drag.w)) / step;
    const next = panWindow({ lo: drag.lo, hi: drag.hi }, -bars, limit);
    target = next;
    view = next;
  }

  function onPointerUp(e) {
    // a press with no sideways movement is a click: toggle the anchor bar
    if (e.type === 'pointerup' && drag && Math.abs(e.clientX - drag.x0) < 4) {
      const i = barAt(e.clientX, e.currentTarget.ownerSVGElement ?? e.currentTarget);
      anchor = anchor === i ? null : i;
    }
    drag = null;
  }

  // Swipe-bar drag: relative to the window at grab (frozen for the duration),
  // so the bar tracks the cursor 1:1 in both directions and swiping right past
  // the cut reveals hidden bars again. On release the window is widened to keep
  // the cut covered with room to swipe right. A press with no movement is a
  // click: it clears the cut.
  function cutDown(e) {
    e.preventDefault();
    if (raf) {
      cancelAnimationFrame(raf);
      raf = null;
    }
    view = { ...win };
    target = { ...win };
    cutDrag = {
      x0: e.clientX,
      cut0: barAt(e.clientX, e.currentTarget.ownerSVGElement),
      w: e.currentTarget.ownerSVGElement.getBoundingClientRect().width,
      step0: step,
      lo0: win.lo,
      hi0: win.hi,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    hover = null;
  }

  function cutMove(e) {
    if (!cutDrag) return;
    const dBars = ((e.clientX - cutDrag.x0) * (W / cutDrag.w)) / cutDrag.step0;
    cut = Math.max(0, Math.min(candles.length - 1, Math.round(cutDrag.cut0 + dBars)));
  }

  function cutUp(e) {
    if (!cutDrag) return;
    const { x0, lo0, hi0 } = cutDrag;
    cutDrag = null;
    if (e.type === 'pointerup' && Math.abs(e.clientX - x0) < 4) {
      if (cut != null) cut = null; // click the bar: restore the hidden data
      return;
    }
    if (cut != null) view = target = { lo: Math.min(lo0, cut), hi: Math.max(hi0, cut + 1) };
  }

  // WASD: w/s zoom, a/d pan. Chains onto the pending target and eases in like
  // the wheel gestures; ignored while typing in a field or with modifiers held.
  function onKeydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || n < 2) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.matches('input, select, textarea') || t.isContentEditable)) return;
    const next = keyTarget(target.hi > target.lo ? target : win, e.key.toLowerCase(), limit, MIN_SPAN);
    if (!next) return;
    e.preventDefault();
    target = next;
    if (reduceMotion) view = { ...target };
    else if (!raf) raf = requestAnimationFrame(tick);
  }

  let priceExt = $derived(extent(
    src.map((c) => c.l),
    src.map((c) => c.h),
    bb.upper,
    bb.lower,
  ));
  let yP = (v) => 10 + ((priceExt[1] - v) / ((priceExt[1] - priceExt[0]) || 1)) * (H_PRICE - 36);

  let yR = (v) => 8 + ((100 - v) / 100) * (H_RSI - 16);

  let macdExt = $derived(extent(mLine, mSig, mHist));
  let yM = (v) => 10 + ((macdExt[1] - v) / ((macdExt[1] - macdExt[0]) || 1)) * (H_MACD - 20);

  let rocExt = $derived(extent(rocV));
  let yRoc = (v) => 10 + ((rocExt[1] - v) / ((rocExt[1] - rocExt[0]) || 1)) * (H_ROC - 20);

  // Daily scale: weekly/monthly RSI overlays, anchored to the daily bar each
  // bucket closes on so they track zoom/pan like the daily RSI does.
  const WEEK_RSI = '#56b6c2';
  const MONTH_RSI = '#d19a66';
  let wBars = $derived(tf === 'daily' ? resample(src, 'weekly') : []);
  let mBars = $derived(tf === 'daily' ? resample(src, 'monthly') : []);
  let wRsi = $derived(rsi(wBars.map((c) => c.c)));
  let mRsi = $derived(rsi(mBars.map((c) => c.c)));

  function line(vals, yFn, xFn = x) {
    let pts = '';
    vals.forEach((v, i) => {
      if (v === null || Number.isNaN(v)) return;
      pts += `${xFn(i).toFixed(1)},${yFn(v).toFixed(1)} `;
    });
    return pts.trim();
  }

  // Shaded region between the bands: upper edge forward, lower edge back.
  function bandArea() {
    const fwd = [];
    const back = [];
    bb.upper.forEach((v, i) => {
      if (v === null || Number.isNaN(v)) return;
      fwd.push(`${x(i).toFixed(1)},${yP(v).toFixed(1)}`);
    });
    for (let i = bb.lower.length - 1; i >= 0; i--) {
      const v = bb.lower[i];
      if (v === null || Number.isNaN(v)) continue;
      back.push(`${x(i).toFixed(1)},${yP(v).toFixed(1)}`);
    }
    return [...fwd, ...back].join(' ');
  }

  let bars = $derived(src.map((c) => ({ ...c, up: c.c >= c.o })));
  // Kagi draws each 2-week sequence as a step that follows the candle data:
  // a horizontal tick at the open, a vertical bar up to the high (rising
  // sequences) or down to the low (falling ones) and back to the close, then a
  // horizontal run at the close leading into the next sequence.
  let kagiSegs = $derived(
    barType === 'kagi'
      ? vis.flatMap((i) => {
          const b = bars[i];
          const up = b.c >= b.o;
          const ext = up ? b.h : b.l;
          const lo = Math.min(b.o, b.c, ext);
          const hi = Math.max(b.o, b.c, ext);
          const col = up ? UP : DOWN;
          const half = step / 2;
          const segs = [
            { x1: x(i) - half, y1: yP(b.o), x2: x(i), y2: yP(b.o), stroke: col },
            { x1: x(i), y1: yP(lo), x2: x(i), y2: yP(hi), stroke: col },
            { x1: x(i), y1: yP(b.c), x2: x(i) + half, y2: yP(b.c), stroke: col },
          ];
          // connector to the next sequence: vertical at the slot boundary, close -> next open
          if (i + 1 < n) segs.push({ x1: x(i) + half, y1: yP(b.c), x2: x(i) + half, y2: yP(bars[i + 1].o), stroke: col });
          return segs;
        })
      : []
  );
  let kagiW = $derived(Math.max(2, bw));
  let dates = $derived(src.map((c) => new Date(c.t * 1000).toISOString().slice(0, 10)));
  // The bar the swipe handle sits on: the cut, or the latest bar when nothing is hidden.
  let cutLine = $derived(cut == null ? n - 1 : cut);

  // Journal trades mapped onto bars: dots at the entry price, like the anchor
  // marker. Trades off the candle range fall outside the price scale and clip.
  // Trades dated after the cut hide with the data — else their date would snap
  // to the last visible bar.
  let tradeDots = $derived(tradeMarks(cut == null ? trades : trades.filter((t) => t.date <= dates.at(-1)), dates));

  // Ex-dividend dates mapped onto bars like trade dots; hidden past the cut.
  let divMarks = $derived(
    dividendMarks(
      cut == null ? dividends : dividends.filter((d) => new Date(d.t * 1000).toISOString().slice(0, 10) <= dates.at(-1)),
      dates
    )
  );

  // Pair lines: connect each sell dot to the buy dots it consumes (journal
  // matching: the Sell-button tag first, then FIFO). Trades without a dot
  // (off the candle range) draw no line.
  let dotAt = $derived(new Map(tradeDots.map((m) => [m.t.id, m.i])));
  let pairLines = $derived(
    tradePairs(trades).flatMap((p) => {
      const si = dotAt.get(p.sell.id);
      if (si == null) return [];
      return p.buys.flatMap((b) => (dotAt.has(b.id) ? [{ i1: dotAt.get(b.id), p1: b.price, i2: si, p2: p.sell.price }] : []));
    })
  );

  // Anchor color for the selected bar.
  const ANCHOR_COLOR = '#e5c07b';
  // Time-machine swipe bar: magenta, distinct from the anchor yellow.
  const CUT_COLOR = '#c678dd';
  // Trade dots: yellow buys, blue sells — distinct from the green/red signal markers.
  const BUY_COLOR = '#e5c07b';
  const SELL_COLOR = '#4c8dff';
  // Ex-dividend markers: brown-orange, clear of the green/red signals.
  const DIV_COLOR = '#d19a66';

  // Hover: index the bar under the cursor, park the tooltip near the pointer.
  let hover = $state(null);

  // Top-left readout: O/H/L/C and total change (close − open) for the hovered
  // bar, or the current bar (the cut, or the last one) when not hovering.
  let readout = $derived(n ? bars[hover ? hover.i : cutLine] ?? null : null);
  let readoutD = $derived(readout ? readout.c - readout.o : null);
  let readoutChg = $derived(
    readoutD == null ? '' : `${readoutD >= 0 ? '+' : ''}${readoutD.toFixed(2)} (${readout.o ? ((readoutD / readout.o) * 100).toFixed(2) : 'n/a'}%)`
  );

  function onMove(e) {
    if (!n || drag) return;
    const svg = e.currentTarget.ownerSVGElement;
    const r = svg.getBoundingClientRect();
    const box = svg.parentElement.getBoundingClientRect();
    const i = Math.floor(win.lo + ((e.clientX - r.left) / r.width * W - PADX) / step);
    hover = {
      i: Math.min(n - 1, Math.max(0, i)),
      px: e.clientX - box.left + 14,
      py: e.clientY - box.top + 14,
      sy: Math.min(H_PRICE, Math.max(0, ((e.clientY - r.top) / r.height) * H_PRICE)),
    };
  }

  // The tooltip is nowrap and can be far wider than the pointer sits from the
  // chart's right edge; re-clamp it after layout so it never overflows the
  // page (which would grow a dead horizontal scrollbar).
  let tipEl = $state(null);
  $effect(() => {
    const h = hover;
    if (!h || !tipEl) return;
    const max = tipEl.parentElement.clientWidth - tipEl.offsetWidth - 4;
    if (h.px > max) hover = { ...h, px: Math.max(0, max) };
  });
</script>

<svelte:window onkeydown={onKeydown} />

<div class="chart">
  {#if readout}
    <div class="ohlc">
      <span>O {readout.o.toFixed(2)}</span>
      <span>H {readout.h.toFixed(2)}</span>
      <span>L {readout.l.toFixed(2)}</span>
      <span>C {readout.c.toFixed(2)}</span>
      <span style="color: {readoutD >= 0 ? UP : DOWN}">{readoutChg}</span>
    </div>
  {/if}
  <div class="bargrp" role="group" aria-label="Bar type">
    <button class={`bt${barType === 'candles' ? ' on' : ''}`} title="Candles" aria-label="Candles" onclick={() => setBarType('candles')}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <line x1="4.5" y1="2" x2="4.5" y2="14" /><rect x="3" y="4.5" width="3" height="6" />
        <line x1="11.5" y1="2" x2="11.5" y2="14" /><rect class="fill" x="10" y="6.5" width="3" height="5" />
      </svg>
    </button>
    <button class={`bt${barType === 'heikin' ? ' on' : ''}`} title="Heikin Ashi" aria-label="Heikin Ashi" onclick={() => setBarType('heikin')}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <line x1="4.5" y1="2" x2="4.5" y2="14" /><rect class="fill" x="3" y="4" width="3" height="6" />
        <line x1="11.5" y1="2" x2="11.5" y2="14" /><rect class="fill" x="10" y="6" width="3" height="6" />
      </svg>
    </button>
    <button class={`bt${barType === 'renko' ? ' on' : ''}`} title="Renko" aria-label="Renko" onclick={() => setBarType('renko')}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1" y="10.5" width="4.5" height="3.5" /><rect x="6" y="6" width="4.5" height="3.5" /><rect x="11" y="1.5" width="4" height="3.5" />
      </svg>
    </button>
    <button class={`bt${barType === 'kagi' ? ' on' : ''}`} title="Kagi · 2-week sequences" aria-label="Kagi" onclick={() => setBarType('kagi')}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 13 V4 H12 V13" stroke-linecap="butt" />
      </svg>
    </button>
  </div>
  <svg viewBox="0 0 {W} {H_PRICE}">
    {#if hover}
      <rect x={x(hover.i) - step / 2} y="0" width={step} height={H_PRICE} fill="#9aa4b5" opacity="0.1" />
    {/if}
    {#if barType === 'kagi'}
      {#each kagiSegs as s}
        <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={s.stroke} stroke-width={kagiW} />
      {/each}
    {:else}
      {#each visBars as { i, c }}
        <line x1={x(i)} y1={yP(c.h)} x2={x(i)} y2={yP(c.l)} stroke={c.up ? UP : DOWN} stroke-width="1" />
        <rect
          x={x(i) - bw / 2}
          y={Math.min(yP(c.o), yP(c.c))}
          width={bw}
          height={Math.max(1, Math.abs(yP(c.o) - yP(c.c)))}
          fill={c.up ? UP : DOWN}
        />
      {/each}
    {/if}
    <polygon points={bandArea()} fill="rgba(120, 150, 200, 0.12)" />
    <polyline fill="none" stroke="#7d9ac8" stroke-width="1" points={line(bb.upper, yP)} />
    <polyline fill="none" stroke="#7d9ac8" stroke-width="1" points={line(bb.lower, yP)} />
    <polyline fill="none" stroke="#8a8a8a" stroke-width="1" points={line(bb.middle, yP)} />
    <polyline fill="none" stroke="#4c8dff" stroke-width="1.5" pathLength="1" points={line(s50, yP)} />
    <polyline fill="none" stroke="#f0a030" stroke-width="1.5" pathLength="1" points={line(s200, yP)} />
    {#each marks as m}
      <text
        x={x(m.i)}
        y={m.s > 0 ? yP(bars[m.i].l) + 6 + m.size : yP(bars[m.i].h) - 6}
        class="sig"
        font-size={m.size}
        text-anchor="middle"
        fill={m.s > 0 ? UP : DOWN}
      >{m.s > 0 ? '▲' : '▼'}</text>
    {/each}
    {#each crossMarks as m}
      <circle cx={x(m.i)} cy={yP((s50[m.i] + s200[m.i]) / 2)} r="4" fill={m.s > 0 ? UP : DOWN} stroke="#14171e" stroke-width="1.5" />
    {/each}
    {#each spikeMarks as i}
      <circle cx={x(i)} cy={yP(bars[i].l) + 6} r="3" fill={UP} stroke="#14171e" stroke-width="1" />
    {/each}
    {#each breakoutMarks as i}
      <circle cx={x(i)} cy={yP(bars[i].h) - 6} r="3" fill={UP} stroke="#14171e" stroke-width="1" />
    {/each}
    {#each divMarks as m}
      <circle cx={x(m.i)} cy={yP(bars[m.i].l) + 12} r="3" fill={DIV_COLOR} stroke="#14171e" stroke-width="1" />
    {/each}
    <defs>
      {#each pairLines as l, k}
        <linearGradient id={`pair-${k}`} gradientUnits="userSpaceOnUse" x1={x(l.i1)} y1={yP(l.p1)} x2={x(l.i2)} y2={yP(l.p2)}>
          <stop offset="0%" stop-color={BUY_COLOR} />
          <stop offset="100%" stop-color={SELL_COLOR} />
        </linearGradient>
      {/each}
    </defs>
    {#each pairLines as l, k}
      <line x1={x(l.i1)} y1={yP(l.p1)} x2={x(l.i2)} y2={yP(l.p2)} stroke={`url(#pair-${k})`} stroke-width="1" stroke-dasharray="4 3" opacity="0.55" />
    {/each}
    {#each tradeDots as m}
      <circle cx={x(m.i)} cy={yP(m.t.price)} r="4" fill={m.t.side === 'Buy' ? BUY_COLOR : SELL_COLOR} stroke="#14171e" stroke-width="1.5" />
    {/each}
    {#if nextMark}
      <line x1={x(nextMark.i)} y1="0" x2={x(nextMark.i)} y2={H_PRICE} stroke={DIV_COLOR} stroke-width="1" stroke-dasharray="4 3" opacity="0.75" />
      <text x={x(nextMark.i)} y={H_PRICE / 2 + 4} font-size="14" text-anchor="middle" fill={DIV_COLOR}>💰</text>
    {/if}
    <text x="16" y="20" class="lg" fill="#4c8dff">SMA50</text>
    <text x="70" y="20" class="lg" fill="#f0a030">SMA200</text>
    <text x="136" y="20" class="lg" fill="#7d9ac8">BB(20,2)</text>
    <text x="200" y="20" class="lg" fill={UP}>▲ undervalued</text>
    <text x="292" y="20" class="lg" fill={DOWN}>▼ overvalued</text>
    <text x="380" y="20" class="lg" fill={UP}>● golden cross</text>
    <text x="474" y="20" class="lg" fill={DOWN}>● dead cross</text>
    <text x="556" y="20" class="lg" fill={UP}>● volume spike</text>
    <text x="650" y="20" class="lg" fill={UP}>● volume breakout</text>
    {#if dividends.length}
      <text x="760" y="20" class="lg" fill={DIV_COLOR}>● ex-div</text>
    {/if}
    {#if n}
      <text x={PADX} y={H_PRICE - 6} class="lg" fill="#9aa4b5">{dateLabels[0]}</text>
      <text x={W / 2} y={H_PRICE - 6} class="lg" fill="#9aa4b5" text-anchor="middle">{dateLabels[1]}</text>
      <text x={W - PADX} y={H_PRICE - 6} class="lg" fill="#9aa4b5" text-anchor="end">{dateLabels[2]}</text>
    {/if}
    {#if anchor != null}
      <line x1={x(anchor)} y1="0" x2={x(anchor)} y2={H_PRICE} stroke={ANCHOR_COLOR} stroke-width="1" stroke-dasharray="4 3" />
      <circle cx={x(anchor)} cy={yP(closes[anchor])} r="3.5" fill={ANCHOR_COLOR} stroke="#14171e" stroke-width="1" />
    {/if}
    {#if hover}
      <line x1={x(hover.i)} y1={8} x2={x(hover.i)} y2={H_PRICE} stroke="#9aa4b5" stroke-width="0.7" />
      <rect x="0" y={hover.sy - 1} width={W} height="2" fill="#9aa4b5" opacity="0.35" />
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <rect
      class={`overlay${drag ? ' dragging' : ''}`}
      x="0"
      y="0"
      width={W}
      height={H_PRICE}
      fill="none"
      pointer-events="all"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onmousemove={onMove}
      onmouseleave={() => (hover = null)}
      onwheel={onWheel}
    />
    {#if n}
      <!-- time-machine swipe bar: drag sideways to hide data after its date -->
      <line x1={x(cutLine)} y1="0" x2={x(cutLine)} y2={H_PRICE} stroke={CUT_COLOR} stroke-width="1.5" />
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <rect
        class="cutbar"
        x={Math.min(x(cutLine), W - 9) - 8}
        y="0"
        width="16"
        height={H_PRICE}
        fill="transparent"
        pointer-events="all"
        onpointerdown={cutDown}
        onpointermove={cutMove}
        onpointerup={cutUp}
        onpointercancel={cutUp}
        onwheel={onWheel}
      />
    {/if}
  </svg>
  <div class="navnote">W/S zoom · A/D pan</div>
  {#if hover}
    <div class="tip" bind:this={tipEl} style="left: {hover.px}px; top: {hover.py}px">
      <div class="tip-date">{dates[hover.i]}</div>
      <div>O {bars[hover.i].o.toFixed(2)}&ensp;H {bars[hover.i].h.toFixed(2)}</div>
      <div>L {bars[hover.i].l.toFixed(2)}&ensp;C {bars[hover.i].c.toFixed(2)}</div>
      {#if anchor != null && hover.i !== anchor}
        <div class="tip-sig" style="color: {closes[hover.i] >= closes[anchor] ? UP : DOWN}">Δ close vs {dates[anchor]}: {anchorDelta(hover.i)}</div>
      {:else if anchor === hover.i}
        <div class="tip-sig" style="color: {ANCHOR_COLOR}">anchor bar — click it again to clear</div>
      {/if}
      {#each tradeDots.filter((m) => m.i === hover.i) as m}
        <div class="tip-sig" style="color: {m.t.side === 'Buy' ? BUY_COLOR : SELL_COLOR}">📒 {m.t.side} {m.t.qty} @ {m.t.price.toFixed(2)}</div>
      {/each}
      {#each divMarks.filter((m) => m.i === hover.i) as m}
        <div class="tip-sig" style="color: {DIV_COLOR}">💵 ex-dividend ${m.a.toFixed(2)}</div>
      {/each}
      {#if sig[hover.i] > 0}
        <div class="tip-sig" style="color: {UP}">▲ undervalued signal</div>
      {:else if sig[hover.i] < 0}
        <div class="tip-sig" style="color: {DOWN}">▼ overvalued signal</div>
      {/if}
      {#if prevOver[hover.i] >= 0}
        <div class="tip-sig" style="color: {DOWN}">▼ {pct(closes[hover.i] / closes[prevOver[hover.i]] - 1)} since overvalued {dates[prevOver[hover.i]]}</div>
      {/if}
      {#if rocV[hover.i] !== null}
        <div class="tip-sig" style="color: {ROC_COLOR}"><span class="tip-badge">$</span>ROC({ROC_N[tf]}): {pct(rocV[hover.i])}</div>
      {/if}
      {#if spikes[hover.i]}
        <div class="tip-sig" style="color: {UP}">💦 volume spike — accumulation, OBV rising</div>
      {/if}
      {#if breakouts[hover.i]}
        <div class="tip-sig" style="color: {UP}">🍉 volume-confirmed breakout — closed above 20-bar resistance on {(vols[hover.i] / avgVol[hover.i]).toFixed(1)}× avg volume</div>
      {/if}
      {#if adxV[hover.i] !== null}
        <div class="tip-sig" style="color: {TREND_COLOR}">🕶️ ADX(14): {adxV[hover.i].toFixed(1)}{adxV[hover.i] > 25 ? ' — strong trend' : ''}</div>
      {/if}
      {#if streak[hover.i] > 0}
        <div class="tip-sig" style="color: {TREND_COLOR}">🕶️ {streak[hover.i]}-{STREAK_UNIT[tf]} up streak</div>
      {/if}
      {#if hhHlV[hover.i]}
        <div class="tip-sig" style="color: {TREND_COLOR}">🕶️ higher highs & higher lows — rising 20-bar swing structure</div>
      {/if}
      {#if s200[hover.i] != null}
        <div class="tip-sig">
          <span class="tip-badge">$</span>
          {#if cross[hover.i] === 1}
            <span style="color: {UP}">golden cross</span>
          {:else if cross[hover.i] === -1}
            <span style="color: {DOWN}">dead cross</span>
          {:else if closes[hover.i] > s200[hover.i]}
            <span style="color: {UP}">above SMA200</span>
          {:else}
            <span style="color: {DOWN}">below SMA200</span>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <svg viewBox="0 0 {W} {H_RSI}" onwheel={onWheel}>
    <line x1={PADX} y1={yR(70)} x2={W - PADX} y2={yR(70)} stroke="#e04545" stroke-dasharray="5 4" stroke-width="0.8" />
    <line x1={PADX} y1={yR(30)} x2={W - PADX} y2={yR(30)} stroke="#26a26a" stroke-dasharray="5 4" stroke-width="0.8" />
    <polyline fill="none" stroke="#b06ee0" stroke-width="1.5" pathLength="1" points={line(rsiV, yR)} />
    {#if tf === 'daily'}
      <polyline fill="none" stroke={WEEK_RSI} stroke-width="1.5" pathLength="1" points={line(wRsi, yR, (j) => x(wBars[j].i))} />
      <polyline fill="none" stroke={MONTH_RSI} stroke-width="1.5" pathLength="1" points={line(mRsi, yR, (j) => x(mBars[j].i))} />
      <text x="70" y="16" class="lg" fill={WEEK_RSI}>W</text>
      <text x="92" y="16" class="lg" fill={MONTH_RSI}>M</text>
    {/if}
    <text x="16" y="16" class="lg" fill="#b06ee0">RSI(14)</text>
    {#if hover}
      <line x1={x(hover.i)} y1={0} x2={x(hover.i)} y2={H_RSI} stroke="#9aa4b5" stroke-width="0.7" />
    {/if}
    {#if cut != null}
      <line x1={x(cut)} y1="0" x2={x(cut)} y2={H_RSI} stroke={CUT_COLOR} stroke-width="0.8" stroke-dasharray="4 3" />
    {/if}
  </svg>

  <svg viewBox="0 0 {W} {H_MACD}" onwheel={onWheel}>
    <line x1={PADX} y1={yM(0)} x2={W - PADX} y2={yM(0)} stroke="#666" stroke-dasharray="4 4" stroke-width="0.8" />
    {#each histBars as { i, v }}
      <rect
          x={x(i) - bw / 2}
          y={v >= 0 ? yM(v) : yM(0)}
          width={bw}
          height={Math.max(1, Math.abs(yM(v) - yM(0)))}
          fill={v >= 0 ? UP : DOWN}
        />
    {/each}
    <polyline fill="none" stroke="#4c8dff" stroke-width="1.5" pathLength="1" points={line(mLine, yM)} />
    <polyline fill="none" stroke="#f0a030" stroke-width="1.5" pathLength="1" points={line(mSig, yM)} />
    <text x="16" y="16" class="lg" fill="#4c8dff">MACD</text>
    <text x="66" y="16" class="lg" fill="#f0a030">Signal</text>
    {#if hover}
      <line x1={x(hover.i)} y1={0} x2={x(hover.i)} y2={H_MACD} stroke="#9aa4b5" stroke-width="0.7" />
    {/if}
    {#if cut != null}
      <line x1={x(cut)} y1="0" x2={x(cut)} y2={H_MACD} stroke={CUT_COLOR} stroke-width="0.8" stroke-dasharray="4 3" />
    {/if}
  </svg>

  <svg viewBox="0 0 {W} {H_ROC}" onwheel={onWheel}>
    <line x1={PADX} y1={yRoc(0)} x2={W - PADX} y2={yRoc(0)} stroke="#666" stroke-dasharray="4 4" stroke-width="0.8" />
    <polyline fill="none" stroke={ROC_COLOR} stroke-width="1.5" pathLength="1" points={line(rocV, yRoc)} />
    <text x="16" y="16" class="lg" fill={ROC_COLOR}>ROC({ROC_N[tf]})</text>
    {#if hover}
      <line x1={x(hover.i)} y1={0} x2={x(hover.i)} y2={H_ROC} stroke="#9aa4b5" stroke-width="0.7" />
    {/if}
    {#if cut != null}
      <line x1={x(cut)} y1="0" x2={x(cut)} y2={H_ROC} stroke={CUT_COLOR} stroke-width="0.8" stroke-dasharray="4 3" />
    {/if}
  </svg>
  <p class="bt">
    ▲ close &lt; SMA50 + RSI &lt; 30 + MACD hist &lt; 0 &ensp;·&ensp; ▼ close &gt; SMA200 + RSI &gt; 70 + MACD hist &gt; 0{#if SIG_GAP[tf]} &ensp;·&ensp; min {SIG_GAP[tf] * 100}% stretch from the MA{/if} &ensp;·&ensp; forward 20 bars &ensp;·&ensp; marker size = signal strength &ensp;·&ensp; drag or scroll sideways to pan · scroll to zoom · W/S zoom, A/D pan · click a bar to anchor it, then hover for the close Δ · drag the ⏱ bar sideways to hide data after its date
    <br />
    ▲ Undervalued: {btUnder.count ? `${btUnder.count} signals · avg ${pct(btUnder.avg)} · ${btUnder.wins}/${btUnder.count} rose` : 'none in range'}
    &ensp; ▼ Overvalued: {btOver.count ? `${btOver.count} signals · avg ${pct(btOver.avg)} · ${btOver.wins}/${btOver.count} fell` : 'none in range'}
    {#if nextMark}
      <br />💰 anticipated ex-dividend {nextMark.date}{dividends.length ? ` · most recent ${dividends.at(-1).a.toFixed(2)}` : ''}
    {/if}
    {#if cut != null}
      <br />⏱ time machine — everything after {dates[cut]} is hidden · swipe the bar right, or click it, to restore
    {/if}
  </p>
</div>

<style>
  .chart {
    position: relative;
  }
  /* bar-type toggle: icon buttons with name tooltips, like the chart-type picker */
  .bargrp {
    display: flex;
    gap: 4px;
    margin-bottom: 6px;
  }
  .bargrp button {
    display: flex;
    padding: 6px 8px;
    background: #1b1f27;
    border: 1px solid #3a4150;
    border-radius: 6px;
    color: #9aa4b5;
    cursor: pointer;
  }
  .bargrp button:hover {
    background: #242a35;
  }
  .bargrp button.on {
    background: #2c5cff;
    border-color: #2c5cff;
    color: #fff;
  }
  .bargrp button svg {
    width: 16px;
    height: 16px;
    stroke: currentColor;
    fill: none;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .bargrp button svg .fill {
    fill: currentColor;
  }
  /* top-left O/H/L/C readout with total change, above the bar-type buttons */
  .ohlc {
    display: flex;
    gap: 10px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: #ddd;
    margin: 0 2px 6px;
  }
  .chart svg {
    width: 100%;
    height: auto;
    display: block;
  }
  .chart svg .overlay {
    cursor: crosshair;
  }
  .chart svg .overlay.dragging {
    cursor: grabbing;
  }
  .chart svg .cutbar {
    cursor: ew-resize;
  }
  /* WASD hint pinned to the chart's top-right; never blocks chart interaction */
  .navnote {
    position: absolute;
    top: 6px;
    right: 8px;
    font-size: 11px;
    color: #9aa4b5;
    background: rgba(20, 23, 30, 0.75);
    border-radius: 4px;
    padding: 2px 7px;
    pointer-events: none;
  }
  .tip {
    position: absolute;
    pointer-events: none;
    background: #1b1f27;
    border: 1px solid #3a4150;
    border-radius: 6px;
    padding: 6px 9px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    line-height: 1.5;
    color: #ddd;
    white-space: nowrap;
  }
  .tip-date {
    color: #9aa4b5;
  }
  .lg {
    font-size: 11px;
  }
  .sig {
    font-weight: 700;
    /* halo in the card background so markers stay legible over candles */
    paint-order: stroke;
    stroke: #14171e;
    stroke-width: 2.5px;
  }
  .tip-sig {
    font-size: 11px;
  }
  .tip-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    margin-right: 5px;
    border-radius: 4px;
    background: rgba(229, 192, 123, 0.18);
    font-weight: 700;
    font-size: 10px;
  }
  .bt {
    font-size: 12px;
    color: #9aa4b5;
    line-height: 1.6;
    margin: 8px 2px 0;
  }
  /* Indicator lines draw in when new data arrives (pathLength=1 scales the dash). */
  .chart svg polyline {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    animation: draw 0.7s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  .chart svg:nth-of-type(2) polyline {
    animation-delay: 0.12s;
  }
  .chart svg:nth-of-type(3) polyline {
    animation-delay: 0.24s;
  }
  .chart svg:nth-of-type(4) polyline {
    animation-delay: 0.36s;
  }
  @keyframes draw {
    to {
      stroke-dashoffset: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .chart svg polyline {
      animation: none;
      stroke-dashoffset: 0;
    }
  }
</style>