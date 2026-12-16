import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

let calls = 0;
let offline = false;
globalThis.mockUnderlyingFeed = async ({ proxyPath }) => {
  calls++;
  if (offline) throw new Error('offline');
  if (proxyPath.startsWith('best-limits/')) return { bestLimits: [{ pMeDem: 999, qTitMeDem: 100, pMeOf: 1005, qTitMeOf: 100 }] };
  if (proxyPath.startsWith('closing-price/')) return { closingPriceInfo: { pDrCotVal: 1000, pClosing: 1000, priceYesterday: 990, instrumentState: { cEtaval: 'A' } } };
  return { instrumentInfo: { lVal30: 'سهام آزمایشی', sector: { lSecVal: 'خودرو' }, staticThreshold: { psGelStaMin: 900, psGelStaMax: 1100 } } };
};
const { GET } = await import(moduleUrl('../app/api/underlying-quote/route.ts', source => source
  .replace("import { fetchTsetmcJson } from '@/lib/tsetmc-api';", 'const fetchTsetmcJson = (...args) => globalThis.mockUnderlyingFeed(...args);')
  .replace("'@/lib/format'", JSON.stringify(moduleUrl('../lib/format.ts')))
  .replace("'@/lib/underlying-execution'", JSON.stringify(moduleUrl('../lib/underlying-execution.ts')))
  .replace("'@/lib/response-cache'", JSON.stringify(moduleUrl('../lib/response-cache.ts')))));
const realNow = Date.now;
let now = realNow();
Date.now = () => now;
const request = code => new Request(`http://localhost/api/underlying-quote?insCode=${code}`);
try {
  const [a, b] = await Promise.all([GET(request('123456789012')), GET(request('123456789012'))]);
  const first = await a.json();
  assert.deepEqual(await b.json(), first);
  assert.equal(first.ask, 1005);
  assert.equal(calls, 3); // Three source endpoints per snapshot, shared across callers.
  now += 501;
  const next = await (await GET(request('123456789012'))).json();
  assert.notEqual(next.fetchedAt, first.fetchedAt);
  assert.equal(calls, 6);
  assert.equal((await (await GET(request('234567890123'))).json()).insCode, '234567890123');
  assert.equal(calls, 9);
  now += 501; offline = true;
  assert.equal((await GET(request('123456789012'))).status, 502);
  offline = false;
  assert.equal((await GET(request('123456789012'))).status, 200);
  assert.equal((await GET(request('invalid'))).status, 400);
} finally { Date.now = realNow; delete globalThis.mockUnderlyingFeed; }
