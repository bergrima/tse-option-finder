import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { createUserBackups, BACKUP_LIMIT } from '../scripts/user-backups.mjs';

test('disk backups survive browser loss, deduplicate, rotate and reject traversal and invalid bodies', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'option-finder-backups-'));
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(directory.includes('option-finder-backups-'));
    await rm(directory, { recursive: true, force: true });
  });
  const backups = createUserBackups(directory);
  const raw = JSON.stringify({ version: 3, positions: [], history: [] });
  const first = await backups.save(raw);
  await backups.save(raw);
  assert.equal((await backups.list()).length, 1);
  await backups.save(JSON.stringify({ version: 3, positions: [], history: [], profile: 'another' }));
  await backups.save(raw);
  assert.equal((await backups.list()).length, 2); // Alternating browser profiles must not fill retention with duplicates.
  assert.equal(await createUserBackups(directory).read(first.name), raw);
  await assert.rejects(backups.read('../private.json'));
  await assert.rejects(backups.save('{}'));
  await assert.rejects(backups.save('x'.repeat(BACKUP_LIMIT + 1)));
  for (let i = 0; i < 22; i++) await backups.save(JSON.stringify({ version: 3, positions: [], history: [], sequence: i }));
  assert.equal((await backups.list()).length, 20);
  const latest = (await backups.list())[0];
  assert.equal(JSON.parse(await readFile(join(directory, latest.name), 'utf8')).sequence, 21);
});
