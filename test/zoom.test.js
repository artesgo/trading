import { test } from 'node:test';
import assert from 'node:assert';
import { keyTarget, panWindow, remapWindow, zoomWindow } from '../src/lib/zoom.js';

const N = 100;
const MIN = 20;

test('zooming at the cursor keeps the bar under it fixed', () => {
  const next = zoomWindow({ lo: 0, hi: N }, 0.5, -1, N, MIN); // deltaY < 0 = zoom in
  const anchor = 0.5 * N; // bar index under the cursor
  const frac = (anchor - next.lo) / (next.hi - next.lo);
  assert.ok(Math.abs(frac - 0.5) < 1e-9);
});

test('zooming at the left edge of the window pins that edge', () => {
  const next = zoomWindow({ lo: 30, hi: 80 }, 0, -1, N, MIN);
  assert.strictEqual(next.lo, 30);
});

test('zooming out at the data right edge pins hi at n', () => {
  const next = zoomWindow({ lo: 60, hi: N }, 1, 1, N, MIN);
  assert.strictEqual(next.hi, N);
});

test('window stays inside the data range and never below the min span', () => {
  const cases = [
    [0, N, 0, -1],
    [0, N, 1, -1],
    [0, 25, 0.5, 1],
    [80, N, 0.5, -1],
    [0, N, 0.5, 1],
  ];
  for (const [lo, hi, frac, d] of cases) {
    const next = zoomWindow({ lo, hi }, frac, d, N, MIN);
    assert.ok(next.lo >= 0 && next.hi <= N, `out of range: ${JSON.stringify(next)}`);
    assert.ok(next.hi - next.lo >= MIN - 1e-9, `span too small: ${JSON.stringify(next)}`);
  }
});

test('repeated zoom-in settles at the min span around the anchor', () => {
  let win = { lo: 0, hi: N };
  for (let k = 0; k < 20; k++) win = zoomWindow(win, 0.5, -1, N, MIN);
  assert.ok(Math.abs(win.hi - win.lo - MIN) < 1e-9);
  assert.ok(Math.abs((win.lo + win.hi) / 2 - 50) < 1e-6);
});

test('datasets shorter than the min span never zoom in', () => {
  const next = zoomWindow({ lo: 0, hi: 5 }, 0.5, -1, 5, MIN);
  assert.strictEqual(next.hi - next.lo, 5);
});

test('panning shifts the window by the given bars, keeping the span', () => {
  assert.deepStrictEqual(panWindow({ lo: 50, hi: 80 }, 10, N), { lo: 60, hi: 90 });
  assert.deepStrictEqual(panWindow({ lo: 50, hi: 80 }, -10, N), { lo: 40, hi: 70 });
});

test('panning clamps at both ends of the data range', () => {
  assert.deepStrictEqual(panWindow({ lo: 5, hi: 25 }, -10, N), { lo: 0, hi: 20 });
  assert.deepStrictEqual(panWindow({ lo: 70, hi: 95 }, 10, N), { lo: 75, hi: N });
});

test('a full-range window cannot pan', () => {
  assert.deepStrictEqual(panWindow({ lo: 0, hi: N }, 10, N), { lo: 0, hi: N });
  assert.deepStrictEqual(panWindow({ lo: 0, hi: N }, -10, N), { lo: 0, hi: N });
});

test('w/s zoom around the window centre, a/d pan by a tenth of the span', () => {
  const cur = { lo: 20, hi: 60 };
  const zin = keyTarget(cur, 'w', N, MIN);
  assert.ok(zin.hi - zin.lo < cur.hi - cur.lo, 'w should zoom in');
  assert.ok(Math.abs((zin.lo + zin.hi) / 2 - 40) < 1e-9, 'w keeps the centre');
  const zout = keyTarget(cur, 's', N, MIN);
  assert.ok(zout.hi - zout.lo > cur.hi - cur.lo, 's should zoom out');
  const d = keyTarget(cur, 'd', N, MIN);
  assert.ok(Math.abs(d.lo - 24) < 1e-9 && Math.abs(d.hi - 64) < 1e-9, 'd pans right');
  const a = keyTarget(cur, 'a', N, MIN);
  assert.ok(Math.abs(a.lo - 16) < 1e-9 && Math.abs(a.hi - 56) < 1e-9, 'a pans left');
  assert.strictEqual(keyTarget(cur, 'q', N, MIN), null, 'other keys are ignored');
});

test('remapping to folded bars keeps the window on the same date range', () => {
  // daily bars one day apart; the folded set keeps every 5th bar
  const daily = Array.from({ length: 100 }, (_, i) => ({ t: i * 86400 }));
  const folded = daily.filter((_, i) => i % 5 === 0);
  const win = remapWindow(daily, folded, 20, 60);
  assert.strictEqual(folded[win.lo].t, daily[20].t, 'left edge lands on the old left date');
  assert.ok(folded[win.hi - 1].t <= daily[59].t, 'right edge stops at the old right date');
  assert.ok(folded[Math.min(win.hi, folded.length - 1)] === undefined || folded[win.hi].t > daily[59].t, 'nothing past the old right date');
});

test('remapping a full-range window stays full range', () => {
  const daily = Array.from({ length: 100 }, (_, i) => ({ t: i * 86400 }));
  const folded = daily.filter((_, i) => i % 5 === 0);
  const win = remapWindow(daily, folded, 0, 100);
  assert.deepStrictEqual(win, { lo: 0, hi: folded.length });
});

test('remapping refuses sets too small to map', () => {
  const daily = Array.from({ length: 100 }, (_, i) => ({ t: i * 86400 }));
  assert.strictEqual(remapWindow(daily, [{ t: 0 }], 0, 50), null);
  assert.strictEqual(remapWindow([{ t: 0 }], daily, 0, 50), null);
});