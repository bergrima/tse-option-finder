import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const positionsUrl = moduleUrl('../lib/positions.ts');
const { sizeBullCallByMaxLoss } = await import(moduleUrl('../lib/bull-call-risk-sizing.ts',
  (source) => source.replace("'./positions'", JSON.stringify(positionsUrl))));

const long = { id: 'long', ticker: 'ضخود', type: 'call', market: 'بورس', contractSize: 1000, strikePrice: 500, ask: 100, askVolume: 8 };
const short = { id: 'short', ticker: 'ضخود۲', type: 'call', market: 'بورس', contractSize: 1000, strikePrice: 600, bid: 60, bidVolume: 5 };
const one = sizeBullCallByMaxLoss(long, short, 40_415, 'stock');
assert.equal(one.quantity, 1);
assert.equal(one.maxLoss, 40_415);
assert.equal(one.maxProfit, 56_285);
assert.equal(one.buyPayment, 100_103);
assert.equal(one.sellProceeds, 59_938);
assert.equal(sizeBullCallByMaxLoss(long, short, 40_414, 'stock').quantity, 0);
assert.equal(sizeBullCallByMaxLoss(long, short, 202_074, 'stock').quantity, 5);
assert.equal(sizeBullCallByMaxLoss(long, short, 202_074, 'stock').maxLoss, 202_074);
assert.equal(sizeBullCallByMaxLoss(long, short, 202_074, 'stock').maxProfit, 281_426);
assert.equal(sizeBullCallByMaxLoss(long, { ...short, bidVolume: 0 }, 1_000_000, 'stock').quantity, 0);
assert.equal(sizeBullCallByMaxLoss(long, short, 0, 'stock'), null);
assert.equal(sizeBullCallByMaxLoss(long, { ...short, contractSize: 500 }, 100_000, 'stock'), null);
console.log('Bull Call Spread sizing respects entry commissions, risk budget, and both order-book depths.');
