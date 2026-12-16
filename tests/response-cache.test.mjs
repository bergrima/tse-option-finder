import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const { createResponseCache, createKeyedResponseCache } = await import(moduleUrl('../lib/response-cache.ts'));
const realNow = Date.now;
let now = 1000;
Date.now = () => now;
try {
  let calls = 0;
  let finish;
  const cached = createResponseCache(async () => {
    calls++;
    await new Promise(resolve => { finish = resolve; });
    return Response.json({ calls, fetchedAt: 'source-time' });
  });
  const first = cached();
  const second = cached();
  assert.equal(calls, 1);
  finish();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(await a.json(), await b.json());
  assert.deepEqual(await (await cached()).json(), { calls: 1, fetchedAt: 'source-time' });
  now += 501;
  const third = cached();
  assert.equal(calls, 2);
  finish();
  await third;

  let failures = 0;
  const flaky = createResponseCache(async () => {
    failures++;
    return failures === 1 ? Response.json({ error: 'offline' }, { status: 502 }) : Response.json({ ok: true });
  });
  assert.equal((await flaky()).status, 502);
  assert.equal((await flaky()).status, 200);
  assert.equal(failures, 2);
  let attempts = 0;
  const throwing = createResponseCache(async () => { if (++attempts === 1) throw new Error('timeout'); return Response.json({ ok: true }); });
  await assert.rejects(throwing(), /timeout/);
  assert.equal((await throwing()).status, 200);
  let keyedCalls = 0;
  const keyed = createKeyedResponseCache(async key => { keyedCalls++; return Response.json({ key }); }, 500, 2);
  const [x, y] = await Promise.all([keyed('first'), keyed('first')]);
  assert.deepEqual(await x.json(), await y.json());
  assert.equal(keyedCalls, 1);
  assert.equal((await (await keyed('second')).json()).key, 'second');
  await keyed('third'); // Bounded cache evicts the least recently used symbol.
  await keyed('first');
  assert.equal(keyedCalls, 4);
} finally { Date.now = realNow; }
