import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { ensureLocalBuild, isLocalBuildCurrent } from '../scripts/local-build.mjs';

test('local startup reuses its build and rebuilds after source changes or replaced output', async t => {
  const outputs = resolve('outputs');
  await mkdir(outputs, { recursive: true });
  const root = await mkdtemp(join(outputs, 'local-build-test-'));
  t.after(async () => {
    assert.ok(resolve(root).startsWith(`${outputs}${sep}`));
    await rm(root, { recursive: true, force: true });
  });
  for (const directory of ['app', 'components', 'lib', 'hooks', 'domain', 'public', 'scripts', '.openai', 'backend/financial_service', 'dist/server/ssr', 'dist/client/.vite']) await mkdir(join(root, directory), { recursive: true });
  for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'vite.config.ts', 'tsconfig.json', '.openai/hosting.json', 'backend/financial_service/fees.json', 'app/page.tsx']) await writeFile(join(root, file), 'initial');
  await writeFile(join(root, 'positions-backup.json'), 'personal data');
  await writeFile(join(root, 'middleware.ts'), 'initial');
  let builds = 0;
  const run = async (command, args, options) => {
    assert.equal(args.at(-1), 'build');
    assert.equal(options.env.OPTION_FINDER_LOCAL, '1');
    builds++;
    for (const path of ['dist/server/index.js', 'dist/server/ssr/index.js', 'dist/client/.vite/manifest.json', 'dist/client/chart.js']) await writeFile(join(root, path), `build ${builds}`);
    return { code: 0, stdout: '', stderr: '' };
  };
  const options = { run, log: () => {} };
  assert.equal(await ensureLocalBuild(root, options), true);
  assert.equal(await isLocalBuildCurrent(root), true);
  assert.equal(await ensureLocalBuild(root, options), false);
  assert.equal(builds, 1);
  await writeFile(join(root, 'app/page.tsx'), 'changed');
  assert.equal(await isLocalBuildCurrent(root), false);
  assert.equal(await ensureLocalBuild(root, options), true);
  await writeFile(join(root, 'dist/server/index.js'), 'another build');
  assert.equal(await ensureLocalBuild(root, options), true);
  await unlink(join(root, 'dist/client/chart.js'));
  assert.equal(await ensureLocalBuild(root, options), true);
  await writeFile(join(root, 'dist/client/chart.js'), 'corrupted chunk');
  assert.equal(await ensureLocalBuild(root, options), true);
  assert.equal(await readFile(join(root, 'positions-backup.json'), 'utf8'), 'personal data');
  await writeFile(join(root, 'app/page.tsx'), 'changed again');
  await assert.rejects(ensureLocalBuild(root, { run: async () => ({ code: 1 }), log: () => {} }), /ناموفق/);
  assert.equal(await ensureLocalBuild(root, options), true);
});
