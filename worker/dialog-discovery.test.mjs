// Scripted Telegram and in-memory Mongo contracts ONLY; never evidence of a live scan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId, BSON } from 'mongodb';
import { Query } from 'mingo';
import { Api } from 'teleproto';
import { dialogDiscoveryEngine, fetchDialogPage, initializeDiscovery } from './dialog-discovery.mjs';
import { discoveryEligible, discoveryError, discoveryChat, DISCOVERY_INTERVAL_MS } from './dialog-discovery-core.mjs';

function database() {
  const store = {};
  const matches = (d, q) => new Query(q).test(d);
  const apply = (d, u, insert = false) => {
    Object.assign(d, insert ? u.$setOnInsert : {}, u.$set);
    for (const k of Object.keys(u.$unset ?? {})) delete d[k];
    for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + v;
  };
  const collection = n => {
    const rows = () => store[n] ??= [];
    return {
      findOne: async q => rows().find(d => matches(d, q)) ?? null,
      updateOne: async (q, u, opts = {}) => {
        let d = rows().find(d => matches(d, q)); let inserted = false;
        if (!d && opts.upsert) { d = { _id: q._id ?? new ObjectId(), ...Object.fromEntries(Object.entries(q).filter(([k, v]) => !k.startsWith('$') && typeof v !== 'object')) }; rows().push(d); inserted = true; }
        if (d) apply(d, u, inserted);
        return { matchedCount: d && !inserted ? 1 : 0, upsertedCount: inserted ? 1 : 0 };
      },
      updateMany: async (q, u) => { const found = rows().filter(d => matches(d, q)); found.forEach(d => apply(d, u)); return { matchedCount: found.length }; },
      findOneAndUpdate: async (q, u, opts = {}) => {
        const found = rows().filter(d => matches(d, q));
        if (opts.sort) found.sort((a, b) => +a.next_attempt_at - +b.next_attempt_at);
        const d = found[0]; if (!d) return null; apply(d, u); return { ...d };
      },
    };
  };
  return { store, collection, client: { startSession: () => ({ endSession: async () => {}, withTransaction: async fn => {
    const before = BSON.deserialize(BSON.serialize(store));
    try { return await fn(); } catch (e) { for (const k of Object.keys(store)) delete store[k]; Object.assign(store, before); throw e; }
  } }) } };
}
function setup(count = 1, fetchPage) {
  const db = database(); let now = Date.now();
  db.store.users = [{ telegram_id: 321, account_status: 'active' }];
  db.store.user_authorizations = [{ user_id: 321, status: 'approved' }];
  db.store.telegram_accounts = Array.from({ length: count }, (_, i) => ({ _id: new ObjectId(), user_id: 321, telegram_user_id: 800 + i, enabled: true, account_status: 'active', connection_status: 'connected', encrypted_session_reference: `test-session-${i}`, discovery_registered: true, discovery_schema: 2, discovery_requested_at: new Date(now) }));
  const opened = []; const calls = [];
  const engine = dialogDiscoveryEngine(db, { workerId: 'test', clock: () => now, open: async a => { opened.push(a.telegram_user_id); return { accountId: String(a._id), disconnect: async () => {} }; }, fetchPage: async (c, cursor) => { calls.push({ accountId: c.accountId, cursor }); return fetchPage(c, cursor); } });
  return { db, engine, opened, calls, advance: ms => { now += ms; }, run: async n => { for (let i = 0; i < n; i++) { await engine.tick(); now += 2000; } } };
}
const row = (id = '-100111') => ({ telegram_chat_id: id, title: 'Test dialog', username: null, type: 'supergroup', access_status: 'accessible', member_count: null });

test('eligibility does not depend on forwarding enabled, but rejects disabled/revoked sessions', () => {
  const a = { connection_status: 'connected', account_status: 'active', enabled: true, encrypted_session_reference: 'test', forwarding_enabled: false };
  assert.equal(discoveryEligible(a), true);
  for (const change of [{ removed_at: new Date() }, { connection_status: 'revoked' }, { owner_enabled: false }, { enabled: false }]) assert.equal(discoveryEligible({ ...a, ...change }), false);
});
test('groups, supergroups and channels are classified from Telegram, forbidden chats stay inaccessible', () => {
  assert.equal(discoveryChat({ className: 'Chat', title: 'basic' }, '-12').type, 'group');
  assert.equal(discoveryChat({ className: 'Channel', megagroup: true }, '-10012').type, 'supergroup');
  assert.equal(discoveryChat({ className: 'Channel' }, '-10012').type, 'channel');
  assert.equal(discoveryChat({ className: 'ChannelForbidden' }, '-10012').access_status, 'inaccessible');
  assert.equal(discoveryChat({ className: 'User' }, '12'), null);
});
test('two accounts paginate main/archive separately and keep duplicate chat IDs isolated', async () => {
  const s = setup(2, async (_c, cursor) => ({ rows: [row()], ended: cursor.folder === 1 || cursor.id === 5, cursor: { ...cursor, id: 5 } }));
  await s.run(8);
  assert.equal(s.db.store.telegram_account_dialogs.length, 2);
  assert.equal(new Set(s.db.store.telegram_account_dialogs.map(d => d.account_id)).size, 2);
  for (const job of s.db.store.telegram_dialog_syncs) { assert.equal(job.status, 'completed'); assert.equal(job.pages, 3); assert.equal(job.discovered, 1); assert.equal(job.synced, 1); assert.equal(job.pagination_complete, true); }
  for (const a of s.db.store.telegram_accounts) assert.deepEqual(s.calls.filter(c => c.accountId === String(a._id)).map(c => c.cursor.folder), [0, 0, 1]);
  assert.deepEqual(new Set(s.opened), new Set([800, 801]));
  assert.equal(s.db.store.groups, undefined); assert.equal(s.db.store.forwarding_tasks, undefined);
});
test('periodic six-hour resync updates titles, preserves uniqueness, and marks absent dialogs only after archive end', async () => {
  let pass = 1;
  const s = setup(1, async (_c, cursor) => ({ rows: cursor.folder === 0 ? [{ ...row(pass === 1 ? '-100111' : '-100222'), title: `Pass ${pass}` }] : [], ended: true, cursor }));
  await s.run(2); pass = 2; s.advance(DISCOVERY_INTERVAL_MS); await s.run(1);
  assert.equal(s.db.store.telegram_account_dialogs[0].access_status, 'accessible');
  assert.equal(s.db.store.telegram_dialog_syncs[0].pagination_complete, false);
  await s.run(1);
  assert.equal(s.db.store.telegram_account_dialogs[0].access_status, 'no_longer_visible');
  assert.equal(s.db.store.telegram_account_dialogs[1].title, 'Pass 2');
  assert.equal(s.db.store.telegram_dialog_syncs[0].discovered, 1);
});
test('FLOOD_WAIT checkpoints the same cursor, persists cooldown and does not retry early', async () => {
  let fail = true;
  const s = setup(1, async (_c, cursor) => { if (fail) throw Object.assign(new Error('FLOOD_WAIT_60'), { seconds: 60 }); return { rows: [row()], ended: true, cursor }; });
  await s.run(1); const j = s.db.store.telegram_dialog_syncs[0];
  assert.equal(j.status, 'retry'); assert.equal(j.discovered, 0); assert.equal(j.cursor.folder, 0);
  assert.equal(j.error, 'Telegram FLOOD_WAIT: retry in 60 seconds');
  await s.run(2); assert.equal(s.calls.length, 1);
  fail = false; s.advance(60000); await s.run(2);
  assert.equal(s.db.store.telegram_dialog_syncs[0].status, 'completed');
});
test('network errors retry with bounded backoff and unknown errors never expose raw secrets', () => {
  assert.equal(discoveryError(new Error('ECONNRESET'), 0).delay, 5000);
  assert.equal(discoveryError(new Error('ECONNRESET'), 4).retry, true);
  assert.equal(discoveryError(new Error('ECONNRESET'), 5).retry, false);
  assert.equal(discoveryError(new Error('credential: sensitive')).message.includes('sensitive'), false);
});
test('inaccessible chats count as failed and fully paginated results remain partial, not successful', async () => {
  const s = setup(1, async (_c, cursor) => ({ rows: [{ ...row(), access_status: 'inaccessible' }], ended: true, cursor }));
  await s.run(2); const j = s.db.store.telegram_dialog_syncs[0];
  assert.equal(j.status, 'partial'); assert.equal(j.failed, 1); assert.equal(j.synced, 0); assert.equal(j.pagination_complete, true);
});
test('a revoked/disabled account during a page prevents catalogue writes and scan completion', async () => {
  const s = setup(1, async (_c, cursor) => { s.db.store.telegram_accounts[0].enabled = false; return { rows: [row()], ended: true, cursor }; });
  await s.run(1);
  assert.equal(s.db.store.telegram_account_dialogs?.length ?? 0, 0); assert.equal(s.db.store.telegram_dialog_syncs[0].status, 'failed');
});
test('empty authorized account paginates both folders before claiming completion', async () => {
  const s = setup(1, async (_c, cursor) => ({ rows: [], ended: true, cursor }));
  await s.run(1); assert.equal(s.db.store.telegram_dialog_syncs[0].status, 'queued');
  await s.run(1); assert.equal(s.db.store.telegram_dialog_syncs[0].status, 'completed'); assert.equal(s.db.store.telegram_dialog_syncs[0].discovered, 0);
});
test('expired discovery lease resumes the persisted cursor', async () => {
  const s = setup(1, async (_c, cursor) => ({ rows: [], ended: true, cursor })); await s.run(1);
  const j = s.db.store.telegram_dialog_syncs[0]; j.status = 'running'; j.lease_owner = 'dead'; j.lease_until = new Date(0);
  await s.run(1); assert.equal(s.calls[1].cursor.folder, 1); assert.equal(s.db.store.telegram_dialog_syncs[0].status, 'completed');
});

const cursor = { folder: 0, date: 0, id: 0, peer: null, excludePinned: false };
const chat = new Api.Channel({ id: 111n, accessHash: 22n, title: 'Test channel', megagroup: true });
const peer = new Api.PeerChannel({ channelId: 111n });
const dialog = new Api.Dialog({ peer, topMessage: 9 });
const message = new Api.Message({ id: 9, peerId: peer, date: 1000 });
test('real SDK GetDialogs request includes pinned dialogs; a short slice continues and stores peer offsets', async () => {
  let request;
  const page = await fetchDialogPage({ invoke: async r => { request = r; return new Api.messages.DialogsSlice({ count: 400, dialogs: [dialog], chats: [chat], users: [], messages: [message] }); } }, cursor);
  assert.equal(request.className, 'messages.GetDialogs'); assert.equal(request.limit, 100); assert.equal(request.folderId, 0); assert.equal(request.excludePinned, false);
  assert.equal(page.ended, false); assert.equal(page.cursor.id, 9); assert.equal(page.cursor.date, 1000); assert.equal(page.cursor.peer.hash, '22');
  assert.equal(page.rows[0].telegram_chat_id, '-100111');
  const second = { ...page.cursor, folder: 1 };
  await fetchDialogPage({ invoke: async r => { assert.equal(r.offsetPeer.channelId.toString(), '111'); assert.equal(r.folderId, 1); assert.equal(r.excludePinned, true); assert.ok(r.getBytes().length); return new Api.messages.Dialogs({ dialogs: [], chats: [], users: [], messages: [] }); } }, second);
});
test('repeated offsets and missing entities fail instead of reporting a complete scan', async () => {
  const result = new Api.messages.DialogsSlice({ count: 10, dialogs: [dialog], chats: [chat], users: [], messages: [message] });
  const first = await fetchDialogPage({ invoke: async () => result }, cursor);
  await assert.rejects(fetchDialogPage({ invoke: async () => result }, first.cursor), /PAGINATION_STALLED/);
  await assert.rejects(fetchDialogPage({ invoke: async () => ({ ...result, chats: [] }) }, cursor), /DIALOG_ENTITY_MISSING/);
});
test('discovery gate prevents any database/session operations when groups are disabled', async () => {
  const engine = dialogDiscoveryEngine({ collection: () => ({}) }, { workerId: 'test', allowed: async () => false, open: async () => { throw new Error('must not run'); } });
  await engine.tick(); assert.equal(engine.isBusy(), false);
});
test('worker initialization installs compound uniqueness before any scans', async () => {
  const calls = [];
  await initializeDiscovery({ collection: name => ({ createIndexes: async indexes => calls.push({ name, indexes }) }) });
  assert.deepEqual(calls[0].indexes[0], { key: { account_id: 1, telegram_chat_id: 1 }, unique: true });
  assert.equal(calls[1].name, 'telegram_dialog_syncs');
});
test('255 real SDK dialog fixtures require all six pages including short slices and archive end', async () => {
  const counts = { 0: 0, 1: 0 };
  const s = setup(1, async (_c, offset) => fetchDialogPage({ invoke: async request => {
    assert.equal(request.className, 'messages.GetDialogs'); // No join/send/access-bypass methods.
    const folder = request.folderId; const page = counts[folder]++;
    const size = folder === 0 ? [100, 100, 5, 0][page] : [50, 0][page];
    const dialogs = [], chats = [], messages = [];
    for (let i = 0; i < size; i++) {
      const id = BigInt(1000 + folder * 1000 + page * 100 + i);
      const p = new Api.PeerChannel({ channelId: id });
      chats.push(new Api.Channel({ id, accessHash: 22n, title: `Test ${id}`, megagroup: true }));
      dialogs.push(new Api.Dialog({ peer: p, topMessage: Number(id) }));
      messages.push(new Api.Message({ id: Number(id), peerId: p, date: 1000 }));
    }
    return new Api.messages.DialogsSlice({ count: folder === 0 ? 205 : 50, dialogs, chats, users: [], messages });
  } }, offset));
  await s.run(5); assert.equal(s.db.store.telegram_dialog_syncs[0].pagination_complete, false);
  await s.run(1); const j = s.db.store.telegram_dialog_syncs[0];
  assert.equal(j.status, 'completed'); assert.equal(j.discovered, 255); assert.equal(j.synced, 255); assert.equal(j.pages, 6);
  assert.equal(s.db.store.telegram_account_dialogs.length, 255);
  assert.deepEqual(counts, { 0: 4, 1: 2 });
});
test('a later duplicate with changed access updates counters without inflating discovered totals', async () => {
  const s = setup(1, async (_c, offset) => ({ rows: [{ ...row(), access_status: offset.folder === 0 ? 'inaccessible' : 'accessible' }], ended: true, cursor: offset }));
  await s.run(2); const j = s.db.store.telegram_dialog_syncs[0];
  assert.equal(j.status, 'completed'); assert.equal(j.discovered, 1); assert.equal(j.failed, 0); assert.equal(j.synced, 1);
});
test('send permission comes from Telegram rights; unknown rights are unverified, channels and bans are denied', async () => {
  const { sendPermission, maskPhone } = await import('./dialog-discovery-core.mjs');
  const rights = (r = {}) => ({ sendMessages: false, sendPlain: false, untilDate: 0, ...r });
  const sg = (e = {}) => ({ className: 'Channel', megagroup: true, defaultBannedRights: rights(), ...e });
  assert.equal(sendPermission(sg()).send_permission, 'allowed');
  assert.equal(sendPermission({ className: 'Channel', broadcast: true }).send_permission, 'denied');
  assert.equal(sendPermission(sg({ left: true })).membership, 'left');
  assert.equal(sendPermission(sg({ left: true })).send_permission, 'denied');
  assert.equal(sendPermission({ className: 'ChannelForbidden' }).membership, 'banned');
  assert.equal(sendPermission(sg({ bannedRights: rights({ sendMessages: true }) })).send_permission, 'denied');
  assert.equal(sendPermission(sg({ bannedRights: rights({ sendMessages: true, untilDate: 1 }) })).send_permission, 'allowed', 'expired restriction');
  assert.equal(sendPermission(sg({ defaultBannedRights: rights({ sendMessages: true }) })).send_permission, 'denied');
  assert.equal(sendPermission(sg({ defaultBannedRights: rights({ sendMessages: true }), adminRights: {} })).send_permission, 'allowed', 'admins post despite default bans');
  assert.equal(sendPermission(sg({ defaultBannedRights: undefined })).send_permission, 'unverified');
  assert.equal(sendPermission(sg({ min: true })).send_permission, 'unverified');
  assert.equal(sendPermission({ className: 'Chat', defaultBannedRights: rights() }).send_permission, 'allowed');
  assert.equal(sendPermission({ className: 'Chat', defaultBannedRights: rights(), migratedTo: {} }).send_permission, 'denied');
  assert.equal(discoveryChat(sg(), '-100').send_permission, 'allowed');
  assert.equal(maskPhone('+919876543210'), '+91••••••••10');
  assert.equal(maskPhone(''), '');
});
