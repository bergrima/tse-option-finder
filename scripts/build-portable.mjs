import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile, cp, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { runCommand, UPDATE_REPOSITORY } from './local-update-core.mjs';
import { configurePortableEnvironment, portablePaths, portablePnpmArguments } from './runtime-paths.mjs';
import { stableTag } from './release-policy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function sourceFileAllowed(path) {
  if (/(^|\/)\.env/.test(path)) return path === '.env.example';
  if (/(^|\/)(node_modules|\.git|\.runtime|\.venv|\.option-finder-updater|outputs|__pycache__)(\/|$)/.test(path)) return false;
  if (/\.(pem|key|p12|pfx)$/i.test(path)) return false;
  const directories = ['app/', 'components/', 'lib/', 'hooks/', 'domain/', 'scripts/', 'public/', 'tests/', 'docs/', 'chrome-extension/', '.github/', 'backend/financial_service/', 'backend/tests/'];
  if (directories.some(directory => path.startsWith(directory))) return /\.(tsx?|m?js|cjs|json|css|py|md|cmd|ps1|yml|yaml|svg|html|txt|png|jpe?g|gif|webp|ico|woff2?|ttf)$/.test(path);
  return new Set(['Start.cmd', 'Update.cmd', 'Stop.cmd', 'run-windows.cmd', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'runtime-manifest.json', 'package.json',
    'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'vite.config.ts', 'middleware.ts', '.gitignore', '.gitattributes', '.oxlintrc.json', '.oxfmtrc.json', '.openai/hosting.json', 'backend/requirements.txt', 'backend/constraints.txt', 'SECURITY.md', 'PRIVACY.md', 'TERMS.md']).has(path);
}

export async function sourceSnapshotHash(directory, files) {
  const hash = createHash('sha256');
  for (const file of [...new Set(files.filter(file => sourceFileAllowed(file) && existsSync(join(directory, file))))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    const target = resolve(directory, file);
    const local = relative(resolve(directory), target);
    if (!local || local.startsWith('..') || isAbsolute(local)) throw new Error('Invalid source snapshot path.');
    hash.update(file); hash.update('\0'); hash.update(await readFile(target)); hash.update('\0');
  }
  return hash.digest('hex');
}

export async function syncPortableSource(source, app, files, previousFiles = []) {
  const targets = new Set(files.filter(file => sourceFileAllowed(file) && existsSync(join(source, file))));
  function targetPath(file) {
    const target = resolve(app, file);
    const local = relative(app, target);
    if (!local || local.startsWith('..') || isAbsolute(local)) throw new Error('Invalid source path.');
    return target;
  }
  // Validate all paths before touching the generated staging tree. Remove
  // only formerly tracked snapshot files, never runtime caches or settings.
  [...targets, ...previousFiles].forEach(targetPath);
  for (const file of previousFiles) if (!targets.has(file)) await rm(targetPath(file), { force: true });
  for (const file of targets) {
    const target = targetPath(file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(source, file), target);
  }
}

export async function buildPortable({ source = root, output = join(root, 'outputs', 'OptionFinder-windows-x64.zip'), reuseStage } = {}) {
  if (process.platform !== 'win32') throw new Error('Build the Windows portable package on Windows.');
  const packageInfo = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  const releaseTag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : '';
  if (releaseTag && (!stableTag(releaseTag) || releaseTag !== `v${packageInfo.version}`)) throw new Error('Release tag must match the stable package version.');
  const outputs = dirname(resolve(output));
  await mkdir(outputs, { recursive: true });
  const stage = reuseStage ? resolve(reuseStage) : join(outputs, `portable-build-${randomUUID().slice(0, 8)}`);
  if (dirname(stage) !== outputs || !/^portable-build-[a-f0-9-]+$/.test(basename(stage))) throw new Error('Invalid portable build staging directory.');
  const app = join(stage, 'OptionFinder');
  await mkdir(app, { recursive: true });
  async function command(executable, args, cwd = source, timeout = 1200000) {
    const result = await runCommand(executable, args, { cwd, timeout, env: { CI: 'true' } });
    if (result.code !== 0) throw new Error(`${result.stdout}\n${result.stderr}`.trim().slice(-200000) || 'Portable build failed.');
    if (result.stdout && !args.includes('-z')) console.log(result.stdout.slice(-2000));
    return result.stdout;
  }
  const listed = await command('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const files = listed.split('\0').filter(Boolean);
  const sourceHash = await sourceSnapshotHash(source, files);
  const previousFiles = existsSync(join(app, '.git'))
    ? (await command('git', ['-C', app, 'ls-files', '-z'])).split('\0').filter(Boolean) : [];
  await syncPortableSource(source, app, files, previousFiles);
  if (await sourceSnapshotHash(app, files) !== sourceHash) throw new Error('Source changed while copying the release snapshot.');
  const revision = (await command('git', ['rev-parse', 'HEAD'])).trim();
  const dirty = Boolean((await command('git', ['status', '--porcelain'])).trim());
  if (releaseTag && dirty) throw new Error('A public release must be built from a clean tagged commit.');
  await writeFile(join(app, '.distribution.json'), JSON.stringify({ schema: 1, revision, dirty }), 'utf8');
  console.log('Preparing redistributable runtimes and libraries...');
  await command('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(app, 'scripts', 'bootstrap-windows.ps1'), '-Root', app, '-PrepareOnly', '-SkipGit']);
  configurePortableEnvironment(app);
  const paths = portablePaths(app);
  await command(paths.node, portablePnpmArguments(app, ['lint']), app);
  await command(paths.node, portablePnpmArguments(app, ['test:frontend']), app);
  await command(paths.node, portablePnpmArguments(app, ['build']), app);
  await command(paths.node, [join(app, 'scripts', 'local-build.mjs')], app);
  await command(paths.python, ['-m', 'unittest', 'discover', '-s', 'backend/tests', '-t', 'backend'], app);
  const inventory = await command(paths.node, [join(app, 'scripts', 'dependency-inventory.mjs')], app);
  await writeFile(join(app, 'DEPENDENCIES.json'), inventory, 'utf8');
  const pythonInventory = await command(paths.python, ['-c', 'import importlib.metadata as m,json; print(json.dumps(sorted([{"name":d.metadata["Name"],"version":d.version,"license":d.metadata.get("License-Expression") or d.metadata.get("License") or "UNKNOWN"} for d in m.distributions()],key=lambda d:d["name"].lower())))'], app);
  await writeFile(join(app, 'PYTHON-DEPENDENCIES.json'), pythonInventory, 'utf8');
  await writeFile(join(app, 'build-info.json'), JSON.stringify({ schema: 1, version: packageInfo.version, revision, sourceHash, dirty, channel: releaseTag ? 'stable' : 'preview', tag: releaseTag || null, builtAt: new Date().toISOString(), runtimes: JSON.parse(await readFile(join(app, 'runtime-manifest.json'), 'utf8')).runtimes.map(({ name }) => name) }, null, 2));
  // Create only public, shallow Git metadata. Never copy this workspace's
  // .git/config, credentials, hooks, reflog or local-only Git objects.
  const metadata = join(stage, 'public-metadata');
  // These are generated build directories beneath the verified stage.
  if (dirname(resolve(metadata)) !== stage || dirname(resolve(join(app, '.git'))) !== app) throw new Error('Invalid metadata path.');
  await rm(metadata, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await rm(join(app, '.git'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await command('git', ['init', '--initial-branch=main', metadata]);
  await command('git', ['-C', metadata, 'fetch', '--depth=1', source, revision]);
  await command('git', ['-C', metadata, 'reset', '--mixed', '--quiet', 'FETCH_HEAD']);
  await command('git', ['-C', metadata, 'remote', 'add', 'origin', UPDATE_REPOSITORY]);
  await command('git', ['-C', metadata, 'config', 'core.autocrlf', 'true']);
  await command('git', ['-C', metadata, 'config', 'core.filemode', 'false']);
  await command('git', ['-C', metadata, 'config', 'core.longpaths', 'true']);
  await command('git', ['-C', metadata, 'config', 'branch.main.remote', 'origin']);
  await command('git', ['-C', metadata, 'config', 'branch.main.merge', 'refs/heads/main']);
  const privateGitNames = new Set(['hooks', 'logs', 'info', 'FETCH_HEAD', 'description']);
  await cp(join(metadata, '.git'), join(app, '.git'), { recursive: true,
    filter: path => !relative(join(metadata, '.git'), path).split(/[\\/]/).some(part => privateGitNames.has(part)) });
  // Zip with the bundled Python. Flat hoisted modules and self-contained
  // Python are relocatable; refuse a build containing links to this machine.
  const writer = join(app, 'scripts', 'zip-portable.py');
  if (await sourceSnapshotHash(source, files) !== sourceHash) throw new Error('Source changed during validation. Build a fresh snapshot before distributing.');
  await command(paths.python, [writer, app, resolve(output)], app);
  const smoke = join(outputs, `sm-${randomUUID().slice(0, 8)}`);
  await mkdir(smoke);
  await command(paths.python, ['-m', 'zipfile', '-e', resolve(output), smoke], app);
  await command(paths.node, [join(source, 'scripts', 'smoke-portable.mjs'), join(smoke, 'OptionFinder')], app, 240000);
  const hash = createHash('sha256');
  const { createReadStream } = await import('node:fs');
  for await (const chunk of createReadStream(output)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  if (await sourceSnapshotHash(source, files) !== sourceHash) throw new Error('Source changed while packaging. Do not distribute this archive; build a fresh snapshot.');
  await writeFile(`${output}.sha256`, `${sha256}  ${output.split(/[\\/]/).at(-1)}\n`, 'utf8');
  await writeFile(join(outputs, 'release.json'), JSON.stringify({ schema: 1, tag: releaseTag || `v${packageInfo.version}`, version: packageInfo.version, revision, archive: basename(output), sha256 }, null, 2));
  console.log(`Portable archive ready: ${output} (${Math.round((await stat(output)).size / 1024 / 1024)} MB)`);
  // Retain the staged app for relocation/smoke tests; it is under outputs/,
  // ignored by Git and contains no browser position data.
  return { app, archive: output, stage };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const reuseIndex = process.argv.indexOf('--reuse-stage');
  buildPortable({ reuseStage: reuseIndex >= 0 ? process.argv[reuseIndex + 1] : undefined }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
