import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePortfolio, dividendMarks, tradeMarks, tradePairs } from '../src/lib/portfolio.js';

// epoch seconds for a UTC date, matching the ex-date conversion in the app
const ts = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.t.id, r]));

test('buy P/L is unrealized vs the live price; n/a when no price', () => {
  const trades = [{ id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' }];
  assert.equal(computePortfolio(trades, [], 110).rows[0].pl, 100); // (110-100)*10
  assert.equal(computePortfolio(trades, [], null).rows[0].pl, null);
});

test('sell P/L is realized against the entry cost of the shares sold (FIFO, oldest lot first)', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 10, price: 120, date: '2026-02-01' },
    { id: 'c', side: 'Sell', qty: 10, price: 130, date: '2026-03-01' },
  ];
  const r = byId(computePortfolio(trades, [], 140).rows).c;
  assert.equal(r.basis, 100); // FIFO consumed lot a
  assert.equal(r.pl, 300); // (130-100)*10
});

test('a sell tagged from a buy row consumes only that lot', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 10, price: 120, date: '2026-02-01' },
    { id: 'c', side: 'Sell', qty: 10, price: 130, date: '2026-03-01', from: 'b' },
  ];
  const r = byId(computePortfolio(trades, [], 140).rows);
  assert.equal(r.c.basis, 120); // the tagged lot's entry price, not the average
  assert.equal(r.c.pl, 100); // (130-120)*10
  assert.equal(r.b.held, 0); // only the clicked row is marked sold
  assert.equal(r.a.held, 10);
});

test('a fully sold buy row shows no live P/L; the realized P/L sits on the sell row', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'c', side: 'Sell', qty: 10, price: 130, date: '2026-02-01', from: 'a' },
  ];
  const r = byId(computePortfolio(trades, [], 140).rows);
  assert.equal(r.a.held, 0);
  assert.equal(r.a.pl, 0); // no phantom (current - entry) on shares no longer held
  assert.equal(r.c.pl, 300);
});

test('dividends are attributed to the lots held on the ex-date', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'c', side: 'Sell', qty: 10, price: 120, date: '2026-03-01' },
  ];
  const dividends = [
    { t: ts(2026, 2, 15), a: 2 }, // held: lot a earns 20
    { t: ts(2026, 4, 15), a: 2 }, // sold before this: nothing earned
  ];
  const { rows, divCount, divTotal } = computePortfolio(trades, dividends, 130);
  assert.equal(divCount, 1);
  assert.equal(divTotal, 20);
  const r = byId(rows);
  assert.equal(r.a.earned, 20);
  assert.equal(r.c.earned, 0); // sell rows earn nothing themselves
});

test('dividend lots are consumed FIFO, so the oldest buy earns first', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 10, price: 120, date: '2026-01-15' },
    { id: 'c', side: 'Sell', qty: 10, price: 110, date: '2026-02-01' }, // consumes lot a
  ];
  const dividends = [{ t: ts(2026, 2, 15), a: 3 }]; // only lot b is held
  const { rows, divTotal } = computePortfolio(trades, dividends, 115);
  const r = byId(rows);
  assert.equal(r.a.earned, 0);
  assert.equal(r.b.earned, 30);
  assert.equal(divTotal, 30);
});

test('qty reports the shares still held', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 5, price: 120, date: '2026-01-10' },
    { id: 'c', side: 'Sell', qty: 3, price: 110, date: '2026-02-01' },
  ];
  assert.equal(computePortfolio(trades, [], 130).qty, 12);
  assert.equal(computePortfolio([], [], 130).qty, 0);
});

test('held reports the shares of each lot still held after all trades', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 10, price: 120, date: '2026-01-15' },
    { id: 'c', side: 'Sell', qty: 10, price: 110, date: '2026-02-01' }, // FIFO consumes lot a
  ];
  const r = byId(computePortfolio(trades, [], 115).rows);
  assert.equal(r.a.held, 0); // fully consumed by the sell
  assert.equal(r.b.held, 10); // untouched
  assert.equal(r.c.held, 0); // a sell row holds no shares
});

test('per-trade earned dividends sum to the reported total', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 5, price: 120, date: '2026-01-10' },
  ];
  const dividends = [
    { t: ts(2026, 2, 15), a: 2 }, // 15 sh held -> 30
    { t: ts(2026, 5, 15), a: 1 }, // 15 sh held -> 15
  ];
  const { rows, divTotal } = computePortfolio(trades, dividends, 130);
  const earned = rows.filter((r) => r.t.side === 'Buy').reduce((s, r) => s + r.earned, 0);
  assert.equal(divTotal, 45);
  assert.equal(earned, divTotal);
});

test('tradeMarks maps trades onto bars: exact date, else the prior bar, older trades skipped', () => {
  const dates = ['2026-01-05', '2026-01-06', '2026-01-09'];
  const trades = [
    { id: 'a', side: 'Buy', date: '2026-01-06' },  // exact match
    { id: 'b', side: 'Sell', date: '2026-01-07' }, // no bar that day: prior bar
    { id: 'c', side: 'Buy', date: '2025-12-01' },  // older than the chart: skipped
  ];
  const m = tradeMarks(trades, dates);
  assert.deepEqual(m.map((x) => x.i), [1, 1]);
  assert.deepEqual(m.map((x) => x.t.id), ['a', 'b']);
});

test('dividendMarks maps ex-dates onto bars: exact date, else the prior bar, outside the range skipped', () => {
  const dates = ['2026-01-05', '2026-01-06', '2026-01-09'];
  const dividends = [
    { t: ts(2026, 1, 6), a: 0.25 },  // exact match
    { t: ts(2026, 1, 7), a: 0.25 },  // no bar that day: prior bar
    { t: ts(2025, 12, 1), a: 0.25 }, // older than the chart: skipped
  ];
  const m = dividendMarks(dividends, dates);
  assert.deepEqual(m.map((x) => x.i), [1, 1]);
  assert.deepEqual(m.map((x) => x.a), [0.25, 0.25]);
});

test('tradePairs matches sells to consumed buys: from-tag first, then FIFO, partial consumption included', () => {
  const trades = [
    { id: 'a', side: 'Buy', qty: 10, price: 100, date: '2026-01-01' },
    { id: 'b', side: 'Buy', qty: 10, price: 120, date: '2026-02-01' },
    { id: 'c', side: 'Sell', qty: 10, price: 130, date: '2026-03-01' }, // FIFO consumes a
    { id: 'd', side: 'Buy', qty: 5, price: 140, date: '2026-03-15' },
    { id: 'e', side: 'Sell', qty: 7, price: 150, date: '2026-04-01', from: 'd' }, // d (5 sh) then b (2 sh)
    { id: 'f', side: 'Sell', qty: 8, price: 160, date: '2026-05-01' }, // consumes the rest of b
    { id: 'g', side: 'Sell', qty: 5, price: 170, date: '2026-06-01' }, // nothing left: no pair
  ];
  const pairs = tradePairs(trades);
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs[0].buys.map((t) => t.id), ['a']);
  assert.deepEqual(pairs[1].buys.map((t) => t.id), ['d', 'b']);
  assert.deepEqual(pairs[2].buys.map((t) => t.id), ['b']);
});