import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sma, rsi, macd, bollinger, valueSignals, backtest, recentSignal, resample, prevOvervalued, roc, maCrosses, obv, volSpikes, volBreakouts, adx, upStreaks, hhHl, heikinAshi, renko, kagi } from '../src/lib/indicators.js';

const up = Array.from({ length: 60 }, (_, i) => 100 + i);

test('sma averages the trailing window', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
});

test('roc measures the fractional return over n bars', () => {
  const r = roc([100, 110, 121], 2);
  assert.equal(r[0], null);
  assert.equal(r[1], null);
  assert.ok(Math.abs(r[2] - 0.21) < 1e-9);
  // fewer bars than the window: nothing to measure
  assert.deepEqual(roc([100], 5), [null]);
});

test('rsi stays within 0-100 and hits ~100 on a pure uptrend', () => {
  const r = rsi(up).filter((v) => v !== null);
  assert.ok(r.length > 0);
  assert.ok(r.every((v) => v >= 0 && v <= 100));
  assert.ok(r.at(-1) > 90);
});

test('macd returns three aligned series', () => {
  const { line, signal, hist } = macd(up);
  assert.equal(line.length, up.length);
  assert.equal(signal.length, up.length);
  assert.equal(hist.length, up.length);
});

test('bollinger bands sit at middle ± k*stddev', () => {
  const { middle, upper, lower } = bollinger([1, 2, 3, 4, 5], 2, 2);
  assert.deepEqual(middle, [null, 1.5, 2.5, 3.5, 4.5]);
  assert.equal(upper[0], null);
  // window [1,2]: mean 1.5, population sd 0.5 -> 1.5 ± 1
  assert.equal(upper[1], 2.5);
  assert.equal(lower[1], 0.5);
  // window [4,5]: mean 4.5, sd 0.5 -> 4.5 ± 1
  assert.equal(upper[4], 5.5);
  assert.equal(lower[4], 3.5);
  // flat series collapses to a single line
  const flat = bollinger([5, 5, 5, 5], 2, 2);
  assert.deepEqual(flat.upper.slice(1), [5, 5, 5]);
  assert.deepEqual(flat.lower.slice(1), [5, 5, 5]);
});

test('valueSignals needs all three indicators to agree', () => {
  const closes = [100, 90];
  // close < SMA50 + RSI < 30 + hist < 0 -> undervalued; strength = trend gap + RSI depth
  const under = valueSignals(closes, [null, 95], [null, 95], [null, 25], [null, -1])[1];
  assert.ok(under > 0);
  assert.ok(Math.abs(under - ((95 - 90) / 95 + (30 - 25) / 30)) < 1e-9);
  // only two votes (close above SMA50) -> no signal
  assert.equal(valueSignals(closes, [null, 85], [null, 85], [null, 25], [null, -1])[1], 0);
  // close > SMA200 + RSI > 70 + hist > 0 -> overvalued, negative strength
  assert.ok(valueSignals(closes, [null, 85], [null, 85], [null, 75], [null, 1])[1] < 0);
  // warmup bars (null inputs) -> no signal
  assert.equal(valueSignals(closes, [null, null], [null, null], [null, null], [null, null])[1], 0);
});

test('valueSignals minGap filters small stretches', () => {
  // 5% below the anchor with the other votes: fires even with a 1% gap
  assert.ok(valueSignals([100, 90], [null, 95], [null, 95], [null, 25], [null, -1], 0.01)[1] > 0);
  // 0.5% below the anchor: too small on an intraday bar -> no signal
  assert.equal(valueSignals([100, 99.5], [null, 100], [null, 100], [null, 25], [null, -1], 0.01)[1], 0);
  // symmetric on the overvalued side: 0.5% above the anchor -> no signal
  assert.equal(valueSignals([100, 100.5], [null, 100], [null, 100], [null, 75], [null, 1], 0.01)[1], 0);
});

test('recentSignal reports the latest signal bar within the window', () => {
  // long uptrend then a crash: the decline leaves the 3-indicator undervalued
  // signal on the final bars
  const closes = [
    ...Array.from({ length: 250 }, (_, i) => 100 + i),
    ...Array.from({ length: 60 }, (_, i) => 350 - i * 3),
  ];
  const times = closes.map((_, i) => i * 86400);
  const sig = recentSignal(closes, times, times.at(-5));
  assert.equal(sig?.side, 'under');
  assert.ok(sig.strength > 0);
  // window starts after the last bar -> nothing in range
  assert.equal(recentSignal(closes, times, times.at(-1) + 1), null);
});

test('prevOvervalued anchors each bar to the last overvalued signal before it', () => {
  const sig = [0, -1, 0, 0, -2, 0];
  // an overvalued bar does not anchor to itself; only bars after it do
  assert.deepEqual(prevOvervalued(sig), [-1, -1, 1, 1, 1, 4]);
  assert.deepEqual(prevOvervalued([]), []);
  assert.deepEqual(prevOvervalued([1, 0]), [-1, -1]);
});

test('resample aggregates daily candles into weekly, biweekly and monthly bars', () => {
  // Thu Jan 4 + Fri Jan 5 = one ISO week; Mon Jan 11 = the next week; all January
  const day = (d) => Date.UTC(2024, 0, d) / 1000;
  const candles = [
    { t: day(4), o: 10, h: 12, l: 9, c: 11 },
    { t: day(5), o: 11, h: 13, l: 10, c: 12 },
    { t: day(11), o: 12, h: 14, l: 11, c: 13 },
  ];
  const w = resample(candles, 'weekly');
  assert.equal(w.length, 2);
  assert.deepEqual({ o: w[0].o, h: w[0].h, l: w[0].l, c: w[0].c }, { o: 10, h: 13, l: 9, c: 12 });
  assert.equal(w[1].t, day(11));
  // i = index of the last daily bar in the bucket, for overlay alignment
  assert.deepEqual(w.map((b) => b.i), [1, 2]);
  const m = resample(candles, 'monthly');
  assert.equal(m.length, 1);
  assert.deepEqual({ o: m[0].o, h: m[0].h, l: m[0].l, c: m[0].c }, { o: 10, h: 14, l: 9, c: 13 });
  assert.equal(m[0].i, 2);
  // biweekly: 14-day windows anchored at the first candle (Jan 4); Jan 11 is
  // inside the first window, a candle on Jan 18 opens the second
  const bw = resample([...candles, { t: day(18), o: 13, h: 15, l: 12, c: 14 }], 'biweekly');
  assert.equal(bw.length, 2);
  assert.deepEqual({ o: bw[0].o, h: bw[0].h, l: bw[0].l, c: bw[0].c }, { o: 10, h: 14, l: 9, c: 13 });
  assert.equal(bw[1].t, day(18));
  assert.deepEqual(bw.map((b) => b.i), [2, 3]);
});

test('maCrosses flags golden and dead crossovers', () => {
  // SMA50 crosses above SMA200 at bar 2, back below at bar 4
  const s50 = [null, 10, 12, 11, 9];
  const s200 = [null, 11, 11, 11, 11];
  assert.deepEqual(maCrosses(s50, s200), [0, 0, 1, 0, -1]);
  // warm-up bars (null previous value) never signal
  assert.deepEqual(maCrosses([null, 12], [null, 11]), [0, 0]);
});

test('obv accumulates signed volume', () => {
  // up day adds, down day subtracts, flat day adds nothing
  assert.deepEqual(obv([10, 11, 10, 12], [100, 200, 300, 400]), [0, 200, -100, 300]);
});

test('volSpikes flags up days on volume >= 1.5x the 20-bar average', () => {
  const n = 25;
  const closes = Array.from({ length: n }, (_, i) => 100 + i); // steady uptrend
  const flat = Array.from({ length: n }, () => 1000);
  // average volume only -> no spike anywhere
  assert.ok(volSpikes(closes, flat).every((s) => !s));
  // 2000 vs a 1050 average (1.5x = 1575) on an up day -> spike
  const spiky = [...flat];
  spiky[24] = 2000;
  assert.equal(volSpikes(closes, spiky)[24], true);
  // same spike on a down day -> not accumulation
  const down = [...closes];
  down[24] = down[23] - 1;
  assert.equal(volSpikes(down, spiky)[24], false);
  // missing volume -> no spike
  const missing = [...flat];
  missing[24] = null;
  assert.equal(volSpikes(closes, missing)[24], false);
});

test('volBreakouts flags closes above the prior 20-bar high on above-average volume', () => {
  const n = 25;
  const closes = Array.from({ length: n }, () => 100); // flat range
  const highs = Array.from({ length: n }, () => 100);
  const flat = Array.from({ length: n }, () => 1000);
  // last bar clears the 20-bar resistance (100) on average volume -> unconfirmed
  const breakout = [...closes];
  breakout[24] = 105;
  const hi = [...highs];
  hi[24] = 105;
  assert.ok(volBreakouts(breakout, hi, flat).every((s) => !s));
  // same breakout on 2000 vs the 1050 average -> confirmed
  const spiky = [...flat];
  spiky[24] = 2000;
  assert.equal(volBreakouts(breakout, hi, spiky)[24], true);
  // heavy volume without a price breakout -> nothing
  assert.equal(volBreakouts(closes, highs, spiky)[24], false);
  // warm-up bars never confirm
  assert.ok(volBreakouts(breakout, hi, spiky).slice(0, 20).every((s) => !s));
  // missing volume -> no confirmation
  const missing = [...flat];
  missing[24] = null;
  assert.equal(volBreakouts(breakout, hi, missing)[24], false);
});

test('adx measures trend strength and stays within 0-100', () => {
  const highs = up.map((c) => c + 1);
  const lows = up.map((c) => c - 1);
  const a = adx(highs, lows, up);
  // bar 0 has no previous close: no true range, no value
  assert.equal(a[0], null);
  assert.ok(a.every((v) => v === null || (v >= 0 && v <= 100)));
  // steady uptrend: +DM dominates, ADX converges toward 100 (strong trend)
  assert.ok(a.at(-1) > 90);
  // flat prices: no range and no directional movement -> ADX 0
  const flat = Array.from({ length: 40 }, () => 100);
  assert.deepEqual(adx(flat, flat, flat), [null, ...Array(39).fill(0)]);
});

test('upStreaks counts consecutive up closes', () => {
  assert.deepEqual(upStreaks([100, 101, 102, 101, 103]), [0, 1, 2, 0, 1]);
  // a flat day is not up: it breaks the streak
  assert.deepEqual(upStreaks([100, 100, 101]), [0, 0, 1]);
});

test('hhHl flags rising swing structure over two 20-bar windows', () => {
  const n = 20;
  const highs = Array.from({ length: 60 }, (_, i) => i + 1);
  const lows = Array.from({ length: 60 }, (_, i) => i);
  const s = hhHl(highs, lows, n);
  // warm-up: no prior window to compare against yet
  assert.ok(s.slice(0, 2 * n - 1).every((v) => !v));
  // steady uptrend: every window sits above the prior one
  assert.ok(s.slice(2 * n - 1).every(Boolean));
  // flat range: neither highs nor lows rise
  const flatH = Array.from({ length: 60 }, () => 10);
  const flatL = Array.from({ length: 60 }, () => 9);
  assert.ok(hhHl(flatH, flatL, n).every((v) => !v));
});

test('heikinAshi smooths bars from the source OHLC', () => {
  const candles = [{ t: 0, o: 10, h: 12, l: 8, c: 11 }];
  // first bar: open = mean of source open/close, close = mean of OHLC
  const ha = heikinAshi(candles);
  assert.deepEqual({ o: ha[0].o, c: ha[0].c }, { o: 10.5, c: 10.25 });
  // high/low still cover the real wicks
  assert.equal(ha[0].h, 12);
  assert.equal(ha[0].l, 8);
  // second bar: open = mean of the previous HA open/close, close = mean of OHLC
  const ha2 = heikinAshi([...candles, { t: 1, o: 11, h: 14, l: 10, c: 13 }]);
  assert.equal(ha2[1].o, (10.5 + 10.25) / 2);
  assert.equal(ha2[1].c, (11 + 14 + 10 + 13) / 4);
  // a rising HA run keeps o == l or flat bodies: an up bar's open never exceeds its close
  assert.ok(ha2[1].c > ha2[1].o);
});

test('renko bricks span a fixed box and skip noise', () => {
  const day = (d) => d * 86400;
  // closes [100, 99.5, 102, 98.5]: mean 100 -> box = 1.0, base level = 100
  const candles = [
    { t: day(1), o: 100, h: 100, l: 100, c: 100 },
    { t: day(2), o: 100, h: 101, l: 99, c: 99.5 }, // inside the box: no brick
    { t: day(3), o: 100, h: 102, l: 100, c: 102 }, // two up bricks: 100->101->102
    { t: day(4), o: 102, h: 102, l: 98, c: 98.5 }, // three down bricks: 102->101->100->99
  ];
  const bricks = renko(candles, 0.01);
  assert.equal(bricks.length, 5);
  // up bricks: open at the bottom, close at the top, one box tall
  const up = bricks[0];
  assert.equal(up.o, 100);
  assert.equal(up.c, 101);
  assert.equal(up.h - up.l, 1);
  assert.equal(up.t, day(3));
  // the reversal bricks fall back down from the 102 top
  const down = bricks.at(-1);
  assert.equal(down.o, 100);
  assert.equal(down.c, 99);
  assert.equal(down.t, day(4));
  // degenerate prices produce nothing
  assert.deepEqual(renko([{ t: 0, o: 0, h: 0, l: 0, c: 0 }], 0.01), []);
  assert.deepEqual(renko([], 0.01), []);
});

test('kagi segments reverse only past the previous extreme', () => {
  const day = (d) => d * 86400;
  const closes = [100, 95, 105, 90, 110];
  // distinct o/h/l/c per candle so the bar's true source values are checkable
  const candles = closes.map((c, i) => ({ t: day(i + 1), o: c - 1, h: c + 2, l: c - 2, c }));
  const bars = kagi(candles);
  // one bar per source candle: flat start, yin 100->95, yang 95->105,
  // yin 105->90, then the in-progress yang 90->110
  assert.equal(bars.length, candles.length);
  // o/h/l/c carry the source candle's true values — the readout matches the
  // underlying stock, not the kagi segment
  bars.forEach((b, i) => {
    assert.equal(b.o, candles[i].o);
    assert.equal(b.h, candles[i].h);
    assert.equal(b.l, candles[i].l);
    assert.equal(b.c, candles[i].c);
  });
  // e is the segment extreme the zigzag turns at
  assert.deepEqual(bars.map((b) => b.e), closes);
  // every bar sits at its source candle's time, so the time axis stays true
  assert.deepEqual(bars.map((b) => b.t), candles.map((c) => c.t));
  // a reversal within one bar of noise never happens: flat closes give flat extremes
  const flat = [100, 100, 100].map((c, i) => ({ t: day(i), o: c, h: c, l: c, c }));
  const flatBars = kagi(flat);
  assert.equal(flatBars.length, 3);
  assert.deepEqual(flatBars.map((b) => b.e), [100, 100, 100]);
  // a quiet close inside the phase keeps the old extreme: e stays at 95 while c is 97
  const quiet = [100, 95, 97].map((c, i) => ({ t: day(i), o: c, h: c, l: c, c }));
  const quietBars = kagi(quiet);
  assert.equal(quietBars[2].e, 95);
  assert.equal(quietBars[2].c, 97);
  assert.deepEqual(kagi([]), []);
});

test('backtest measures forward returns and direction wins', () => {
  const closes = [100, 90, 80, 85, 95];
  // signal at bar 1 -> close[3]=85: return 85/90-1, price fell so no win
  const bt = backtest(closes, [0, 1, 0, 0, 0], 1, 2);
  assert.equal(bt.count, 1);
  assert.ok(Math.abs(bt.avg - (85 / 90 - 1)) < 1e-9);
  assert.equal(bt.wins, 0);
  // a signal on the last usable bar is excluded (no forward data)
  assert.equal(backtest(closes, [0, 0, 0, 0, 1], 1, 2).count, 0);
  // overvalued win = price fell after the signal
  const down = [100, 90, 80, 70, 60];
  assert.equal(backtest(down, [-1, 0, 0, 0, 0], -1, 2).wins, 1);
});