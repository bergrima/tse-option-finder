import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const protectivePutUrl = moduleUrl('../lib/protective-put.ts', (source) => source
  .replace("import { getMaturityKey, type OptionRow, type UnderlyingOrderBook } from '@/domain/market';", "const getMaturityKey = (row) => `${row.maturity}|${row.maturityJalali}|${row.daysToMaturity}`;")
  .replace("import type { AssetKind } from '@/lib/financial-api';", ''));
const { analyzeProtectivePut, nearestProtectivePuts, protectivePutOrderDrafts, protectivePutPayoffAt, protectivePutMaxLossDistance } = await import(
  protectivePutUrl
);

const put = (strikePrice, maturity = '2026/12/20', changes = {}) => ({
  id: `${maturity}-${strikePrice}`,
  ticker: `ضف-${strikePrice}`,
  type: 'put',
  underlying: 'فولاد',
  underlyingInsCode: '123',
  market: 'بورس',
  lastPrice: 100,
  bid: 99,
  bidVolume: 5,
  ask: 100,
  askVolume: 5,
  strikePrice,
  daysToMaturity: maturity === '2026/12/20' ? 36 : 66,
  maturity,
  maturityJalali: '',
  openInterest: 10,
  volume: 2,
  contractSize: 1000,
  underlyingLast: 1000,
  underlyingYesterday: 990,
  ...changes,
});

const rows = [700, 800, 900, 950, 1000, 1050, 1100, 1200, 1300].map((strike) => put(strike));
rows.push(...[850, 950, 1050, 1150].map((strike) => put(strike, '2027/01/20')));
const selected = nearestProtectivePuts(rows, 1000);
assert.deepEqual(selected.filter((row) => row.maturity === '2026/12/20').map((row) => row.strikePrice), [900, 950, 1050, 1100]);
assert.deepEqual(selected.filter((row) => row.maturity === '2027/01/20').map((row) => row.strikePrice), [850, 950, 1050, 1150]);

const result = analyzeProtectivePut(put(950), {
  assetVolume: 2000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true, buyQueue: false, sellQueue: false },
});
assert.equal(result.contractsRequired, 2);
assert.equal(result.insuredVolume, 2000);
assert.equal('costBasis' in result, false);
assert.ok(Math.abs(result.totalPremium - 200206) < 1e-9);
assert.ok(Math.abs(result.premiumToSpotPercent - 10.0103) < 1e-9);
assert.ok(Math.abs(result.breakEven - 1050.103) < 1e-9);
assert.ok(Math.abs(result.maxLoss - 210656) < 1e-6);
assert.ok(Math.abs(result.breakEvenDistancePercent - 5.0103) < 1e-9);
assert.equal(result.maxLossDistancePercent, -5);
assert.equal(result.activeTrading, true);

const payoff = {
  strike: result.option.strikePrice, breakEven: result.breakEven, units: 2000,
  exerciseCostTotal: (result.option.strikePrice - result.netExerciseProceedsPerShare) * 2000,
};
assert.ok(Math.abs(protectivePutPayoffAt(payoff, result.breakEven)) < 1e-6);
for (const price of [0, 100, 900, 949]) {
  assert.ok(Math.abs(protectivePutPayoffAt(payoff, price) + result.maxLoss) < 1e-6);
}
assert.ok(Math.abs(protectivePutPayoffAt(payoff, 950) + result.totalPremium) < 1e-6);
assert.ok(Math.abs(protectivePutPayoffAt(payoff, 950, true) + result.maxLoss) < 1e-6);
assert.ok(Math.abs(protectivePutPayoffAt(payoff, 1100) - 99794) < 1e-6);
assert.equal(protectivePutMaxLossDistance(950, 950), 0);
assert.equal(protectivePutMaxLossDistance(950, 900), 0);
assert.equal(protectivePutMaxLossDistance(950, 0), 0);
// The reference breakeven is independent of spot and of the amount insured.
const larger = analyzeProtectivePut(put(950), { assetVolume: 3000, spot: 1100, assetKind: 'stock', underlyingBook: { tradingActive: true } });
assert.equal(larger.breakEven, result.breakEven);
assert.ok(Math.abs(larger.maxLoss - result.maxLoss * 1.5) < 1e-6);
const etf = analyzeProtectivePut(put(950), { assetVolume: 2000, spot: 1000, assetKind: 'equity-etf', underlyingBook: { tradingActive: true } });
assert.equal(etf.breakEven, result.breakEven);
assert.ok(Math.abs(etf.maxLoss - 201156) < 1e-6);
const ifb = analyzeProtectivePut(put(950, undefined, { market: 'فرابورس' }), { assetVolume: 2000, spot: 1000, assetKind: 'stock', underlyingBook: { tradingActive: true } });
assert.ok(Math.abs(ifb.breakEven - 1050.102) < 1e-9);

const orderBook = { insCode: '123', tradingActive: true, ask: 1010, askVolume: 3000, last: 1000 };
const purchase = protectivePutOrderDrafts(result, 2000, orderBook);
assert.equal(purchase.ready, true);
assert.deepEqual(purchase.legs.map(leg => leg.order), [
  { side: 'buy', ticker: 'فولاد', price: 1010, quantity: 2000 },
  { side: 'buy', ticker: result.option.ticker, price: 100, quantity: 2 },
]);
assert.ok(purchase.legs.every(leg => !leg.disabled));
// Existing holdings require no new asset order, even when the asset has a buy queue.
const ownedOrders = protectivePutOrderDrafts(result, 2000, { ...orderBook, ask: 0, askVolume: 0, buyQueue: true, buyBlockedReason: 'صف خرید' });
assert.equal(ownedOrders.ready, true);
assert.equal(ownedOrders.legs[0].disabled, true);
assert.equal(ownedOrders.legs[1].disabled, false);
assert.equal(ownedOrders.legs[1].order.quantity, 2);
for (const book of [null, { ...orderBook, insCode: '456' }, { ...orderBook, tradingActive: false }]) {
  const blocked = protectivePutOrderDrafts(result, 2000, book);
  assert.equal(blocked.ready, false);
  assert.ok(blocked.legs.every(leg => leg.disabled));
}
// Optional share purchases must never disable valid insurance purchases.
for (const book of [{ ...orderBook, ask: 0 }, { ...orderBook, askVolume: 1999 },
  { ...orderBook, buyQueue: true }, { ...orderBook, buyBlockedReason: 'دامنه مجاز موجود نیست' }]) {
  const orders = protectivePutOrderDrafts(result, 2000, book);
  assert.equal(orders.ready, true);
  assert.equal(orders.legs[0].disabled, true);
  assert.equal(orders.legs[1].disabled, false);
}
for (const volume of [0, -1000, 1500, NaN, 2000.5]) {
  assert.equal(protectivePutOrderDrafts(result, volume, orderBook).ready, false);
}
for (const change of [{ ask: 0 }, { ask: 100.5 }, { askVolume: 1 }, { daysToMaturity: -1 }, { type: 'call' }]) {
  assert.equal(protectivePutOrderDrafts({ ...result, option: { ...result.option, ...change } }, 2000, orderBook).ready, false);
}

const inconsistentFeedSize = analyzeProtectivePut(put(950, undefined, { contractSize: 1 }), {
  assetVolume: 3000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true },
});
assert.equal(inconsistentFeedSize.contractsRequired, 3);
assert.equal(inconsistentFeedSize.insuredVolume, 3000);

const partialContract = analyzeProtectivePut(put(950), {
  assetVolume: 1500,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true },
});
assert.equal(partialContract.activeTrading, false);
assert.match(partialContract.inactiveReasons.join(' '), /مضربی از اندازه قرارداد/);

const inactive = analyzeProtectivePut(put(950, undefined, { askVolume: 0, volume: 0 }), {
  assetVolume: 1000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: false, buyQueue: false, sellQueue: true },
});
assert.equal(inactive.activeTrading, false);
assert.match(inactive.inactiveReasons.join(' '), /دارایی پایه/);
assert.match(inactive.inactiveReasons.join(' '), /حجم عرضه/);
assert.match(inactive.inactiveReasons.join(' '), /حجم معاملات/);

const inTheMoney = analyzeProtectivePut(put(1200, undefined, { ask: 10 }), {
  assetVolume: 1000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true },
});
assert.ok(Math.abs(inTheMoney.breakEven - 1210.0103) < 1e-9);
assert.ok(Math.abs(inTheMoney.maxLoss - 16610.3) < 1e-6);
assert.equal(inTheMoney.maxLossDistancePercent, 0);

console.log('Protective Put strike selection, strike-based insurance, chart reconciliation, optional share purchases, and eligibility passed.');
