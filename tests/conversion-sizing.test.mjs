import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const positionsUrl = moduleUrl('../lib/positions.ts');
const { sizeConversionByInvestment } = await import(moduleUrl('../lib/conversion-sizing.ts',
  (source) => source.replace("'./positions'", JSON.stringify(positionsUrl))));

const call = { id: 'call', type: 'call', ticker: 'ضخود', underlying: 'خودرو', underlyingInsCode: '123',
  market: 'بورس', contractSize: 1000, strikePrice: 120, bid: 10, bidVolume: 3 };
const put = { id: 'put', type: 'put', ticker: 'طخود', underlying: 'خودرو', underlyingInsCode: '123',
  market: 'بورس', contractSize: 1000, strikePrice: 120, ask: 20, askVolume: 3 };
const input = { call, put, underlyingPrice: 100, assetKind: 'stock', executableVolume: 3 };
const two = sizeConversionByInvestment({ ...input, budget: 220_806 });
assert.equal(two.quantity, 2);
assert.equal(two.underlyingUnits, 2000);
assert.equal(two.totalInvestment, 220_806);
assert.equal(two.remainingBudget, 0);
assert.equal(sizeConversionByInvestment({ ...input, budget: 220_805 }).quantity, 1);
assert.equal(sizeConversionByInvestment({ ...input, budget: 1_000_000 }).quantity, 3);
const cashMargin = sizeConversionByInvestment({ ...input, initialMarginPerContract: 20_000, budget: 261_612 });
assert.equal(cashMargin.quantity, 2);
assert.equal(cashMargin.initialMargin, 40_000);
assert.equal(cashMargin.totalInvestment, 260_806);
const frozen = sizeConversionByInvestment({ ...input, underlyingCostBasis: 100, budget: 220_806 });
assert.equal(frozen.quantity, 2);
assert.equal(frozen.totalInvestment, 220_063);
assert.equal(sizeConversionByInvestment({ ...input, put: { ...put, askVolume: 1 }, budget: 1_000_000 }).quantity, 1);
assert.equal(sizeConversionByInvestment({ ...input, executableVolume: 1, budget: 1_000_000 }).quantity, 1);
assert.equal(sizeConversionByInvestment({ ...input, put: { ...put, contractSize: 500 }, budget: 1_000_000 }), null);
assert.equal(sizeConversionByInvestment({ ...input, budget: 0 }), null);
const ratio = sizeConversionByInvestment({ ...input, executableVolume: 1, callContracts: 1, putContracts: 2, budget: 1_000_000 });
assert.equal(ratio.quantity, 1);
assert.equal(ratio.callQuantity, 1);
assert.equal(ratio.putQuantity, 2);
assert.equal(ratio.underlyingUnits, 1000);
assert.equal(sizeConversionByInvestment({ ...input, callContracts: 2, putContracts: 1, budget: 1_000_000 }), null);
console.log('Conversion sizing respects total fee-aware investment, contract size, budget, and available volume.');
