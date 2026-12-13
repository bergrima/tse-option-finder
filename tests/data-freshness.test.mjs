import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const { dataFreshness, oldestQuoteTimestamp } = await import(moduleUrl('../lib/data-freshness.ts'));
const now = Date.parse('2026-12-13T06:00:20Z');
const old = '2026-12-13T06:00:00Z';
assert.deepEqual(dataFreshness(old, now), { seconds: 20, status: 'stale' });
assert.deepEqual(dataFreshness(old, now, false), { seconds: 20, status: 'failed' });
assert.deepEqual(dataFreshness('2026-12-13T06:00:20Z', now), { seconds: 0, status: 'fresh' });
assert.equal(dataFreshness(old, now - 6000).status, 'fresh');
assert.equal(dataFreshness(old, now - 5000).status, 'stale');
assert.equal(dataFreshness('', now).status, 'missing');
assert.equal(dataFreshness('bad', now).seconds, null);
assert.equal(dataFreshness('2026-12-13T07:00:00Z', now).status, 'missing');
assert.equal(oldestQuoteTimestamp([{ quoteFetchedAt: old }, { quoteFetchedAt: new Date(now).toISOString() }]), new Date(old).toISOString());
assert.equal(oldestQuoteTimestamp([{ quoteFetchedAt: old }, {}]), '');
assert.equal(oldestQuoteTimestamp([]), '');
// Re-reading a cached snapshot does not reset its age.
assert.equal(dataFreshness(oldestQuoteTimestamp([{ quoteFetchedAt: old }]), now + 1000).seconds, 21);
