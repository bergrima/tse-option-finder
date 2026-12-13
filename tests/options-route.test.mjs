import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const freshnessUrl = moduleUrl('../lib/data-freshness.ts');
const cacheUrl = moduleUrl('../lib/response-cache.ts');
let offline = false;
let requests = 0;
globalThis.mockOptionFeed = async ({ proxyPath }) => {
  requests++;
  if (offline) throw new Error('offline');
  return { instrumentOptMarketWatch: [{ lVal18AFC_C: `call-${proxyPath}`, lVal18AFC_P: `put-${proxyPath}`, uaInsCode: '123', UA: 'نماد' }] };
};
const { GET } = await import(moduleUrl('../app/api/options/route.ts', source => source
  .replace("import { fetchTsetmcJson } from '@/lib/tsetmc-api';", 'const fetchTsetmcJson = (...args) => globalThis.mockOptionFeed(...args);')
  .replace("'@/lib/data-freshness'", JSON.stringify(freshnessUrl))
  .replace("'@/lib/response-cache'", JSON.stringify(cacheUrl))));
const realNow = Date.now;
let now = realNow();
Date.now = () => now;
try {
  const [a, b] = await Promise.all([GET(), GET()]);
  const first = await a.json();
  assert.deepEqual(await b.json(), first);
  assert.equal(requests, 2); // One source request per market, not per caller.
  assert.equal(first.meta.sources.length, 2);
  assert.ok(first.meta.sources.every(source => source.healthy));
  offline = true;
  now += 1000;
  const fallback = await (await GET()).json();
  assert.deepEqual(fallback.data, first.data);
  assert.equal(fallback.meta.fetchedAt, first.meta.fetchedAt);
  assert.deepEqual(fallback.meta.sources.map(source => source.fetchedAt), first.meta.sources.map(source => source.fetchedAt));
  assert.ok(fallback.meta.sources.every(source => !source.healthy));
  assert.equal(fallback.meta.warnings.length, 2);
  now += 61000;
  assert.equal((await GET()).status, 502); // Expired fallback cannot look fresh.
  offline = false;
  assert.equal((await GET()).status, 200); // Failed requests are not cached.
} finally { Date.now = realNow; delete globalThis.mockOptionFeed; }
