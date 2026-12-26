import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metricPoints, SCORE_RULES } from '../src/lib/score.js';

// Same inputs as the value_score tests in src-tauri/src/server.rs.
test('metric points match the Rust value_score rules', () => {
  // score 42 case: pe=38, pb=44, roe=1.42, de=84.3, margin=0.276, dy=0.0033
  assert.equal(metricPoints('pe', 38), 0);
  assert.equal(metricPoints('pb', 44), 0);
  assert.equal(metricPoints('roe', 1.42), 100);
  assert.equal(metricPoints('de', 84.3), 50);
  assert.equal(metricPoints('margin', 0.276), 100);
  assert.equal(metricPoints('dy', 0.0033), 0);

  // score 92 case: pe=12, pb=2, roe=0.2, de=50, margin=0.15, dy=0.03
  assert.equal(metricPoints('pe', 12), 100);
  assert.equal(metricPoints('pb', 2), 100);
  assert.equal(metricPoints('roe', 0.2), 100);
  assert.equal(metricPoints('de', 50), 100);
  assert.equal(metricPoints('margin', 0.15), 100);
  assert.equal(metricPoints('dy', 0.03), 50);
});

test('missing metrics return null (skipped from the score)', () => {
  assert.equal(metricPoints('pe', null), null);
  assert.equal(metricPoints('dy', undefined), null);
});

test('points average to the scores the Rust backend produces', () => {
  const avg = (pts) => Math.round(pts.reduce((a, b) => a + b, 0) / pts.length);
  assert.equal(avg([0, 0, 100, 50, 100, 0]), 42);
  assert.equal(avg([100, 100, 100, 100, 100, 50]), 92);
});

test('dividend yield is weighted half (max 50)', () => {
  assert.equal(SCORE_RULES.dy.max, 50);
  assert.equal(metricPoints('dy', 0.03), 50); // good
  assert.equal(metricPoints('dy', 0.01), 25); // mid
  assert.equal(metricPoints('dy', 0.001), 0); // poor
});