import assert from 'node:assert/strict';
import test from 'node:test';
import { moduleUrl } from './module-loader.mjs';
const { readMarkedIds, toggleStoredMark } = await import(moduleUrl('../lib/persisted-marks.ts'));

test('marking preserves existing strategy IDs and leaves legacy snapshots and positions untouched', () => {
  const data = new Map([['calls', '["existing"]'], ['other-strategy', '["other"]'], ['option-finder:marked-opportunities', 'legacy snapshot'], ['positions', 'personal ledger']]);
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  toggleStoredMark(storage, 'calls', 'new');
  assert.deepEqual(readMarkedIds(storage, 'calls'), ['existing', 'new']);
  toggleStoredMark(storage, 'calls', 'existing');
  assert.deepEqual(readMarkedIds(storage, 'calls'), ['new']);
  assert.equal(data.get('other-strategy'), '["other"]');
  assert.equal(data.get('option-finder:marked-opportunities'), 'legacy snapshot');
  assert.equal(data.get('positions'), 'personal ledger');
  data.set('calls', 'broken JSON');
  assert.deepEqual(readMarkedIds(storage, 'calls'), []);
});
