import assert from 'node:assert/strict';
import test from 'node:test';
import { request as httpRequest } from 'node:http';
import { createUpdateServer } from '../scripts/local-update-server.mjs';

test('local update endpoints require a loopback host, dashboard origin and per-session token', async t => {
  let checks = 0;
  const installed = [];
  const current = { phase: 'idle', current: 'a'.repeat(40), latest: 'b'.repeat(40), steps: [] };
  const server = createUpdateServer({ root: process.cwd(), port: 0,
    updater: { getState: () => current, isBusy: () => false, check: () => { checks++; }, install: target => installed.push(target) },
    services: { launch: async () => ({}) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = 'http://localhost:3000';
  const read = (path, headers = {}) => fetch(`${base}${path}`, { headers });
  assert.equal((await read('/health')).status, 200);
  assert.equal((await read('/session')).status, 403);
  assert.equal((await read('/session', { Origin: 'https://attacker.example' })).status, 403);
  const session = await (await read('/session', { Origin: origin })).json();
  assert.ok(session.token.length >= 32);
  assert.equal((await read('/status', { Origin: origin })).status, 403);
  assert.equal((await read('/status', { Origin: origin, 'X-Option-Finder-Token': 'wrong' })).status, 403);
  const headers = { Origin: origin, 'X-Option-Finder-Token': session.token, 'Content-Type': 'application/json' };
  const post = (path, body = '{}', extra = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { ...headers, ...extra }, body });
  assert.equal((await post('/check')).status, 202);
  assert.equal(checks, 1);
  assert.equal((await post('/install', JSON.stringify({ target: 'b'.repeat(40) }))).status, 202);
  assert.deepEqual(installed, ['b'.repeat(40)]);
  assert.equal((await post('/install', JSON.stringify({ target: 'main; arbitrary command' }))).status, 400);
  assert.equal((await post('/check', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('/check', '{bad')).status, 400);
  assert.equal((await post('/check', 'null')).status, 400);
  assert.equal((await post('/check', 'x'.repeat(5000))).status, 413);
  assert.equal((await read('/install', headers)).status, 404);
  const preflight = await fetch(`${base}/install`, { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  const rebound = await new Promise((resolveResponse, reject) => {
    const req = httpRequest(`${base}/session`, { headers: { Host: 'attacker.example', Origin: origin } }, response => { response.resume(); resolveResponse(response.statusCode); });
    req.once('error', reject); req.end();
  });
  assert.equal(rebound, 403);
});

test('restarting the helper pauses only its managed services and blocks overlapping operations', async t => {
  let stopped = 0;
  let pauses = 0;
  const server = createUpdateServer({ root: process.cwd(), port: 0, build: 'test-build',
    updater: { getState: () => ({ phase: 'idle' }), isBusy: () => false, check: () => {}, install: () => {} },
    services: { pause: async () => { pauses++; } }, shutdown: () => { stopped++; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = 'http://localhost:3000';
  const session = await (await fetch(`${base}/session`, { headers: { Origin: origin } })).json();
  const headers = { Origin: origin, 'X-Option-Finder-Token': session.token, 'Content-Type': 'application/json' };
  const response = await fetch(`${base}/shutdown`, { method: 'POST', headers, body: '{}' });
  assert.equal(response.status, 202);
  assert.equal(stopped, 1);
  assert.equal(pauses, 1);
  assert.equal((await fetch(`${base}/check`, { method: 'POST', headers, body: '{}' })).status, 409);
});

test('disk backup routes require the same session token and never accept filesystem paths', async t => {
  let saved = '';
  const server = createUpdateServer({ root: process.cwd(), port: 0,
    updater: { getState: () => ({ phase: 'idle' }), isBusy: () => false }, services: {},
    backups: { list: async () => [{ name: 'snapshot.json' }], save: async raw => { saved = raw; return {}; },
      read: async name => { if (name !== 'snapshot.json') throw new Error(); return saved; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = 'http://localhost:3000';
  assert.equal((await fetch(`${base}/backups`, { headers: { Origin: origin } })).status, 403);
  const session = await (await fetch(`${base}/session`, { headers: { Origin: origin } })).json();
  const headers = { Origin: origin, 'X-Option-Finder-Token': session.token, 'Content-Type': 'application/json' };
  assert.equal((await fetch(`${base}/backups`, { method: 'POST', headers, body: '{"version":3}' })).status, 200);
  assert.equal(saved, '{"version":3}');
  assert.equal((await fetch(`${base}/backups/read?name=../private`, { headers })).status, 404);
  assert.equal(await (await fetch(`${base}/backups/read?name=snapshot.json`, { headers })).text(), saved);
});
