import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

let calls = 0;
globalThis.fetch = async () => {
  calls += 1;
  await Promise.resolve();
  return Response.json({ calls });
};

const { fetchDeduped } = await import(moduleUrl('../lib/api-client.ts'));
const [first, second] = await Promise.all([
  fetchDeduped('/same-quote'),
  fetchDeduped('/same-quote'),
]);

assert.equal(calls, 1);

assert.deepEqual(await first.json(), { calls: 1 });
assert.deepEqual(await second.json(), { calls: 1 });
assert.deepEqual(await (await fetchDeduped('/same-quote')).json(), { calls: 1 });

const controller = new AbortController();
controller.abort();
await assert.rejects(fetchDeduped('/aborted', { signal: controller.signal }), { name: 'AbortError' });
assert.equal(calls, 1);

// Explicit refresh bypasses a previous cache entry.
await fetchDeduped('/same-quote', { ttlMs: 0 });
assert.equal(calls, 2);

// A cancelled subscriber stops waiting without cancelling its peer.
let release;
globalThis.fetch = () => new Promise(resolve => { release = () => resolve(Response.json({ ok: true })); });
const departing = new AbortController();
const cancelled = fetchDeduped('/shared-slow', { signal: departing.signal });
const survivor = fetchDeduped('/shared-slow');
departing.abort();
await assert.rejects(cancelled, { name: 'AbortError' });
release();
assert.deepEqual(await (await survivor).json(), { ok: true });
