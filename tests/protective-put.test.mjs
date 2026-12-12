import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const protectivePutUrl = moduleUrl('../lib/protective-put.ts', (source) => source
  .replace("import { getMaturityKey, type OptionRow, type UnderlyingOrderBook } from '@/domain/market';", "const getMaturityKey = (row) => `${row.maturity}|${row.maturityJalali}|${row.daysToMaturity}`;")
  .replace("import type { AssetKind } from '@/lib/financial-api';", ''));
const { analyzeProtectivePut, nearestProtectivePuts } = await import(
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
  ownsUnderlying: false,
  assetVolume: 2000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true, buyQueue: false, sellQueue: false },
});
assert.equal(result.contractsRequired, 2);
assert.equal(result.insuredVolume, 2000);
assert.ok(Math.abs(result.costBasis - 1003.712) < 1e-9);
assert.ok(Math.abs(result.totalPremium - 200206) < 1e-9);
assert.ok(Math.abs(result.premiumToSpotPercent - 10.0103) < 1e-9);
assert.ok(Math.abs(result.breakEven - 1103.815) < 1e-9);
assert.ok(Math.abs(result.maxLoss - 318080) < 1e-6);
assert.equal(result.activeTrading, true);

const inconsistentFeedSize = analyzeProtectivePut(put(950, undefined, { contractSize: 1 }), {
  ownsUnderlying: true,
  ownedCostBasis: 1000,
  assetVolume: 3000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true },
});
assert.equal(inconsistentFeedSize.contractsRequired, 3);
assert.equal(inconsistentFeedSize.insuredVolume, 3000);

const partialContract = analyzeProtectivePut(put(950), {
  ownsUnderlying: false,
  assetVolume: 1500,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true },
});
assert.equal(partialContract.activeTrading, false);
assert.match(partialContract.inactiveReasons.join(' '), /مضربی از اندازه قرارداد/);

const inactive = analyzeProtectivePut(put(950, undefined, { askVolume: 0, volume: 0 }), {
  ownsUnderlying: true,
  ownedCostBasis: 900,
  assetVolume: 1000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: false, buyQueue: false, sellQueue: true },
});
assert.equal(inactive.activeTrading, false);
assert.match(inactive.inactiveReasons.join(' '), /دارایی پایه/);
assert.match(inactive.inactiveReasons.join(' '), /حجم عرضه/);
assert.match(inactive.inactiveReasons.join(' '), /حجم معاملات/);

const lockedProfit = analyzeProtectivePut(put(1200, undefined, { ask: 10 }), {
  ownsUnderlying: true,
  ownedCostBasis: 800,
  assetVolume: 1000,
  spot: 1000,
  assetKind: 'stock',
  underlyingBook: { tradingActive: true },
});
assert.equal(lockedProfit.maxLoss, 0);

console.log('Protective Put strike selection, fee-aware basis, coverage, breakeven, max loss, and eligibility passed.');
