import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExport, parseImport, APP_ID } from '../src/lib/dataio.js';

const trade = { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' };

test('buildExport parses trade journals into arrays and keeps other keys verbatim', () => {
  const data = buildExport({
    ticker: 'AAPL',
    watchlist: 'AAPL, MSFT',
    'trades:AAPL': JSON.stringify([trade]),
  });
  assert.equal(data.app, APP_ID);
  assert.equal(data.ticker, 'AAPL');
  assert.equal(data.watchlist, 'AAPL, MSFT');
  assert.deepEqual(data['trades:AAPL'], [trade]);
});

test('parseImport maps a valid file back to localStorage-ready pairs', () => {
  const text = JSON.stringify(
    buildExport({ ticker: 'AAPL', watchlist: 'AAPL', 'trades:AAPL': JSON.stringify([trade, { ...trade, id: 'b', side: 'Sell', from: 'a' }]) })
  );
  assert.deepEqual(parseImport(text), {
    ticker: 'AAPL',
    watchlist: 'AAPL',
    'trades:AAPL': JSON.stringify([trade, { ...trade, id: 'b', side: 'Sell', from: 'a' }]),
  });
});

test('parseImport rejects non-exports and bad shapes', () => {
  assert.throws(() => parseImport('not json'), /valid JSON/);
  assert.throws(() => parseImport(JSON.stringify({ hello: 1 })), /not a trading export/);
  assert.throws(() => parseImport(JSON.stringify([1, 2])), /not a trading export/);
  assert.throws(() => parseImport(JSON.stringify({ app: APP_ID, watchlist: 42 })), /watchlist must be a string/);
  assert.throws(() => parseImport(JSON.stringify({ app: APP_ID, 'trades:AAPL': {} })), /must be an array/);
  assert.throws(() => parseImport(JSON.stringify({ app: APP_ID, 'trades:': [] })), /bad trades key/);
});

test('parseImport rejects malformed trades (the file is user-supplied)', () => {
  const bad = (t) => JSON.stringify({ app: APP_ID, 'trades:AAPL': [t] });
  assert.throws(() => parseImport(bad({ ...trade, date: 'yesterday' })), /invalid trade/);
  assert.throws(() => parseImport(bad({ ...trade, qty: '10' })), /invalid trade/);
  assert.throws(() => parseImport(bad({ ...trade, qty: 0 })), /invalid trade/);
  assert.throws(() => parseImport(bad({ ...trade, side: 'Hold' })), /invalid trade/);
  assert.throws(() => parseImport(bad({ ...trade, from: 5 })), /invalid trade/);
});

test('parseImport skips unknown keys and tolerates an empty file', () => {
  assert.deepEqual(parseImport(JSON.stringify({ app: APP_ID, version: 1, exportedAt: 'x', future: { a: 1 } })), {});
});