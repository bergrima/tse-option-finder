import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleUrl } from './module-loader.mjs';

const { currentPositionValue } = await import(moduleUrl('../lib/positions.ts'));
const { positionExitOrders } = await import(moduleUrl('../lib/position-exit-orders.ts'));
const now = Date.parse('2026-11-02T08:00:00Z');
const fetchedAt = new Date(now).toISOString();
const makeLeg = (kind, side, ticker, quantity = 2) => ({
  id: ticker, kind, side, ticker, quantity, contractSize: kind === 'stock' ? 1 : 1000,
  strike: kind === 'stock' ? 0 : 1000, entryPrice: 100, entryMode: 'auto', entryBasis: 'unit',
  market: 'بورس', entryFee: 0, exerciseFee: 0, manualMark: null,
});
const position = {
  id: 'exit', name: 'خروج', strategy: 'conversion', underlying: 'اهرم', underlyingInsCode: '123',
  assetKind: 'equity-etf', openedOn: '2026-11-01', expiry: '2026-12-16',
  legs: [makeLeg('stock', 'buy', 'اهرم', 2000), makeLeg('call', 'sell', 'کال'), makeLeg('put', 'buy', 'پوت')],
  extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: null, notes: '',
};
const book = { insCode: '123', bid: 1000, bidVolume: 10000, ask: 1010, askVolume: 10000, fetchedAt, marketDate: '20261102' };
const rows = position.legs.filter(leg => leg.kind !== 'stock').map(leg => ({
  id: leg.id, ticker: leg.ticker, type: leg.kind, underlying: 'اهرم', underlyingInsCode: '123',
  maturity: position.expiry, strikePrice: leg.strike, contractSize: 1000,
  bid: 90, ask: 110, bidVolume: 20, askVolume: 20, quoteFetchedAt: fetchedAt,
}));
const market = { rows, book, fetchedAt, healthy: true, optionSessionOpen: true, now };

test('exit drafts reverse every leg at the executable side without multiplying contract counts', () => {
  const current = currentPositionValue(position, market);
  assert.deepEqual(current.liveExitIssues, []);
  const drafts = positionExitOrders(position, current);
  assert.deepEqual(drafts.map(({ order }) => order), [
    { side: 'buy', ticker: 'کال', price: 110, quantity: 2 },
    { side: 'sell', ticker: 'اهرم', price: 1000, quantity: 2000 },
    { side: 'sell', ticker: 'پوت', price: 90, quantity: 2 },
  ]);
  assert.equal(drafts[0].option, rows[0]);
  assert.equal(drafts[1].insCode, '123');
  assert.ok(drafts.every(({ order }) => !order.collateral && !order.collateralTicker));
});

test('exit drafts use market prices even with manual marks and consolidate duplicate contracts', () => {
  const duplicate = { ...position, legs: [
    { ...position.legs[2], manualMark: 999 }, { ...position.legs[2], id: 'second', quantity: 3 },
  ] };
  const current = currentPositionValue(duplicate, market);
  const drafts = positionExitOrders(duplicate, current);
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].order, { side: 'sell', ticker: 'پوت', price: 90, quantity: 5 });
  assert.equal(duplicate.legs[0].quantity, 2);
});

test('exit drafts include the actual fixed-income holding at Bid with its verification identifier', () => {
  const hedged = { ...position, fixedIncome: { capital: 10000, dailyRatePercent: 0.1, holding: { symbol: 'لبخند', units: 15 } } };
  const fundBook = { insCode: '456', fundSymbol: 'لبخند', assetKind: 'fixed-income-etf', bid: 1200, bidVolume: 20, ask: 1210, fetchedAt, marketDate: '20261102' };
  const current = currentPositionValue(hedged, { ...market, fundBook });
  assert.deepEqual(current.liveExitIssues, []);
  const drafts = positionExitOrders(hedged, current, fundBook);
  assert.deepEqual(drafts.at(-1), {
    key: 'fund', kind: 'fund', insCode: '456',
    order: { side: 'sell', ticker: 'لبخند', price: 1200, quantity: 15 },
  });
});

test('missing quotes remain unavailable instead of using entry or manual prices', () => {
  const current = currentPositionValue(position, { ...market, rows: [], book: undefined });
  assert.equal(current.liveExitProfit, null);
  const drafts = positionExitOrders(position, current);
  assert.ok(drafts.every(({ order }) => order.price === 0));
  assert.ok(drafts.every(({ option }) => option === undefined));
});
