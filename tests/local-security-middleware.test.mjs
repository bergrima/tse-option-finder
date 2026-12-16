import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleUrl } from './module-loader.mjs';
const { middleware } = await import(moduleUrl('../middleware.ts', source => source.replace("import { NextResponse, type NextRequest } from 'next/server';", 'class NextResponse extends Response { static next() { return new NextResponse(null); } }')));
const request = (url, method = 'GET', origin) => ({ nextUrl: new URL(url), method, headers: new Headers(origin ? { Origin: origin } : {}) });
test('local dashboard rejects nonlocal hosts and unsafe cross-origin actions and sends security headers', () => {
  assert.equal(middleware(request('http://attacker.invalid/')).status, 403);
  assert.equal(middleware(request('http://localhost:3000/api/options', 'POST', 'https://attacker.invalid')).status, 403);
  const response = middleware(request('http://localhost:3000/'));
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.ok(response.headers.get('Content-Security-Policy').includes("object-src 'none'"));
});
