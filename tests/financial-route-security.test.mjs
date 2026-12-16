import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleUrl } from './module-loader.mjs';
const { POST } = await import(moduleUrl('../app/api/financial-analysis/route.ts'));

test('financial proxy rejects non-JSON, malformed and oversized chunked bodies before forwarding', async () => {
  globalThis.fetch = () => { throw new Error('must not forward'); };
  for (const [body, type, status] of [['{}', 'text/plain', 415], ['{', 'application/json', 400], ['x'.repeat(1024 * 1024 + 1), 'application/json', 413]]) {
    const request = new Request('http://localhost/api/financial-analysis', { method: 'POST', headers: { 'Content-Type': type }, body });
    assert.equal((await POST(request)).status, status);
  }
});
test('financial proxy hides internal transport errors', async () => {
  globalThis.fetch = async () => { throw new Error('secret-internal-host'); };
  const response = await POST(new Request('http://localhost/api/financial-analysis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
  assert.equal(response.status, 502);
  assert.ok(!(await response.text()).includes('secret-internal-host'));
});
