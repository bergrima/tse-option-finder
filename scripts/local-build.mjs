import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from './local-update-core.mjs';

export async function localSourceSignature(root) {
  const hash = createHash('sha256');
  async function add(path) {
    let entries;
    try { entries = await readdir(join(root, path), { withFileTypes: true }); }
    catch (error) {
      if (error.code !== 'ENOTDIR') throw error;
      hash.update(path); hash.update(await readFile(join(root, path))); return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory() || entry.isFile()) await add(`${path}/${entry.name}`);
    }
  }
  for (const path of ['app', 'components', 'lib', 'hooks', 'domain', 'public', 'scripts',
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'vite.config.ts', 'tsconfig.json',
    '.openai/hosting.json', 'backend/financial_service/fees.json']) await add(path);
  return hash.digest('hex');
}

async function outputSignature(root) {
  const hash = createHash('sha256');
  // Both entrypoints must exist; hash every emitted chunk and asset too.
  for (const path of ['dist/server/index.js', 'dist/server/ssr/index.js', 'dist/client/.vite/manifest.json']) {
    await readFile(join(root, path));
  }
  async function add(path) {
    for (const entry of (await readdir(join(root, path), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = `${path}/${entry.name}`;
      if (entry.isDirectory()) await add(file);
      else if (entry.isFile()) { hash.update(file); hash.update(await readFile(join(root, file))); }
      else throw new Error('Invalid generated build entry.');
    }
  }
  await add('dist');
  return hash.digest('hex');
}

export async function isLocalBuildCurrent(root) {
  try {
    const saved = JSON.parse(await readFile(join(root, '.local-build.json'), 'utf8'));
    return saved.schema === 1 && saved.signature === await localSourceSignature(root) && saved.output === await outputSignature(root);
  } catch { return false; }
}

export async function ensureLocalBuild(root, { run = runCommand, log = console.log } = {}) {
  const signature = await localSourceSignature(root);
  const marker = join(root, '.local-build.json');
  if (await isLocalBuildCurrent(root)) return false;
  log('Preparing the dashboard for fast startup. This is only needed after code changes...');
  const result = await run(process.execPath, [join(root, 'node_modules', 'vinext', 'dist', 'cli.js'), 'build'], {
    cwd: root, timeout: 240000,
    env: { CI: 'true', NODE_ENV: 'production', OPTION_FINDER_LOCAL: '1', OPTION_FINDER_MANAGED: '0' },
  });
  log(`${result.stdout}\n${result.stderr}`);
  if (result.code !== 0) throw new Error('آماده‌سازی داشبورد ناموفق بود؛ گزارش اجرای محلی را بررسی کن.');
  if (await localSourceSignature(root) !== signature) throw new Error('کد حین آماده‌سازی تغییر کرد؛ دوباره Start.cmd را اجرا کن.');
  const pendingMarker = `${marker}.pending`;
  await writeFile(pendingMarker, JSON.stringify({ schema: 1, signature, output: await outputSignature(root) }));
  await rename(pendingMarker, marker);
  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureLocalBuild(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
