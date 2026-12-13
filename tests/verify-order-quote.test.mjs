import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const apiUrl = moduleUrl('../lib/api-client.ts');
const freshnessUrl = moduleUrl('../lib/data-freshness.ts');
const { assertCurrentOrderQuote, verifyOptionOrder, verifyUnderlyingOrder } = await import(moduleUrl('../lib/verify-order-quote.ts', source => source
  .replace("'./api-client'", JSON.stringify(apiUrl)).replace("'./data-freshness'", JSON.stringify(freshnessUrl))));
const now = Date.now();
const draft = { side: 'buy', price: 100, quantity: 2 };
const valid = { price: 100, volume: 2, fetchedAt: new Date(now).toISOString() };
assert.doesNotThrow(() => assertCurrentOrderQuote(draft, valid, now));
for (const changes of [{ price: 101 }, { volume: 1 }, { volume: NaN }, { fetchedAt: new Date(now - 16000).toISOString() }, { blocked: true }]) {
  assert.throws(() => assertCurrentOrderQuote(draft, { ...valid, ...changes }, now));
}
assert.throws(() => assertCurrentOrderQuote({ ...draft, quantity: 0 }, valid, now));
const option = { id: 'one', ticker: 'کال', type: 'call', strikePrice: 1000, contractSize: 1000, daysToMaturity: 20 };
let warnings = [];
globalThis.fetch = async () => Response.json({ data: [{ ...option, ask: 100, askVolume: 2, bid: 99, bidVolume: 4, quoteFetchedAt: new Date().toISOString() }], meta: { warnings } });
await verifyOptionOrder(draft, option);
await assert.rejects(verifyOptionOrder({ ...draft, price: 101 }, option), /قیمت یا حجم/);
await verifyOptionOrder({ side: 'sell', price: 99, quantity: 4 }, option);
warnings = ['fallback'];
await assert.rejects(verifyOptionOrder(draft, option), /مطمئن/);
globalThis.fetch = async () => Response.json({ insCode: '123', ask: 100, askVolume: 2, fetchedAt: new Date().toISOString() });
await verifyUnderlyingOrder(draft, '123');
await assert.rejects(verifyUnderlyingOrder(draft, '456'), /شناسه/);
