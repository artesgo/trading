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