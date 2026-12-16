import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configurePortableEnvironment, portablePaths, portablePnpmArguments, repairPortableModuleMetadata } from './runtime-paths.mjs';
import { runCommand, UPDATE_REPOSITORY } from './local-update-core.mjs';

export async function dependencySignature(root) {
  const hash = createHash('sha256');
  for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'backend/requirements.txt', 'backend/constraints.txt', 'runtime-manifest.json']) {
    hash.update(file); hash.update(await readFile(join(root, file)));
  }
  return hash.digest('hex');
}

export async function adoptArchiveRepository(root, { repository = UPDATE_REPOSITORY, run = runCommand } = {}) {
  root = resolve(root);
  if (existsSync(join(root, '.git'))) return true;
  const directory = join(root, '.runtime', `git-adoption-${randomUUID()}`);
  const local = relative(join(root, '.runtime'), directory);
  if (!local || local.startsWith('..') || !local.startsWith('git-adoption-')) throw new Error('Unsafe setup cleanup path.');
  await mkdir(directory, { recursive: true });
  const gitDir = join(directory, '.git');
  const call = async args => {
    const result = await run('git', ['-c', 'core.longpaths=true', ...args], { cwd: root, timeout: 120000 });
    if (result.code !== 0) throw new Error(result.stderr || 'Git setup failed.');
    return result.stdout;
  };
  try {
    await call(['init', '--initial-branch=main', directory]);
    const args = ['--git-dir', gitDir, '--work-tree', root];
    await call([...args, 'config', 'core.autocrlf', 'true']);
    await call([...args, 'config', 'core.filemode', 'false']);
    await call([...args, 'remote', 'add', 'origin', repository]);
    await call([...args, 'fetch', '--no-tags', 'origin', 'main:refs/remotes/origin/main']);
    let revision = 'refs/remotes/origin/main';
    try {
      const distribution = JSON.parse(await readFile(join(root, '.distribution.json'), 'utf8'));
      if (!distribution.dirty && /^[a-f0-9]{40,64}$/.test(distribution.revision)) {
        await call([...args, 'fetch', '--no-tags', 'origin', distribution.revision]);
        revision = distribution.revision;
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await call([...args, 'read-tree', revision]);
    // Compare the archive's real files to the remote index. Never checkout,
    // reset, or replace the user's extracted source to force a match.
    await call([...args, 'update-index', '--refresh']);
    await call([...args, 'diff-index', '--quiet', revision, '--']);
    await call([...args, 'update-ref', 'refs/heads/main', revision]);
    await call([...args, 'config', 'core.worktree', '..']);
    await call([...args, 'config', 'branch.main.remote', 'origin']);
    await call([...args, 'config', 'branch.main.merge', 'refs/heads/main']);
    if (existsSync(join(root, '.git'))) return true;
    await rename(gitDir, join(root, '.git'));
    return true;
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export async function prepareLocal(root, { skipGit = false, run = runCommand } = {}) {
  if (!configurePortableEnvironment(root)) throw new Error('Portable runtimes are missing. Run Start.cmd again.');
  const paths = portablePaths(root);
  const signature = await dependencySignature(root);
  const marker = join(root, '.runtime', 'prepared.json');
  let prepared;
  try { prepared = JSON.parse(await readFile(marker, 'utf8')); } catch { prepared = null; }
  async function command(executable, args, timeout = 900000) {
    const result = await run(executable, args, { cwd: root, timeout, env: { CI: 'true', PYTHONNOUSERSITE: '1' } });
    if (result.code !== 0) throw new Error((result.stderr || result.stdout || 'Preparation failed.').slice(-6000));
    return result;
  }
  const imports = await run(paths.python, ['-c', 'import fastapi, uvicorn, pydantic'], { cwd: root });
  if (prepared?.schema !== 1 || prepared.signature !== signature || imports.code !== 0 || !existsSync(join(root, 'node_modules', 'vinext', 'dist', 'cli.js'))) {
    console.log('Preparing app libraries. This is automatic and only needed on the first run or after changes...');
    await repairPortableModuleMetadata(root);
    await command(paths.node, portablePnpmArguments(root, ['install', '--frozen-lockfile']));
    await command(paths.python, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'backend/requirements.txt']);
    await command(paths.python, ['-m', 'pip', 'check']);
    await command(paths.node, portablePnpmArguments(root, ['typecheck']));
    await command(paths.python, ['-c', 'import fastapi, uvicorn, pydantic']);
    await writeFile(marker, JSON.stringify({ schema: 1, signature, layout: 'hoisted' }), 'utf8');
  }
  if (!skipGit && !existsSync(join(root, '.git'))) {
    console.log('Preparing GitHub updates for the downloaded archive...');
    try { await adoptArchiveRepository(root, { run }); }
    catch { console.log('The app is ready. Automatic updates need an unchanged official archive or the portable release. Your source files were kept.'); }
  }
  console.log('Option Finder is ready. Starting the dashboard...');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareLocal(resolve(dirname(fileURLToPath(import.meta.url)), '..'), { skipGit: process.argv.includes('--skip-git') })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
