import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchStocks } from '../src/lib/stocksearch.js';

const stocks = [
  { symbol: 'SHOP.TO', name: 'SHOPIFY INC.' },
  { symbol: 'ENB.TO', name: 'ENBRIDGE INC.' },
  { symbol: 'AAPL.TO', name: 'APPLE CDR (CAD HEDGED)' },
  { symbol: 'ABCT.V', name: 'ABC VENTURES' },
  { symbol: 'XYZ.TO', name: null },
];

test('symbol prefix matches, case-insensitive', () => {
  assert.deepEqual(searchStocks(stocks, 'sh').map((s) => s.symbol), ['SHOP.TO']);
  assert.deepEqual(searchStocks(stocks, 'aapl').map((s) => s.symbol), ['AAPL.TO']);
});

test('name substring matches when the symbol does not', () => {
  assert.deepEqual(searchStocks(stocks, 'abc').map((s) => s.symbol), ['ABCT.V']);
  assert.deepEqual(searchStocks(stocks, 'ventures').map((s) => s.symbol), ['ABCT.V']);
});

test('symbol-prefix matches come before name matches', () => {
  assert.deepEqual(searchStocks(stocks, 'a').map((s) => s.symbol), ['AAPL.TO', 'ABCT.V']);
});

test('empty or whitespace query returns nothing', () => {
  assert.deepEqual(searchStocks(stocks, ''), []);
  assert.deepEqual(searchStocks(stocks, '   '), []);
});

test('results are capped at the limit', () => {
  assert.equal(searchStocks(stocks, 'a', 1).length, 1);
});

test('entries with a null name do not throw', () => {
  assert.doesNotThrow(() => searchStocks(stocks, 'zzz'));
  assert.equal(searchStocks(stocks, 'xyz').length, 1);
});