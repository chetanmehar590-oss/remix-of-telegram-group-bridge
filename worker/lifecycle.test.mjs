import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drainWorker, withTrackedTask } from './lifecycle.mjs';
test('failed forwarding clears its active task before restore drain', async () => {
  let current = null;
  await assert.rejects(withTrackedTask('task', v => {current=v;}, async () => {assert.equal(current,'task');throw new Error('failed');}), /failed/);
  assert.equal(current,null);
});
test('restore drain waits for active account jobs even when dispatch is idle', async () => {
  let active=true, checks=0, time=0;
  await drainWorker(()=>active,{clock:()=>time,wait:async()=>{checks++;time+=100;active=false;}});
  assert.equal(checks,1);assert.equal(active,false);
});
test('restore aborts when jobs cannot drain within its bound', async () => {
  let time=0;
  await assert.rejects(drainWorker(()=>true,{clock:()=>time,wait:async()=>{time+=100;},timeout:200}),/restore aborted/);
});
