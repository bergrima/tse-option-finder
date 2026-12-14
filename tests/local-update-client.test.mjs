import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';
const { isLocalDashboard, connectLocalUpdater } = await import(moduleUrl('../lib/local-update.ts'));
assert.equal(isLocalDashboard('localhost', '3000'), true);
assert.equal(isLocalDashboard('127.0.0.1', '3000'), true);
assert.equal(isLocalDashboard('localhost', '3001'), false);
assert.equal(isLocalDashboard('example.com', '3000'), false);
const requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ url, options });
  return Response.json(url.endsWith('/session')
    ? { service: 'option-finder-local-updater', protocol: 1, token: 'test-token', state: { phase: 'idle' } }
    : { phase: 'checking', busy: true });
};
const session = await connectLocalUpdater();
await session.request('/check', {});
assert.equal(requests[1].options.headers['X-Option-Finder-Token'], 'test-token');
assert.equal(requests[1].options.method, 'POST');
assert.equal(requests[1].options.body, '{}');
assert.ok(!requests[1].url.includes('test-token'));
globalThis.fetch = async () => { throw new Error('offline'); };
await assert.rejects(connectLocalUpdater(), /run-windows/);
