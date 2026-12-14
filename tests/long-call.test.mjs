import assert from 'node:assert/strict';
import test from 'node:test';
import { moduleUrl } from './module-loader.mjs';

const { longCallMetrics } = await import(moduleUrl('../lib/long-call.ts'));

test('Long Call uses Ask plus strike, and measures distance from the current underlying price', () => {
  assert.deepEqual(longCallMetrics(1100, 100, 1000), { breakEven: 1200, distancePercent: 20 });
  assert.deepEqual(longCallMetrics(900, 100, 1000), { breakEven: 1000, distancePercent: 0 });
  assert.deepEqual(longCallMetrics(800, 100, 1000), { breakEven: 900, distancePercent: -10 });
});

test('missing quotes never produce a fictitious breakeven or distance', () => {
  for (const [strike, ask] of [[1000, 0], [1000, -1], [1000, NaN], [1000, Infinity], [0, 100], [NaN, 100]]) {
    const result = longCallMetrics(strike, ask, 1000);
    assert.ok(Number.isNaN(result.breakEven));
    assert.ok(Number.isNaN(result.distancePercent));
  }
  for (const spot of [0, -1, NaN, Infinity]) {
    const result = longCallMetrics(1000, 100, spot);
    assert.equal(result.breakEven, 1100);
    assert.ok(Number.isNaN(result.distancePercent));
  }
});
