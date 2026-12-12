import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const { conversionPayoffAt } = await import(moduleUrl('../lib/conversion-payoff.ts'));
const config = {
  strike: 120,
  totalEntryCost: 230_000,
  coveredUnits: 1_000,
  extraPutUnits: 1_000,
  underlyingBuyFeeRate: 0.003712,
  settlementFeeRate: 0.0055,
};
const floor = 120_000 * (1 - 0.0055) - 230_000;
assert.equal(conversionPayoffAt(config, 130), floor);
assert.equal(conversionPayoffAt(config, 120, true), floor);
assert.equal(conversionPayoffAt(config, 120), 120_000 - 230_000);
assert.equal(conversionPayoffAt(config, 0), floor + 120_000 * (1 - 0.0055));
assert.ok(conversionPayoffAt(config, 50) > floor);
assert.equal(conversionPayoffAt({ ...config, extraPutUnits: 0 }, 0), floor);
console.log('Conversion payoff separates the guaranteed floor from fee-aware extra-put ITM profit.');
