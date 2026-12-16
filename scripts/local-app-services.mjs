import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { readFile, unlink, access, writeFile } from 'node:fs/promises';
import { writeLocalLog } from './local-logs.mjs';
import { join, resolve } from 'node:path';
import { stopOwnedChild } from './local-update-core.mjs';
import { pythonExecutable } from './runtime-paths.mjs';
import { ensureLocalBuild, isLocalBuildCurrent } from './local-build.mjs';

const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
async function portOpen(host, port) {
  return new Promise(resolveOpen => {
    const socket = createConnection({ host, port });
    const finish = result => { socket.destroy(); resolveOpen(result); };
    socket.setTimeout(750);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}
async function ready(name) {
  const response = await fetch(name === 'backend' ? 'http://127.0.0.1:8000/health' : 'http://localhost:3000', { signal: AbortSignal.timeout(3000) });
  if (!response.ok) return false;
  if (name === 'backend') return (await response.json()).service === 'option-finder-financial';
  return (await response.text()).includes('دیده‌بان آپشن');
}

export function createAppServices(root, logFd) {
  const log = value => {
    try { writeLocalLog(logFd, value, join(root, '.option-finder-updater', 'service.log')); }
    catch { /* A full or unwritable log disk must not crash the service manager. */ }
  };
  const children = new Map();
  const paused = new Set();
  let legacy = false;
  async function start(name) {
    if (name === 'frontend') await ensureLocalBuild(root, { log: message => log(`${message}\n`) });
    const python = pythonExecutable(root);
    const cli = join(root, 'node_modules', 'vinext', 'dist', 'cli.js');
    await access(name === 'backend' ? python : cli);
    const command = name === 'backend' ? python : process.execPath;
    const args = name === 'backend'
      ? ['-m', 'uvicorn', 'financial_service.main:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', '8000', '--no-access-log', '--limit-concurrency', '32', '--timeout-keep-alive', '5']
      : [cli, 'start', '--hostname', '127.0.0.1', '--port', '3000'];
    const child = spawn(command, args, { cwd: root, windowsHide: true, shell: false,
      env: { ...process.env, NODE_ENV: 'production', OPTION_FINDER_MANAGED: '1', OTEL_SDK_DISABLED: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', log);
    child.stderr.on('data', log);
    children.set(name, child);
    let launchError;
    child.once('error', error => { launchError = error; });
    child.once('exit', () => { if (children.get(name) === child) children.delete(name); });
    // A cold Vite cache can take several minutes on the first launch.
    // Use elapsed time rather than multiplying retries by request timeouts.
    const deadline = Date.now() + (name === 'frontend' ? 240000 : 60000);
    for (; Date.now() < deadline;) {
      if (launchError || child.exitCode !== null || child.signalCode !== null) {
        if (children.get(name) === child) children.delete(name);
        throw new Error(`اجرای ${name === 'backend' ? 'سرویس مالی' : 'داشبورد'} ناموفق بود. فایل گزارش اجرای محلی را بررسی کن.`);
      }
      if (await ready(name).catch(() => false)) {
        if (name === 'frontend') await writeFile(join(root, '.option-finder-updater', 'frontend.json'), JSON.stringify({ cwd: root, port: 3000, pid: child.pid }));
        return;
      }
      await delay(1000);
    }
    await stopOwnedChild(child);
    throw new Error('راه‌اندازی برنامه بیش از حد طول کشید.');
  }
  async function launch() {
    for (const name of ['backend', 'frontend']) {
      if (children.has(name)) {
        if (await ready(name).catch(() => false) && (name === 'backend' || await isLocalBuildCurrent(root))) continue;
        await stopOwnedChild(children.get(name));
        children.delete(name);
      }
      const running = name === 'backend' ? await portOpen('127.0.0.1', 8000)
        : await portOpen('127.0.0.1', 3000) || await portOpen('::1', 3000);
      if (running) {
        if (!await ready(name).catch(() => false)) throw new Error(`پورت ${name === 'backend' ? '8000' : '3000'} در اختیار سرویس دیگری است.`);
        if (name === 'frontend') {
          let lock;
          try { lock = JSON.parse(await readFile(join(root, '.option-finder-updater', 'frontend.json'), 'utf8')); }
          catch { lock = JSON.parse(await readFile(join(root, '.vinext', 'dev', 'lock.json'), 'utf8')); }
          const normalize = value => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
          if (!lock.cwd || normalize(lock.cwd) !== normalize(root) || lock.port !== 3000) {
            throw new Error('داشبورد بازشده متعلق به این پوشه نیست؛ اجرای قبلی را ببند.');
          }
        }
        legacy = true; // Reuse, but never kill processes we did not create.
        continue;
      }
      if (name === 'frontend') {
        const path = join(root, '.vinext', 'dev', 'lock.json');
        try {
          const lock = JSON.parse(await readFile(path, 'utf8'));
          if (!Number.isSafeInteger(lock.pid) || lock.pid <= 0) throw new Error('قفل اجرای قبلی معتبر نیست.');
          let alive = true;
          try { process.kill(lock.pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
          if (alive) throw new Error('اجرای قبلی هنوز در حال راه‌اندازی است؛ کمی صبر کن و دوباره اجرا کن.');
          await unlink(path);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      await start(name);
    }
    return { restartRequired: legacy };
  }
  return {
    launch,
    async pause() {
      for (const [name, child] of children) {
        paused.add(name);
        await stopOwnedChild(child);
        children.delete(name);
      }
    },
    async resume() {
      for (const name of ['backend', 'frontend']) {
        if (!paused.has(name)) continue;
        if (children.has(name)) {
          if (!await ready(name).catch(() => false)) throw new Error('اجرای سرویس قبلی کامل نشده است.');
          paused.delete(name); continue;
        }
        await start(name); paused.delete(name);
      }
      return { restartRequired: legacy || children.size < 2 };
    },
  };
}
