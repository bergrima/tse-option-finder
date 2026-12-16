import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
import { access, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUpdater, UPDATE_DIRECTORY, UPDATE_PORT } from './local-update-core.mjs';
import { createAppServices } from './local-app-services.mjs';
import { configurePortableEnvironment } from './runtime-paths.mjs';
import { BACKUP_LIMIT, createUserBackups } from './user-backups.mjs';
import { rotateLocalLog } from './local-logs.mjs';

export const UPDATE_SERVICE = 'option-finder-local-updater';
export const UPDATE_PROTOCOL = 1;
const ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000']);
const APP_URL = 'http://localhost:3000';
const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const projectIdentity = root => createHash('sha256').update(process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root)).digest('hex');
export async function updateWithoutDashboard({ base, headers, request = fetch, sleep = ms => new Promise(resolveWait => setTimeout(resolveWait, ms)), log = console.log }) {
  async function call(path, body) {
    const response = await request(`${base}${path}`, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'ارتباط با سرویس آپدیت ناموفق بود.');
    return result;
  }
  async function wait() {
    let previous = '';
    const deadline = Date.now() + 1800000;
    while (Date.now() < deadline) {
      const state = await call('/status');
      if (state.message !== previous) { log(state.message); previous = state.message; }
      if (!state.busy) return state;
      await sleep(1000);
    }
    throw new Error('عملیات آپدیت هنوز تمام نشده است؛ گزارش اجرا را بررسی کن.');
  }
  await wait();
  await call('/check', {});
  let state = await wait();
  if (state.phase === 'available') {
    await call('/install', { target: state.latest, launchAfterUpdate: false });
    state = await wait();
  }
  if (!['current', 'updated'].includes(state.phase)) throw new Error(state.message || 'آپدیت کامل نشد.');
  log('Update complete. The dashboard was not opened. Run Start.cmd when ready.');
  return state;
}
async function helperBuild(root) {
  const hash = createHash('sha256');
  for (const name of ['local-update-server.mjs', 'local-update-core.mjs', 'local-app-services.mjs', 'local-build.mjs', 'runtime-paths.mjs', 'release-policy.mjs', 'user-backups.mjs', 'local-logs.mjs']) hash.update(await readFile(join(root, 'scripts', name)));
  hash.update(await readFile(join(root, 'runtime-manifest.json')));
  return hash.digest('hex');
}

export function createUpdateServer({ root, updater, services, port = UPDATE_PORT, build = '', shutdown, backups = createUserBackups() } = {}) {
  const secret = randomBytes(32).toString('base64url');
  let launching = false;
  const snapshot = () => ({ ...updater.getState(), busy: launching || updater.isBusy() });
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Vary', 'Origin');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    const reply = (code, value) => { response.writeHead(code); response.end(JSON.stringify(value)); };
    const actualPort = server.address()?.port ?? port;
    if (![`127.0.0.1:${actualPort}`, `localhost:${actualPort}`].includes(request.headers.host?.toLowerCase())) {
      reply(403, { error: 'میزبان مجاز نیست.' }); return;
    }
    const path = new URL(request.url, `http://127.0.0.1:${actualPort}`).pathname;
    if (path === '/health' && request.method === 'GET') {
      reply(200, { service: UPDATE_SERVICE, protocol: UPDATE_PROTOCOL, project: projectIdentity(root), build }); return;
    }
    const origin = request.headers.origin;
    if (!ORIGINS.has(origin)) { reply(403, { error: 'درخواست فقط از داشبورد محلی پذیرفته می‌شود.' }); return; }
    response.setHeader('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Option-Finder-Token');
      reply(204, {}); return;
    }
    if (path === '/session' && request.method === 'GET') {
      reply(200, { service: UPDATE_SERVICE, protocol: UPDATE_PROTOCOL, token: secret, state: snapshot() }); return;
    }
    const supplied = Buffer.from(String(request.headers['x-option-finder-token'] ?? ''));
    const expected = Buffer.from(secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      reply(403, { error: 'نشست به‌روزرسانی معتبر نیست؛ دوباره تلاش کن.' }); return;
    }
    if (path === '/status' && request.method === 'GET') { reply(200, snapshot()); return; }
    if (path === '/backups' && ['GET', 'POST'].includes(request.method)) {
      try {
        if (request.method === 'GET') { reply(200, { files: await backups.list() }); return; }
        if (!request.headers['content-type']?.startsWith('application/json')) { reply(415, { error: 'قالب درخواست معتبر نیست.' }); return; }
        let bytes = 0;
        const chunks = [];
        for await (const chunk of request) {
          bytes += chunk.length;
          if (bytes > BACKUP_LIMIT) { reply(413, { error: 'پشتیبان بیش از حد بزرگ است.' }); return; }
          chunks.push(chunk);
        }
        reply(200, { file: await backups.save(Buffer.concat(chunks).toString('utf8')) });
      } catch { reply(400, { error: 'ذخیره یا خواندن پشتیبان محلی ممکن نشد؛ فضای دیسک و فایل پشتیبان را بررسی کن.' }); }
      return;
    }
    if (path === '/backups/read' && request.method === 'GET') {
      try {
        const name = new URL(request.url, `http://127.0.0.1:${actualPort}`).searchParams.get('name') ?? '';
        const raw = await backups.read(name);
        response.writeHead(200); response.end(raw);
      } catch { reply(404, { error: 'پشتیبان پیدا نشد.' }); }
      return;
    }
    if (request.method !== 'POST' || !['/check', '/install', '/launch', '/shutdown'].includes(path)) {
      reply(404, { error: 'مسیر معتبر نیست.' }); return;
    }
    if (!request.headers['content-type']?.startsWith('application/json')) {
      reply(415, { error: 'قالب درخواست معتبر نیست.' }); return;
    }
    try {
      let raw = '';
      for await (const chunk of request) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 4096) { reply(413, { error: 'درخواست بیش از حد بزرگ است.' }); return; }
      }
      const body = JSON.parse(raw || '{}');
      if (!body || typeof body !== 'object' || Array.isArray(body)) { reply(400, { error: 'قالب درخواست معتبر نیست.' }); return; }
      if (snapshot().busy) { reply(409, { error: 'یک عملیات برنامه در حال اجراست.' }); return; }
      if (path === '/shutdown') {
        if (!shutdown) { reply(501, { error: 'راه‌اندازی دوباره در این اجرا فعال نیست.' }); return; }
        launching = true;
        try { await services.pause(); } catch (error) { launching = false; throw error; }
        reply(202, { stopping: true });
        shutdown();
      } else if (path === '/launch') {
        launching = true;
        try { const result = await services.launch(); reply(200, result); }
        finally { launching = false; }
      } else {
        if (path === '/check') void updater.check();
        else {
          if (typeof body.target !== 'string' || !/^[a-f0-9]{40,64}$/.test(body.target)) {
            reply(400, { error: 'شناسهٔ نسخهٔ بررسی‌شده معتبر نیست.' }); return;
          }
          void updater.install(body.target, { resume: body.launchAfterUpdate !== false });
        }
        reply(202, snapshot());
      }
    } catch (error) {
      reply(error instanceof SyntaxError ? 400 : 500, { error: String(error.message || 'عملیات ناموفق بود.').slice(-6000) });
    }
  });
  server.requestTimeout = 330000;
  server.headersTimeout = 10000;
  return server;
}

async function ensureHelper(root) {
  async function health() {
    let response;
    try { response = await fetch(`http://127.0.0.1:${UPDATE_PORT}/health`, { signal: AbortSignal.timeout(1500) }); }
    catch (error) {
      if (['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(error.cause?.code)) return null;
      throw new Error('ارتباط با سرویس آپدیت محلی ممکن نشد.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.service !== UPDATE_SERVICE || data.project !== projectIdentity(root)) {
      throw new Error(`پورت ${UPDATE_PORT} در اختیار سرویس یا نسخهٔ دیگری از پروژه است.`);
    }
    return data;
  }
  const existing = await health();
  if (existing && existing.protocol === UPDATE_PROTOCOL && existing.build === await helperBuild(root)) return;
  if (existing) {
    const base = `http://127.0.0.1:${UPDATE_PORT}`;
    const origin = 'http://localhost:3000';
    const session = await (await fetch(`${base}/session`, { headers: { Origin: origin } })).json();
    const stopped = await fetch(`${base}/shutdown`, { method: 'POST', headers: {
      Origin: origin, 'Content-Type': 'application/json', 'X-Option-Finder-Token': session.token,
    }, body: '{}' });
    if (!stopped.ok) throw new Error('اجرای قبلی سرویس آپدیت را ببند و دوباره run-windows.cmd را اجرا کن.');
    for (let i = 0; i < 40 && await health(); i++) await new Promise(resolveDelay => setTimeout(resolveDelay, 250));
    if (await health()) throw new Error('توقف نسخهٔ قبلی سرویس آپدیت کامل نشد.');
  }
  const folder = join(root, UPDATE_DIRECTORY);
  await mkdir(folder, { recursive: true });
  await rotateLocalLog(join(folder, 'service.log'));
  const fd = openSync(join(folder, 'service.log'), 'a');
  try {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve'], {
      cwd: root, detached: true, windowsHide: true, stdio: ['ignore', fd, fd],
    });
    await new Promise((resolveSpawn, reject) => { child.once('spawn', resolveSpawn); child.once('error', reject); });
    child.unref();
  } finally { closeSync(fd); }
  for (let i = 0; i < 30; i++) {
    await new Promise(resolveDelay => setTimeout(resolveDelay, 500));
    if (await health()) return;
  }
  throw new Error('سرویس آپدیت اجرا نشد؛ گزارش .option-finder-updater/service.log را بررسی کن.');
}

async function main() {
  configurePortableEnvironment(rootDirectory);
  const mode = process.argv[2];
  if (mode === '--stop') {
    const base = `http://127.0.0.1:${UPDATE_PORT}`;
    const origin = 'http://localhost:3000';
    let response;
    try { response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) }); }
    catch { console.log('The local helper is not running.'); return; }
    const health = await response.json();
    if (!response.ok || health.service !== UPDATE_SERVICE || health.project !== projectIdentity(rootDirectory)) throw new Error('The local helper belongs to another application folder.');
    const session = await (await fetch(`${base}/session`, { headers: { Origin: origin } })).json();
    const stopped = await fetch(`${base}/shutdown`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Option-Finder-Token': session.token }, body: '{}' });
    if (!stopped.ok) throw new Error('The app is busy; wait for its current operation to finish.');
    console.log('Managed app services stopped. User data and backups were kept.');
    return;
  }
  if (mode === '--serve') {
    const directory = join(rootDirectory, UPDATE_DIRECTORY);
    await mkdir(directory, { recursive: true });
    const fd = openSync(join(directory, 'service.log'), 'a');
    const services = createAppServices(rootDirectory, fd);
    const updater = createUpdater({ root: rootDirectory, lifecycle: services });
    const server = createUpdateServer({ root: rootDirectory, updater, services, build: await helperBuild(rootDirectory),
      shutdown: () => setTimeout(() => { server.closeAllConnections(); server.close(() => process.exit(0)); }, 100) });
    await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(UPDATE_PORT, '127.0.0.1', resolveListen); });
    console.log(`Option Finder local updater listening on 127.0.0.1:${UPDATE_PORT}`);
    return;
  }
  if (!['--ensure', '--launch', '--update-only'].includes(mode)) throw new Error('گزینهٔ اجرا معتبر نیست.');
  if (mode === '--update-only' && !await access(join(rootDirectory, '.git')).then(() => true, () => false)) {
    const { adoptArchiveRepository } = await import('./prepare-local.mjs');
    await adoptArchiveRepository(rootDirectory);
  }
  await ensureHelper(rootDirectory);
  if (mode === '--ensure') return;
  const base = `http://127.0.0.1:${UPDATE_PORT}`;
  const origin = 'http://localhost:3000';
  const session = await (await fetch(`${base}/session`, { headers: { Origin: origin } })).json();
  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Option-Finder-Token': session.token };
  if (mode === '--update-only') {
    await updateWithoutDashboard({ base, headers });
    return;
  }
  // An interrupted install can leave the app unable to start. Complete that
  // previously authorized install before trying to launch its services.
  const pending = await access(join(rootDirectory, UPDATE_DIRECTORY, 'pending.json')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
  if (pending) {
    const action = async (path, body) => {
      const response = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'تکمیل آپدیت قبلی ممکن نشد.');
    };
    const waitForOperation = async () => {
      for (let i = 0; i < 1800; i++) {
        const state = await (await fetch(`${base}/status`, { headers })).json();
        if (!state.busy) return state;
        await new Promise(resolveDelay => setTimeout(resolveDelay, 1000));
      }
      throw new Error('تکمیل آپدیت قبلی بیش از حد طول کشید.');
    };
    await action('/check', {});
    let result = await waitForOperation();
    if (result.phase === 'available') { await action('/install', { target: result.latest }); result = await waitForOperation(); }
    if (result.phase === 'error') throw new Error(result.message);
  }
  const response = await fetch(`${base}/launch`, { method: 'POST',
    headers,
    body: '{}', signal: AbortSignal.timeout(330000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'اجرای برنامه ناموفق بود.');
  console.log('Option Finder is ready at http://localhost:3000');
  const browser = process.platform === 'win32'
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Start-Process '${APP_URL}'`], { windowsHide: true, stdio: 'ignore' })
    : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [APP_URL], { stdio: 'ignore' });
  await new Promise(resolveBrowser => {
    let finished = false;
    const timer = setTimeout(() => { browser.unref(); finish(false); }, 3000);
    const finish = failed => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (failed) console.error(`Browser did not open automatically. Open ${APP_URL} in your browser.`);
      resolveBrowser();
    };
    browser.once('error', () => finish(true));
    browser.once('close', code => finish(code !== 0));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
