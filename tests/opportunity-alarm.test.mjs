import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleUrl } from './module-loader.mjs';

const { evaluateOpportunityAlarm, isAlarmQuoteFresh } = await import(moduleUrl('../lib/opportunity-alarm.ts'));
const sample = { scope: 'اهرم:filters', matchingIds: ['put-1'], healthy: true, now: 100000 };

test('arming reports existing matches once; price polls, duplicate rows and sorting do not repeat it', () => {
  const first = evaluateOpportunityAlarm(null, { ...sample, matchingIds: ['put-2', 'put-1', 'put-1'] });
  assert.deepEqual(first.newIds, ['put-1', 'put-2']);
  const repeat = evaluateOpportunityAlarm(first.state, { ...sample, matchingIds: ['put-1', 'put-2'], now: 200000 });
  assert.deepEqual(repeat.newIds, []);
  const added = evaluateOpportunityAlarm(repeat.state, { ...sample, matchingIds: ['put-3', 'put-2', 'put-1'], now: 201000 });
  assert.deepEqual(added.newIds, ['put-3']);
});

test('a later match after an empty table triggers and true re-entry is rate limited', () => {
  const empty = evaluateOpportunityAlarm(null, { ...sample, matchingIds: [] });
  const entry = evaluateOpportunityAlarm(empty.state, { ...sample, now: 101000 });
  assert.deepEqual(entry.newIds, ['put-1']);
  const gone = evaluateOpportunityAlarm(entry.state, { ...sample, matchingIds: [], now: 102000 });
  const tooSoon = evaluateOpportunityAlarm(gone.state, { ...sample, now: 103000 });
  assert.deepEqual(tooSoon.newIds, []);
  const goneAgain = evaluateOpportunityAlarm(tooSoon.state, { ...sample, matchingIds: [], now: 130000 });
  const reentry = evaluateOpportunityAlarm(goneAgain.state, { ...sample, now: 131000 });
  assert.deepEqual(reentry.newIds, ['put-1']);
});

test('failed or stale source snapshots pause monitoring without manufacturing a new opportunity on recovery', () => {
  const first = evaluateOpportunityAlarm(null, sample);
  const failure = evaluateOpportunityAlarm(first.state, { ...sample, matchingIds: [], healthy: false, now: 140000 });
  assert.equal(failure.state, first.state);
  assert.deepEqual(failure.newIds, []);
  const recovered = evaluateOpportunityAlarm(failure.state, { ...sample, now: 141000 });
  assert.deepEqual(recovered.newIds, []);
  const unavailableAtArm = evaluateOpportunityAlarm(null, { ...sample, healthy: false });
  assert.equal(unavailableAtArm.state, null);
  assert.deepEqual(evaluateOpportunityAlarm(unavailableAtArm.state, sample).newIds, ['put-1']);
});

test('changing criteria allows new matches while a short per-symbol cooldown prevents editing noise', () => {
  const first = evaluateOpportunityAlarm(null, sample);
  const changed = evaluateOpportunityAlarm(first.state, { ...sample, scope: 'اهرم:other-filter', matchingIds: ['put-1', 'put-2'], now: 101000 });
  assert.deepEqual(changed.newIds, ['put-2']);
  assert.deepEqual(evaluateOpportunityAlarm(null, sample).newIds, ['put-1']);
});

test('freshness rejects old, missing and invalid timestamps, with a small tolerance for clock skew', () => {
  const now = Date.parse('2026-12-13T07:00:00Z');
  assert.equal(isAlarmQuoteFresh('2026-12-13T06:59:50Z', now), true);
  assert.equal(isAlarmQuoteFresh('2026-12-13T06:59:44Z', now), false);
  assert.equal(isAlarmQuoteFresh('2026-12-13T07:00:04Z', now), true);
  assert.equal(isAlarmQuoteFresh('2026-12-13T07:00:06Z', now), false);
  assert.equal(isAlarmQuoteFresh(undefined, now), false);
  assert.equal(isAlarmQuoteFresh('invalid', now), false);
});
