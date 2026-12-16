import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, basename, join, resolve } from 'node:path';
import { dependencySignature, prepareLocal, adoptArchiveRepository } from '../scripts/prepare-local.mjs';
import { portablePaths, repairPortableModuleMetadata } from '../scripts/runtime-paths.mjs';
import { sourceFileAllowed, syncPortableSource, sourceSnapshotHash } from '../scripts/build-portable.mjs';
import { runCommand } from '../scripts/local-update-core.mjs';

async function temporary(t) {
  const base = resolve(tmpdir());
  const path = await mkdtemp(join(base, 'option-finder-portable-test-'));
  t.after(async () => {
    assert.equal(dirname(resolve(path)), base);
    assert.ok(basename(path).startsWith('option-finder-portable-test-'));
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return path;
}

test('preparation installs automatically once, then skips installs after relocating the whole app', async t => {
  const folder = await temporary(t);
  const root = join(folder, 'first app');
  await mkdir(join(root, 'backend'), { recursive: true });
  await copyFile('runtime-manifest.json', join(root, 'runtime-manifest.json'));
  await writeFile(join(root, 'backend', 'constraints.txt'), '# test constraints');
  const snapshot = await sourceSnapshotHash(root, ['backend/constraints.txt']);
  await writeFile(join(root, 'backend', 'constraints.txt'), '# updated test constraints');
  assert.notEqual(await sourceSnapshotHash(root, ['backend/constraints.txt']), snapshot);
  for (const [file, text] of [['package.json', '{}'], ['pnpm-lock.yaml', 'lock'], ['pnpm-workspace.yaml', 'workspace'], ['backend/requirements.txt', 'fastapi==0.118.0']]) await writeFile(join(root, file), text);
  const paths = portablePaths(root);
  for (const path of Object.values(paths)) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, 'test executable'); }
  await mkdir(join(root, 'node_modules', 'vinext', 'dist'), { recursive: true });
  await writeFile(join(root, 'node_modules', 'vinext', 'dist', 'cli.js'), 'test');
  const environment = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key];
    Object.assign(process.env, environment);
  });
  const calls = [];
  const run = async (command, args) => { calls.push({ command, args }); return { code: 0, stdout: '', stderr: '' }; };
  await prepareLocal(root, { run, skipGit: true });
  assert.ok(calls.some(call => call.args.includes('install') && call.args.includes('--config.node-linker=hoisted')));
  assert.ok(calls.some(call => call.args.includes('pip') && call.args.includes('install')));
  const signature = await dependencySignature(root);
  const relocated = join(folder, 'moved app with spaces');
  await cp(root, relocated, { recursive: true });
  assert.equal(await dependencySignature(relocated), signature);
  calls.length = 0;
  await prepareLocal(relocated, { run, skipGit: true });
  assert.equal(calls.length, 1); // Only a local Python import smoke check.
  await writeFile(join(relocated, 'backend', 'requirements.txt'), 'fastapi==0.118.0\nuvicorn==0.37.0');
  calls.length = 0;
  await prepareLocal(relocated, { run, skipGit: true });
  assert.ok(calls.some(call => call.args.includes('install')));
});

test('an unchanged source ZIP gains update metadata without rewriting source; modified source is preserved', async t => {
  const folder = await temporary(t);
  const remote = join(folder, 'public-source');
  await mkdir(remote);
  const git = async (cwd, args) => {
    const result = await runCommand('git', args, { cwd });
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };
  await git(remote, ['init', '-b', 'main']);
  await git(remote, ['config', 'user.name', 'Portable Tests']);
  await git(remote, ['config', 'user.email', 'portable@example.invalid']);
  await writeFile(join(remote, '.gitignore'), '.runtime/\n.distribution.json\n');
  await writeFile(join(remote, 'source.txt'), 'official source\n');
  await git(remote, ['add', '.']); await git(remote, ['commit', '-m', 'Public source']);
  const archive = join(folder, 'downloaded archive');
  await mkdir(archive);
  await copyFile(join(remote, '.gitignore'), join(archive, '.gitignore'));
  await copyFile(join(remote, 'source.txt'), join(archive, 'source.txt'));
  assert.equal(await adoptArchiveRepository(archive, { repository: remote }), true);
  assert.equal(await git(archive, ['status', '--porcelain']), '');
  assert.equal(await readFile(join(archive, 'source.txt'), 'utf8'), 'official source\n');
  const modified = join(folder, 'edited archive');
  await mkdir(modified);
  await copyFile(join(remote, '.gitignore'), join(modified, '.gitignore'));
  await writeFile(join(modified, 'source.txt'), 'my local edits');
  await assert.rejects(adoptArchiveRepository(modified, { repository: remote }));
  assert.equal(await readFile(join(modified, 'source.txt'), 'utf8'), 'my local edits');
  await assert.rejects(readFile(join(modified, '.git', 'HEAD')), { code: 'ENOENT' });
});

test('portable packaging excludes local credentials, runtime caches and personal backup files', () => {
  for (const path of ['.env.local', '.env.production', 'private.pem', '.git/config', '.runtime/cache.json', 'backend/.venv/pyvenv.cfg', 'outputs/report.json', 'positions-backup.json']) assert.equal(sourceFileAllowed(path), false, path);
  for (const path of ['Start.cmd', 'Update.cmd', 'runtime-manifest.json', 'scripts/bootstrap-windows.ps1', 'backend/requirements.txt', '.env.example', 'public/favicon.svg']) assert.equal(sourceFileAllowed(path), true, path);
});

test('portable source includes every tracked file so clean releases stay clean after extraction', async () => {
  const result = await runCommand('git', ['ls-files', '-z'], { cwd: process.cwd() });
  assert.equal(result.code, 0, result.stderr);
  const omitted = result.stdout.split('\0').filter(path => path && !sourceFileAllowed(path));
  assert.deepEqual(omitted, [], 'Tracked files omitted from the ZIP would appear deleted and block stable updates.');
});

test('reused packaging stages remove retired source files but preserve runtime caches and reject traversal', async t => {
  const folder = await temporary(t);
  const source = join(folder, 'source');
  const app = join(folder, 'stage');
  await mkdir(join(source, 'scripts'), { recursive: true });
  await mkdir(join(app, 'scripts'), { recursive: true });
  await mkdir(join(app, '.runtime'), { recursive: true });
  await writeFile(join(source, 'scripts/current.mjs'), 'current');
  await writeFile(join(app, 'scripts/retired.mjs'), 'retired');
  await writeFile(join(app, 'components.json'), 'old generator config');
  await writeFile(join(app, '.runtime/cache'), 'keep cached runtimes');
  await syncPortableSource(source, app, ['scripts/current.mjs', 'scripts/retired.mjs'], ['scripts/retired.mjs', 'components.json']);
  assert.equal(await readFile(join(app, 'scripts/current.mjs'), 'utf8'), 'current');
  await assert.rejects(readFile(join(app, 'scripts/retired.mjs')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(app, 'components.json')), { code: 'ENOENT' });
  assert.equal(await readFile(join(app, '.runtime/cache'), 'utf8'), 'keep cached runtimes');
  await assert.rejects(syncPortableSource(source, app, ['scripts/current.mjs'], ['../outside']), /Invalid source path/);
});

test('relocated pnpm metadata is repaired without deleting installed package files', async t => {
  const root = await temporary(t);
  await mkdir(join(root, 'node_modules'), { recursive: true });
  const metadata = join(root, 'node_modules', '.modules.yaml');
  await writeFile(join(root, 'node_modules', 'keep.txt'), 'installed package');
  await writeFile(metadata, JSON.stringify({ nodeLinker: 'hoisted', storeDir: 'C:/previous-machine/.runtime/store/v11' }));
  assert.equal(await repairPortableModuleMetadata(root), true);
  assert.equal(await readFile(join(root, 'node_modules', 'keep.txt'), 'utf8'), 'installed package');
  await writeFile(metadata, JSON.stringify({ nodeLinker: 'hoisted', storeDir: join(root, '.runtime', 'store', 'v11') }));
  assert.equal(await repairPortableModuleMetadata(root), false);
});

test('the Windows ZIP keeps real store packages, excludes caches and omits other-platform native binaries', async t => {
  const root = await temporary(t);
  const app = join(root, 'app');
  for (const [file, contents] of [
    ['node_modules/@tanstack/store/index.js', 'keep'], ['.runtime/store/cache.txt', 'cache'],
    ['.env.local', 'secret'], ['.env.example', 'example'],
    ['node_modules/linux-native/package.json', '{"os":["linux"],"cpu":["x64"]}'], ['node_modules/linux-native/binary', 'omit'],
    ['node_modules/windows-native/package.json', '{"os":["win32"],"cpu":["x64"]}'], ['node_modules/windows-native/binary', 'keep'],
  ]) { const path = join(app, file); await mkdir(dirname(path), { recursive: true }); await writeFile(path, contents); }
  const localPython = join(process.cwd(), 'backend', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const python = (await import('node:fs')).existsSync(localPython) ? localPython : 'python';
  const archive = join(root, 'portable.zip');
  const packed = await runCommand(python, [join(process.cwd(), 'scripts', 'zip-portable.py'), app, archive]);
  assert.equal(packed.code, 0, packed.stderr);
  const listed = await runCommand(python, ['-c', 'import json,sys,zipfile;print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', archive]);
  assert.equal(listed.code, 0, listed.stderr);
  const names = JSON.parse(listed.stdout);
  assert.ok(names.includes('OptionFinder/node_modules/@tanstack/store/index.js'));
  assert.ok(names.includes('OptionFinder/node_modules/windows-native/binary'));
  assert.ok(names.includes('OptionFinder/.env.example'));
  assert.ok(!names.some(name => name.includes('linux-native') || name.includes('/.runtime/store/') || name.endsWith('.env.local')));
});
