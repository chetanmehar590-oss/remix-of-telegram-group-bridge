import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorizedAccount, authFailure, safeError, leaseAccount, releaseAccount } from './account-runtime.mjs';
import { messageRandomId } from './account-forwarding.mjs';
const account={user_id:123,enabled:true,forwarding_enabled:true,account_status:'active',connection_status:'connected',last_checked_at:new Date()};
test('account use requires ownership or assigned consent',()=> { assert.equal(authorizedAccount(account,456),false); assert.equal(authorizedAccount({...account,assigned_user_id:456,authorized_user_ids:[456]},456),true); });
test('stale and revoked sessions cannot send',()=>{assert.equal(authorizedAccount({...account,connection_status:'revoked'},123),false);assert.equal(authorizedAccount({...account,last_checked_at:new Date(0)},123),false);});
test('session failures are classified without returning raw provider secrets',()=>{assert.equal(authFailure({errorMessage:'SESSION_REVOKED'}),true);assert.equal(safeError({message:'secret-token'}),'Telegram account operation failed; retry or reconnect');});
test('FloodWait preserves provider interval',()=>{assert.equal(safeError({seconds:217}),'Telegram FloodWait: 217 seconds');});
test('leases use an atomic conditional claim and owner-bound release',async()=>{const calls=[];const db={collection:()=>({findOneAndUpdate:async(...args)=>{calls.push(args);return account;},updateOne:async(...args)=>{calls.push(args);}})};await leaseAccount(db,'a'.repeat(24),'worker1');await releaseAccount(db,'a'.repeat(24),'worker1');assert.equal(calls[0][0].$and[0].$or[2].lease_owner,'worker1');assert.equal(calls[1][0].lease_owner,'worker1');});
test('Telegram forwarding random ID is stable per task/message/target',()=>{assert.equal(messageRandomId('task','-100123',5).toString(),messageRandomId('task','-100123',5).toString());assert.notEqual(messageRandomId('task','-100123',5).toString(),messageRandomId('task','-100123',6).toString());});

test('SDK request configuration makes one attempt and never auto-skips FloodWait',async()=>{ const {mtprotoOptions}=await import('./account-runtime.mjs');assert.equal(mtprotoOptions.requestRetries,1);assert.equal(mtprotoOptions.floodSleepThreshold,0);assert.equal(mtprotoOptions.autoReconnect,false);});
