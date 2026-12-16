import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSync, closeSync, fstatSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { writeLocalLog } from '../scripts/local-logs.mjs';

test('managed service logs stay bounded while running', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'option-finder-logs-'));
  t.after(async () => { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true }); });
  const path = join(directory, 'service.log');
  const fd = openSync(path, 'a');
  try {
    for (let i = 0; i < 40; i++) writeLocalLog(fd, 'x'.repeat(128 * 1024), path);
    assert.ok(fstatSync(fd).size < 2 * 1024 * 1024);
    assert.ok(readFileSync(path, 'utf8').includes('discarded'));
  } finally { closeSync(fd); }
});
