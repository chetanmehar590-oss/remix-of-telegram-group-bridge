import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { Query } from 'mingo';
import { Api } from 'teleproto';
import bigInt from 'big-integer';
import { peer, sendAccountMessage } from './account-forwarding.mjs';

// Scripted driver/SDK contracts only: these do not authorize or send to real Telegram groups.
function fixture({ broadcast = false, participant = { className: 'ChannelParticipantSelf' }, restricted = false } = {}) {
  const accountId = 'a'.repeat(24), chatId = '-100111';
  const rows = {
    users: [{ telegram_id: 123, account_status: 'active' }],
    user_authorizations: [{ user_id: 123, status: 'approved' }],
    telegram_accounts: [{ _id: new ObjectId(accountId), user_id: 123, telegram_user_id: 123, connection_status: 'connected', enabled: true, forwarding_enabled: true }],
    telegram_account_dialogs: [{ account_id: accountId, user_id: 123, telegram_chat_id: chatId, access_status: 'accessible', type: broadcast ? 'channel' : 'supergroup', send_permission: broadcast ? 'denied' : 'allowed', input_peer: { kind: 'channel', id: '111', hash: '222' } }],
    groups: [],
  };
  const db = { collection: name => ({ findOne: async filter => rows[name]?.find(r => new Query(filter).test(r)) ?? null }) };
  const entity = new Api.Channel({ id: bigInt(111), accessHash: bigInt(222), title: 'Test-only channel', photo: new Api.ChatPhotoEmpty(), date: 1, broadcast, megagroup: !broadcast, defaultBannedRights: restricted ? new Api.ChatBannedRights({ sendMessages: true, untilDate: 0 }) : undefined });
  let resolved;
  const client = { getEntity: async input => { resolved = input; return entity; }, getParticipant: async () => ({ participant }), getInputEntity: async () => 'verified-peer' };
  return { db, client, rows, task: { ownerTelegramId: 123, accountIds: [accountId], targetChatIds: [chatId] }, chatId, accountId, get resolved() { return resolved; } };
}
test('ordinary supergroup member uses its own saved input peer without Bot API administration', async () => {
  const f = fixture(); assert.equal(await peer(f.client, f.db, f.task, f.chatId, false), 'verified-peer');
  assert.equal(f.resolved.className, 'InputPeerChannel'); assert.equal(String(f.resolved.channelId), '111');
});
test('channel subscriber without posting rights cannot be a destination', async () => {
  const f = fixture({ broadcast: true }); await assert.rejects(peer(f.client, f.db, f.task, f.chatId, false), /access changed/); assert.equal(f.resolved, undefined);
});
test('left participant is rejected before sending', async () => {
  const f = fixture({ participant: { className: 'ChannelParticipantLeft' } }); await assert.rejects(peer(f.client, f.db, f.task, f.chatId, false), /cannot access/);
});
test('a group whose scan did not verify sending is rejected before provider calls', async () => {
  const f = fixture(); f.rows.telegram_account_dialogs[0].send_permission = 'unverified';
  await assert.rejects(peer(f.client, f.db, f.task, f.chatId, false), /access changed/); assert.equal(f.resolved, undefined);
});
test('default supergroup sending restrictions are honored', async () => {
  const f = fixture({ restricted: true }); await assert.rejects(peer(f.client, f.db, f.task, f.chatId, false), /cannot send/);
});
test('an account owned by another user cannot use the discovered peer, before provider calls', async () => {
  const f = fixture(); f.rows.telegram_accounts[0].user_id = 456;
  await assert.rejects(peer(f.client, f.db, f.task, f.chatId, false), /access changed/); assert.equal(f.resolved, undefined);
});
test('submission refuses an unselected destination and different account', async () => {
  const f = fixture();
  await assert.rejects(sendAccountMessage(f.db, { id: f.accountId }, f.task, '-100999', 0), /not selected/);
  await assert.rejects(sendAccountMessage(f.db, { id: 'b'.repeat(24) }, f.task, f.chatId, 0), /not selected/);
});