import assert from 'node:assert/strict';
import test from 'node:test';
import { updateWithoutDashboard } from '../scripts/local-update-server.mjs';

function client(states) {
  const calls = [];
  return { calls, request: async (url, options) => {
    calls.push({ path: new URL(url).pathname, body: options.body && JSON.parse(options.body) });
    return { ok: true, json: async () => url.endsWith('/status') ? states.shift() : {} };
  } };
}
const options = { base: 'http://127.0.0.1:8765', headers: {}, sleep: async () => {}, log: () => {} };

test('standalone update checks, installs and never launches the dashboard', async () => {
  const fake = client([{ busy: false }, { busy: true, message: 'checking' }, { busy: false, phase: 'available', latest: 'a'.repeat(40) }, { busy: true, message: 'installing' }, { busy: false, phase: 'updated' }]);
  assert.equal((await updateWithoutDashboard({ ...options, request: fake.request })).phase, 'updated');
  assert.deepEqual(fake.calls.filter(c => c.body), [{ path: '/check', body: {} }, { path: '/install', body: { target: 'a'.repeat(40), launchAfterUpdate: false } }]);
  assert.ok(!fake.calls.some(c => c.path === '/launch'));
});

test('up-to-date installs skip installation and dirty/error states are reported', async () => {
  const current = client([{ busy: false }, { busy: false, phase: 'current' }]);
  await updateWithoutDashboard({ ...options, request: current.request });
  assert.ok(!current.calls.some(c => c.path === '/install'));
  const error = client([{ busy: false }, { busy: false, phase: 'error', message: 'local edits preserved' }]);
  await assert.rejects(updateWithoutDashboard({ ...options, request: error.request }), /local edits preserved/);
});
