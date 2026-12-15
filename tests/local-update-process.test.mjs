import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { runCommand, stopOwnedChild } from '../scripts/local-update-core.mjs';

test('only a child created by this process is stopped and commands time out cleanly', async t => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
  t.after(() => stopOwnedChild(child));
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  await stopOwnedChild(child);
  assert.ok(child.exitCode !== null || child.signalCode !== null);
  const result = await runCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 100 });
  assert.equal(result.code, -1);
});


test('an exited launcher finishes even while its detached descendant holds inherited pipes', async () => {
  const started = Date.now();
  const result = await runCommand(process.execPath, ['-e', `const {spawn}=require('node:child_process');spawn(process.execPath,['-e','setTimeout(()=>{},2500)'],{stdio:'inherit',detached:true}).unref();console.log('launcher finished');`], { timeout: 5000 });
  assert.equal(result.code, 0);
  assert.match(result.stdout, /launcher finished/);
  assert.ok(Date.now() - started < 2200);
});
