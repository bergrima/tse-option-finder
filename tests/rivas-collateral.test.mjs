import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const { conversionOrderCollateral } = await import(moduleUrl('../lib/rivas-collateral.ts'));
const call = { ticker: 'ضهرم1000', underlying: 'اهرم', underlyingInsCode: '123', maturity: '2027-01-20', strikePrice: 120000, contractSize: 1000 };
const stock = { kind: 'stock', sourceId: '' };
assert.deepEqual(conversionOrderCollateral(stock, undefined, call, 3), { kind: 'stock', ticker: 'اهرم', quantity: 3000 });
assert.deepEqual(conversionOrderCollateral({ kind: 'cash' }, undefined, call, 3), { kind: 'cash' });
const holding = { id: 'saved', available: 3000, position: { underlyingInsCode: '123', expiry: call.maturity },
  leg: { side: 'buy', kind: 'call', ticker: 'ضهرم900', strike: 110000, contractSize: 1000 } };
const option = { kind: 'option', sourceId: 'saved' };
assert.deepEqual(conversionOrderCollateral(option, holding, call, 3), { kind: 'option', ticker: 'ضهرم900', quantity: 3 });
assert.equal(conversionOrderCollateral(option, holding, call, 4), null);
assert.equal(conversionOrderCollateral(option, { ...holding, available: NaN }, call, 3), null);
assert.equal(conversionOrderCollateral(option, { ...holding, position: { ...holding.position, expiry: '2027/01/20' } }, call, 3)?.kind, 'option');
assert.equal(conversionOrderCollateral(option, undefined, call, 3), null);
assert.equal(conversionOrderCollateral({ ...option, sourceId: '' }, holding, call, 3), null);
assert.equal(conversionOrderCollateral(option, { ...holding, position: { ...holding.position, underlyingInsCode: '456' } }, call, 3), null);
assert.equal(conversionOrderCollateral(option, { ...holding, position: { ...holding.position, expiry: '2027-02-20' } }, call, 3), null);
assert.equal(conversionOrderCollateral(option, { ...holding, leg: { ...holding.leg, kind: 'put' } }, call, 3), null);
assert.equal(conversionOrderCollateral(option, { ...holding, leg: { ...holding.leg, strike: call.strikePrice } }, call, 3), null);
assert.equal(conversionOrderCollateral(option, { ...holding, leg: { ...holding.leg, contractSize: 100 } }, call, 3), null);
const stockHolding = { ...holding, leg: { ...holding.leg, kind: 'stock', ticker: 'اهرم' } };
assert.deepEqual(conversionOrderCollateral({ ...stock, sourceId: 'saved' }, stockHolding, call, 3), { kind: 'stock', ticker: 'اهرم', quantity: 3000 });
for (const quantity of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER]) assert.equal(conversionOrderCollateral(stock, undefined, call, quantity), null);
