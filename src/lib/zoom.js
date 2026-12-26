// Chart horizontal-zoom window math. Given the current window, the cursor
// position across the plot (0..1), and the scroll direction, return the new
// window: the bar under the cursor stays put, the span grows/shrinks by the
// zoom factor, and the result is clamped to the data range.
export function zoomWindow(cur, frac, deltaY, n, minSpan) {
  const factor = deltaY > 0 ? 1.2 : 1 / 1.2;
  const span = Math.min(n, Math.max(Math.min(n, minSpan), (cur.hi - cur.lo) * factor));
  const anchor = cur.lo + frac * (cur.hi - cur.lo);
  let lo = anchor - frac * span;
  if (lo < 0) lo = 0;
  if (lo + span > n) lo = n - span;
  return { lo, hi: lo + span };
}

// Shift the window by `shift` bars (positive = toward newer data), keeping the
// span; clamped to the data range. A full-range window can't move.
export function panWindow(cur, shift, n) {
  const span = Math.min(cur.hi - cur.lo, n);
  let lo = cur.lo + shift;
  if (lo < 0) lo = 0;
  if (lo + span > n) lo = n - span;
  return { lo, hi: lo + span };
}

// Re-anchor a zoom window onto a bar set that re-indexed the same data
// (renko/kagi fold bars). Keeps the dates the window covered: the old edges'
// times locate the new indices. Returns null when either set is too small.
export function remapWindow(oldBars, newBars, lo, hi) {
  if (oldBars.length < 2 || newBars.length < 2) return null;
  const clamp = (i) => Math.min(oldBars.length - 1, Math.max(0, Math.floor(i)));
  const t0 = oldBars[clamp(lo)].t;
  const t1 = oldBars[clamp(Math.ceil(hi) - 1)].t;
  const firstAt = (v) => {
    let a = 0;
    let b = newBars.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (newBars[m].t < v) a = m + 1;
      else b = m;
    }
    return a;
  };
  const lo2 = firstAt(t0);
  const hi2 = firstAt(t1 + 1); // include every new bar up to the old right edge
  return { lo: Math.min(lo2, newBars.length - 1), hi: Math.min(Math.max(hi2, lo2 + 1), newBars.length) };
}

// WASD keyboard nav: w/s zoom around the window centre, a/d pan sideways by
// 10% of the span. Returns null for keys it doesn't handle.
export function keyTarget(cur, key, n, minSpan) {
  if (key === 'w') return zoomWindow(cur, 0.5, -1, n, minSpan);
  if (key === 's') return zoomWindow(cur, 0.5, 1, n, minSpan);
  const shift = (cur.hi - cur.lo) * 0.1;
  if (key === 'a') return panWindow(cur, -shift, n);
  if (key === 'd') return panWindow(cur, shift, n);
  return null;
}