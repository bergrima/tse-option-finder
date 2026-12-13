import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { moduleUrl } from '../tests/module-loader.mjs';

const { estimateHedgedStrikeReach, tehranMarketClock } = await import(moduleUrl('../lib/strike-reach.ts'));
const { marketAnalysisSignature } = await import(moduleUrl('../lib/market-analysis-cache.ts'));
const clock = tehranMarketClock(Date.parse('2026-12-13T06:30:00Z'));
const book = { assetKind: 'stock' };
const calls = Array.from({ length: 100 }, (_, id) => ({ id, strike: 900 + id * 3 }));
let baselineChecks = 0;
let optimizedChecks = 0;
function estimate(call) {
  return estimateHedgedStrikeReach(call.strike, 1000, '2027-01-17', book, clock);
}
function baseline() {
  let checksum = 0;
  for (let i = 0; i < calls.length; i++) {
    for (let j = i + 1; j < calls.length; j++) {
      baselineChecks++;
      if (estimate(calls[i])?.reachable === false) continue;
      baselineChecks++;
      checksum += Number(estimate(calls[j])?.reachable);
    }
  }
  return checksum;
}
function optimized() {
  const reach = new Map(calls.map(call => { optimizedChecks++; return [call.id, estimate(call)]; }));
  let checksum = 0;
  for (let i = 0; i < calls.length; i++) {
    if (reach.get(calls[i].id)?.reachable === false) continue;
    for (let j = i + 1; j < calls.length; j++) checksum += Number(reach.get(calls[j].id)?.reachable);
  }
  return checksum;
}
function sample(fn) {
  const times = [];
  let result;
  for (let i = 0; i < 5; i++) {
    const start = performance.now(); result = fn(); times.push(performance.now() - start);
  }
  return { medianMs: +times.sort((a, b) => a - b)[2].toFixed(2), result };
}
baseline(); optimized(); // Warm up both paths.
baselineChecks = 0; optimizedChecks = 0;
const before = sample(baseline);
const after = sample(optimized);
assert.equal(before.result, after.result);
const snapshots = Array.from({ length: 60 }, (_, i) => ({ strategy: 'covered-call', maturityKey: 'expiry',
  options: [{ id: 'one', bid: 10, ask: 11, quoteFetchedAt: new Date(clock.now + i * 1000).toISOString() }],
  underlying: { spot: 1000, ask: 1001, askVolume: 1000, assetKind: 'stock' } }));
console.log(JSON.stringify({
  scope: 'Synthetic calendar/strike preprocessing only; not live network or whole-page latency.',
  node: process.version, calls: calls.length, combinations: calls.length * (calls.length - 1) / 2,
  before: { medianMs: before.medianMs, calendarChecksPerRun: baselineChecks / 5 },
  after: { medianMs: after.medianMs, calendarChecksPerRun: optimizedChecks / 5 },
  equivalentResults: true,
  unchangedQuoteReplay: { snapshots: snapshots.length,
    previousCalculationKeys: new Set(snapshots.map(value => JSON.stringify(value))).size,
    optimizedCalculationKeys: new Set(snapshots.map(marketAnalysisSignature)).size },
}, null, 2));
