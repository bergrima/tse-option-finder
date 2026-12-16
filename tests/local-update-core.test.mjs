import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createUpdater, runCommand } from '../scripts/local-update-core.mjs';

async function fixture(t) {
  const parent = resolve(tmpdir());
  const folder = await mkdtemp(join(parent, 'option-finder-updater-test-'));
  t.after(async () => {
    // Recursive cleanup is limited to this test's explicitly created temp
    // directory, never to the workspace or to a path from update input.
    assert.equal(dirname(resolve(folder)), parent);
    assert.ok(basename(folder).startsWith('option-finder-updater-test-'));
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const remote = join(folder, 'remote.git');
  const publisher = join(folder, 'publisher');
  const local = join(folder, 'local');
  const hooks = join(folder, 'no-hooks');
  await mkdir(hooks);
  async function git(cwd, args) {
    const result = await runCommand('git', ['-c', `core.hooksPath=${hooks}`, ...args], { cwd });
    assert.equal(result.code, 0, result.stderr || result.stdout);
    return result.stdout;
  }
  await git(folder, ['init', '--bare', remote]);
  await git(folder, ['init', '-b', 'main', publisher]);
  for (const [key, value] of [['user.name', 'Updater Tests'], ['user.email', 'updater@example.invalid']]) await git(publisher, ['config', key, value]);
  await writeFile(join(publisher, '.gitignore'), '.option-finder-updater/\n.env*\n');
  await writeFile(join(publisher, 'version.txt'), 'one');
  await git(publisher, ['add', '.']); await git(publisher, ['commit', '-m', 'Initial']);
  await git(publisher, ['remote', 'add', 'origin', remote]); await git(publisher, ['push', '-u', 'origin', 'main']);
  await git(folder, ['clone', '-b', 'main', remote, local]);
  for (const [key, value] of [['user.name', 'Updater Tests'], ['user.email', 'updater@example.invalid']]) await git(local, ['config', key, value]);
  const first = await git(local, ['rev-parse', 'HEAD']);
  async function publish() {
    await writeFile(join(publisher, 'version.txt'), 'two');
    await git(publisher, ['add', 'version.txt']); await git(publisher, ['commit', '-m', 'Next version']);
    await git(publisher, ['push', 'origin', 'main']);
    return git(publisher, ['rev-parse', 'HEAD']);
  }
  let pauses = 0;
  let resumes = 0;
  const updater = options => createUpdater({ root: local, repository: remote, channel: 'preview',
    lifecycle: { pause: async () => { pauses++; }, resume: async () => { resumes++; return { restartRequired: false }; } },
    installDependencies: async () => {}, validate: async () => {}, ...options });
  return { local, remote, publisher, git, first, publish, updater, lifecycle: () => ({ pauses, resumes }) };
}

test('one-click flow recognizes current, then fast-forwards to the checked version and preserves local settings', async t => {
  const f = await fixture(t);
  await writeFile(join(f.local, '.env.local'), 'TEST_SETTING=keep');
  const updater = f.updater();
  await updater.check();
  assert.equal(updater.getState().phase, 'current');
  const latest = await f.publish();
  await updater.check();
  assert.equal(updater.getState().phase, 'available');
  assert.throws(() => updater.install('f'.repeat(40)), /ابتدا/);
  await updater.install(latest);
  assert.equal(updater.getState().phase, 'updated');
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), latest);
  assert.equal(await readFile(join(f.local, 'version.txt'), 'utf8'), 'two');
  assert.equal(await readFile(join(f.local, '.env.local'), 'utf8'), 'TEST_SETTING=keep');
  assert.deepEqual(f.lifecycle(), { pauses: 1, resumes: 1 });
});

test('recovery update installs a checked revision without launching services', async t => {
  const f = await fixture(t);
  const latest = await f.publish();
  const updater = f.updater();
  await updater.check();
  await updater.install(latest, { resume: false });
  assert.equal(updater.getState().phase, 'updated');
  assert.equal(updater.getState().restartRequired, true);
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), latest);
  assert.deepEqual(f.lifecycle(), { pauses: 1, resumes: 0 });
});

test('uncommitted edits and untracked files block installation without stashing or overwriting them', async t => {
  const f = await fixture(t);
  await f.publish();
  await writeFile(join(f.local, 'my-work.txt'), 'keep my changes');
  const updater = f.updater();
  await updater.check();
  assert.equal(updater.getState().phase, 'error');
  assert.match(updater.getState().message, /کامیت‌نشده/);
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), f.first);
  assert.equal(await readFile(join(f.local, 'my-work.txt'), 'utf8'), 'keep my changes');
});

test('failed validation restores the previous commit and resumes only managed services', async t => {
  const f = await fixture(t);
  const latest = await f.publish();
  const updater = f.updater({ validate: async () => { throw new Error('test regression'); } });
  await updater.check(); await updater.install(latest);
  assert.equal(updater.getState().phase, 'error');
  assert.match(updater.getState().message, /نسخهٔ قبلی بازگردانده شد/);
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), f.first);
  assert.equal(await readFile(join(f.local, 'version.txt'), 'utf8'), 'one');
  assert.deepEqual(f.lifecycle(), { pauses: 2, resumes: 1 });
});

test('edits made during installation are never overwritten by rollback', async t => {
  const f = await fixture(t);
  const latest = await f.publish();
  const updater = f.updater({ validate: async () => {
    await writeFile(join(f.local, 'version.txt'), 'edited during update');
    throw new Error('failed validation');
  } });
  await updater.check(); await updater.install(latest);
  assert.equal(updater.getState().phase, 'error');
  assert.match(updater.getState().message, /بازگشت خودکار ممکن نبود/);
  assert.equal(await readFile(join(f.local, 'version.txt'), 'utf8'), 'edited during update');
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), latest);
});

test('a local commit ahead of GitHub is not downgraded and divergent histories are rejected', async t => {
  const f = await fixture(t);
  await writeFile(join(f.local, 'local.txt'), 'local commit');
  await f.git(f.local, ['add', 'local.txt']); await f.git(f.local, ['commit', '-m', 'Local work']);
  const localHead = await f.git(f.local, ['rev-parse', 'HEAD']);
  const updater = f.updater();
  await updater.check();
  assert.equal(updater.getState().phase, 'current');
  await f.publish(); await updater.check();
  assert.equal(updater.getState().phase, 'error');
  assert.match(updater.getState().message, /تاریخچه/);
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), localHead);
});

test('a changed origin is rejected before fetching from it', async t => {
  const f = await fixture(t);
  const updater = f.updater({ repository: `${f.remote}-other` });
  await updater.check();
  assert.equal(updater.getState().phase, 'error');
  assert.match(updater.getState().message, /origin/);
});

test('a concurrent check is rejected instead of starting another Git operation', async t => {
  const f = await fixture(t);
  const updater = f.updater();
  const pending = updater.check();
  assert.throws(() => updater.check(), /در حال اجرا/);
  await pending;
  assert.equal(updater.getState().phase, 'current');
});

test('a commit created during pause is preserved and the checked version is not installed over it', async t => {
  const f = await fixture(t);
  const latest = await f.publish();
  let editedHead;
  const updater = f.updater({ lifecycle: {
    pause: async () => {
      await writeFile(join(f.local, 'local.txt'), 'new local work');
      await f.git(f.local, ['add', 'local.txt']); await f.git(f.local, ['commit', '-m', 'Concurrent change']);
      editedHead = await f.git(f.local, ['rev-parse', 'HEAD']);
    },
    resume: async () => ({ restartRequired: false }),
  } });
  await updater.check(); await updater.install(latest);
  assert.equal(updater.getState().phase, 'error');
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), editedHead);
  assert.equal(await readFile(join(f.local, 'local.txt'), 'utf8'), 'new local work');
});

test('an interrupted install at the current revision is repaired instead of reported as current', async t => {
  const f = await fixture(t);
  await mkdir(join(f.local, '.option-finder-updater'), { recursive: true });
  await writeFile(join(f.local, '.option-finder-updater', 'pending.json'), JSON.stringify({ before: f.first, target: f.first }));
  let forced = false;
  const updater = f.updater({ installDependencies: async (_changes, force) => { forced = force; } });
  await updater.check();
  assert.equal(updater.getState().phase, 'available');
  await updater.install(f.first);
  assert.equal(updater.getState().phase, 'updated');
  assert.equal(forced, true);
  await assert.rejects(readFile(join(f.local, '.option-finder-updater', 'pending.json')), { code: 'ENOENT' });
});

test('stable channel installs only the release tag and rejects a moved tag or withdrawn release', async t => {
  const f = await fixture(t);
  const latest = await f.publish();
  await f.git(f.publisher, ['tag', 'v0.2.0', latest]);
  await f.git(f.publisher, ['push', 'origin', 'refs/tags/v0.2.0']);
  let release = { tag: 'v0.2.0', revision: latest };
  const updater = f.updater({ channel: 'stable', getRelease: async () => release });
  await updater.check();
  assert.equal(updater.getState().phase, 'available');
  release = { tag: 'v0.2.0', revision: f.first };
  await updater.install(latest);
  assert.equal(updater.getState().phase, 'error');
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), f.first);
  await updater.check();
  assert.equal(updater.getState().phase, 'error');
  release = { tag: 'v0.2.0', revision: latest };
  await updater.check(); await updater.install(latest);
  assert.equal(updater.getState().phase, 'updated');
});

test('stable is the default and does not fall back to main when the release is unavailable', async t => {
  const f = await fixture(t);
  await f.publish();
  const updater = createUpdater({ root: f.local, repository: f.remote, getRelease: async () => { throw new Error('release unavailable'); } });
  await updater.check();
  assert.equal(updater.getState().channel, 'stable');
  assert.equal(updater.getState().phase, 'error');
  assert.equal(await f.git(f.local, ['rev-parse', 'HEAD']), f.first);
});
