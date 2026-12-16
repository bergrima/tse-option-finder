import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { openSync, closeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configurePortableEnvironment, portablePaths } from './runtime-paths.mjs';
import { runCommand, stopOwnedChild } from './local-update-core.mjs';

const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
async function unusedPort() {
  const server = createServer();
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  await new Promise(resolveClose => server.close(resolveClose));
  return port;
}
export async function smokePortable(app) {
  app = resolve(app);
  const paths = portablePaths(app);
  if (!configurePortableEnvironment(app)) throw new Error('The portable package is incomplete.');
  // No global Node, Python, pnpm or Git is available to this smoke run.
  process.env.PATH = [join(app, '.runtime', 'unavailable-system-tools'), ...Object.values(paths).map(path => resolve(path, '..')),
    join(process.env.SystemRoot || 'C:\\Windows', 'System32')].join(';');
  const marker = await readFile(join(app, '.runtime', 'prepared.json'), 'utf8');
  const preparation = await runCommand(paths.node, [join(app, 'scripts', 'prepare-local.mjs'), '--skip-git'], { cwd: app, timeout: 30000 });
  if (preparation.code !== 0 || preparation.stdout.includes('Preparing app libraries')) throw new Error('Relocated app tried to install dependencies again.');
  if (await readFile(join(app, '.runtime', 'prepared.json'), 'utf8') !== marker) throw new Error('Preparation marker changed after relocation.');
  const git = await runCommand(paths.git, ['rev-parse', '--show-toplevel'], { cwd: app });
  const normalize = value => resolve(value.trim()).toLowerCase();
  if (git.code !== 0 || normalize(git.stdout) !== normalize(app)) throw new Error('Portable Git still points at the build machine.');
  const distribution = JSON.parse(await readFile(join(app, '.distribution.json'), 'utf8'));
  const status = await runCommand(paths.git, ['status', '--porcelain'], { cwd: app });
  if (status.code !== 0 || !distribution.dirty && status.stdout) throw new Error(`The clean release has unexpected local source changes: ${(status.stderr || status.stdout).slice(-2000)}`);
  const backendPort = await unusedPort();
  const frontendPort = await unusedPort();
  const logPath = join(app, '.runtime', 'smoke.log');
  const log = openSync(logPath, 'w');
  const children = [];
  try {
    const env = { ...process.env, VINEXT_NO_DEV_LOCK: '1', OPTION_FINDER_MANAGED: '0', OPTION_FINDER_LOCAL: '1',
      FINANCIAL_API_URL: `http://127.0.0.1:${backendPort}` };
    for (const [command, args] of [
      [paths.python, ['-m', 'uvicorn', 'financial_service.main:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', String(backendPort)]],
      [paths.node, [join(app, 'node_modules', 'vinext', 'dist', 'cli.js'), 'start', '--hostname', '127.0.0.1', '--port', String(frontendPort)]],
    ]) {
      const child = spawn(command, args, { cwd: app, env, windowsHide: true, stdio: ['ignore', log, log] });
      await new Promise((resolveSpawn, reject) => { child.once('spawn', resolveSpawn); child.once('error', reject); });
      children.push(child);
    }
    let response;
    for (let i = 0; i < 120; i++) {
      if (children.some(child => child.exitCode !== null)) throw new Error('A portable service exited during startup.');
      try {
        response = await fetch(`http://127.0.0.1:${frontendPort}`, { signal: AbortSignal.timeout(3000) });
        if (response.ok && (await response.text()).includes('دیده‌بان آپشن')) break;
        response = null;
      } catch { response = null; }
      await delay(1000);
    }
    if (!response) throw new Error('Portable frontend did not become ready.');
    const health = await (await fetch(`http://127.0.0.1:${backendPort}/health`)).json();
    if (health.service !== 'option-finder-financial') throw new Error('Portable Python service failed its health check.');
    const calculation = await fetch(`http://127.0.0.1:${frontendPort}/api/financial-analysis`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ strategy: 'covered-call', options: [{
        id: 'smoke-call', ticker: 'TEST-CALL', type: 'call', underlying: 'TEST', underlyingInsCode: '123456789012',
        market: 'بورس', contractSize: 1000, lastPrice: 100, bid: 99, bidVolume: 5, ask: 100, askVolume: 5,
        strikePrice: 1100, daysToMaturity: 34, maturity: '2027/01/17', maturityJalali: '', openInterest: 10,
        volume: 5, underlyingLast: 1000, underlyingYesterday: 990,
      }], maturityKey: '2027/01/17||34', underlying: { ask: 1000, askVolume: 1000, spot: 1000, assetKind: 'stock' } }),
      signal: AbortSignal.timeout(20000) });
    const result = await calculation.json();
    if (!calculation.ok || result.items?.[0]?.optionId !== 'smoke-call') throw new Error('Portable frontend-to-Python calculation failed.');
    if (!(await readFile(logPath, 'utf8')).includes('POST /analyze')) throw new Error('The calculation did not reach the isolated portable backend.');
    console.log(JSON.stringify({ relocated: true, globalToolsRequired: false, dependencyInstallRepeated: false, frontend: 'ok', backend: 'ok', financialProxy: 'ok' }));
  } catch (error) {
    console.error((await readFile(logPath, 'utf8')).slice(-6000));
    throw error;
  } finally {
    await Promise.all(children.map(stopOwnedChild));
    closeSync(log);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  smokePortable(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
