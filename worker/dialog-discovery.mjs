// Node-only discovery. Visible dialogs are a catalogue, never forwarding authorization.
import { Api, utils } from 'teleproto';
import { ObjectId } from 'mongodb';
import { openAccount, leaseAccount, releaseAccount, failAccount, authFailure } from './account-runtime.mjs';
import { DISCOVERY_INTERVAL_MS, DISCOVERY_PAGE_SIZE, discoveryEligible, discoveryError, discoveryChat, DISCOVERY_SCHEMA, maskPhone } from './dialog-discovery-core.mjs';
import { authorizedWorkerUser } from './authorization.mjs';

const emptyCursor = () => ({ folder: 0, id: 0, date: 0, peer: null, excludePinned: false });
export async function initializeDiscovery(db) {
  await db.collection('telegram_account_dialogs').createIndexes([
    { key: { account_id: 1, telegram_chat_id: 1 }, unique: true },
    { key: { user_id: 1, account_id: 1, title: 1 } }, { key: { account_id: 1, seen_run: 1 } },
  ]);
  await db.collection('telegram_dialog_syncs').createIndexes([
    { key: { status: 1, next_attempt_at: 1, lease_until: 1 } }, { key: { user_id: 1, next_sync_at: 1 } },
  ]);
}
function inputPeer(p) {
  if (!p) return new Api.InputPeerEmpty();
  if (p.kind === 'channel') return new Api.InputPeerChannel({ channelId: BigInt(p.id), accessHash: BigInt(p.hash) });
  if (p.kind === 'chat') return new Api.InputPeerChat({ chatId: BigInt(p.id) });
  return new Api.InputPeerUser({ userId: BigInt(p.id), accessHash: BigInt(p.hash) });
}
function storedPeer(p) {
  if (p.className === 'InputPeerChannel') return { kind: 'channel', id: String(p.channelId), hash: String(p.accessHash) };
  if (p.className === 'InputPeerChat') return { kind: 'chat', id: String(p.chatId) };
  if (p.className === 'InputPeerUser') return { kind: 'user', id: String(p.userId), hash: String(p.accessHash) };
  throw new Error('PAGINATION_PEER_UNAVAILABLE');
}
export async function fetchDialogPage(client, cursor) {
  const result = await client.invoke(new Api.messages.GetDialogs({ offsetDate: cursor.date, offsetId: cursor.id,
    offsetPeer: inputPeer(cursor.peer), excludePinned: cursor.excludePinned, folderId: cursor.folder, limit: DISCOVERY_PAGE_SIZE, hash: 0n }));
  if (!Array.isArray(result.dialogs) || !Array.isArray(result.chats) || !Array.isArray(result.users) || !Array.isArray(result.messages)) throw new Error('INVALID_DIALOG_PAGE');
  const entities = new Map([...result.users, ...result.chats].map(e => [utils.getPeerId(e), e]));
  const rows = []; let last;
  for (const d of result.dialogs) {
    if (d.className === 'DialogFolder') continue; // Archive is scanned separately, not skipped.
    if (d.className !== 'Dialog') throw new Error('UNSUPPORTED_DIALOG_TYPE');
    last = d;
    const id = utils.getPeerId(d.peer);
    if (d.peer.className === 'PeerUser') continue;
    const entity = entities.get(id);
    const row = discoveryChat(entity, id);
    if (!row) throw new Error('DIALOG_ENTITY_MISSING');
    if (row.access_status === 'accessible') row.input_peer = storedPeer(utils.getInputPeer(entity));
    rows.push(row);
  }
  // Empty page/non-slice response is Telegram's end evidence. A short slice alone is NOT enough.
  if (result.dialogs.length === 0 || result.className === 'messages.Dialogs') return { rows, ended: true, cursor };
  if (!last) {
    if (cursor.excludePinned) throw new Error('PAGINATION_STALLED');
    return { rows, ended: false, cursor: { ...cursor, excludePinned: true } };
  }
  const id = utils.getPeerId(last.peer);
  const entity = entities.get(id);
  const peer = storedPeer(entity ? utils.getInputPeer(entity) : await client.getInputEntity(last.peer));
  const message = result.messages.find(m => m.id === last.topMessage && m.peerId && utils.getPeerId(m.peerId) === id);
  const next = { folder: cursor.folder, id: last.topMessage, date: message?.date ?? 0, peer, excludePinned: true };
  if (cursor.excludePinned && next.id === cursor.id && JSON.stringify(next.peer) === JSON.stringify(cursor.peer)) throw new Error('PAGINATION_STALLED');
  return { rows, ended: false, cursor: next };
}

export function dialogDiscoveryEngine(db, { workerId, stopping = () => false, allowed = async () => true, open = openAccount, fetchPage = fetchDialogPage, clock = Date.now } = {}) {
  let busy = false;
  const jobs = db.collection('telegram_dialog_syncs');
  const accounts = db.collection('telegram_accounts');
  const catalogue = db.collection('telegram_account_dialogs');
  async function tick() {
    if (busy || stopping() || !await allowed()) return;
    if (busy || stopping()) return;
    busy = true;
    let client, account, job, lease;
    try {
      const now = new Date(clock());
      // Authorization commits this request marker together with the encrypted verified session.
      const requested = await accounts.findOne({ connection_status: 'connected', account_status: 'active', enabled: true, owner_enabled: { $ne: false }, removed_at: { $exists: false }, discovery_requested_at: { $exists: true } });
      if (requested) {
        const id = String(requested._id);
        await jobs.updateOne({ _id: id }, { $setOnInsert: { account_id: id, user_id: requested.user_id, status: 'queued', cursor: emptyCursor(), discovered: 0, synced: 0, failed: 0, pages: 0, attempts: 0, next_attempt_at: now, next_sync_at: now, run_id: new ObjectId().toHexString(), created_at: now } }, { upsert: true });
        const existing = await jobs.findOne({ _id: id });
        if (existing && (!existing.lease_until || existing.lease_until <= now)) {
          const reset = await jobs.updateOne({ _id: id, $or: [{ lease_until: { $exists: false } }, { lease_until: { $lte: now } }] }, { $set: { status: 'queued', cursor: emptyCursor(), discovered: 0, synced: 0, failed: 0, pages: 0, attempts: 0, pagination_complete: false, next_attempt_at: now, next_sync_at: now, run_id: new ObjectId().toHexString(), error: '', started_at: now }, $unset: { lease_owner: '', lease_until: '' } });
          if (reset.matchedCount) await accounts.updateOne({ _id: requested._id, discovery_requested_at: requested.discovery_requested_at }, { $unset: { discovery_requested_at: '' } });
        }
      }
      // Completed scans are automatically refreshed every six hours, including pre-existing accounts.
      const legacy = await accounts.findOne({ connection_status: 'connected', account_status: 'active', enabled: true, owner_enabled: { $ne: false }, removed_at: { $exists: false }, discovery_requested_at: { $exists: false }, $or: [{ discovery_registered: { $ne: true } }, { discovery_schema: { $ne: DISCOVERY_SCHEMA } }] });
      if (legacy) { await accounts.updateOne({ _id: legacy._id }, { $set: { discovery_registered: true, discovery_schema: DISCOVERY_SCHEMA, discovery_requested_at: now } }); }
      const due = await jobs.findOne({ status: { $in: ['completed', 'partial', 'failed', 'blocked'] }, next_sync_at: { $lte: now }, $or: [{ lease_until: { $exists: false } }, { lease_until: { $lte: now } }] });
      if (due) await jobs.updateOne({ _id: due._id, status: due.status, next_sync_at: due.next_sync_at }, { $set: { status: 'queued', cursor: emptyCursor(), discovered: 0, synced: 0, failed: 0, pages: 0, attempts: 0, pagination_complete: false, next_attempt_at: now, run_id: new ObjectId().toHexString(), started_at: now, error: '' } });
      lease = `${workerId}:discovery:${new ObjectId()}`;
      job = await jobs.findOneAndUpdate({ status: { $in: ['queued', 'running', 'retry'] }, next_attempt_at: { $lte: now }, $or: [{ lease_until: { $exists: false } }, { lease_until: { $lte: now } }] }, { $set: { status: 'running', lease_owner: lease, lease_until: new Date(clock() + 180000), updated_at: now } }, { returnDocument: 'after', sort: { next_attempt_at: 1 } });
      if (!job) return;
      account = await leaseAccount(db, job.account_id, lease, 180000, clock());
      if (!account) { await jobs.updateOne({ _id: job._id, lease_owner: lease }, { $set: { status: 'queued', next_attempt_at: new Date(clock() + 5000) }, $unset: { lease_owner: '', lease_until: '' } }); return; }
      await authorizedWorkerUser(db, [account.user_id, account.assigned_user_id]);
      if (!discoveryEligible(account)) throw new Error('ACCOUNT_DISCOVERY_UNAVAILABLE');
      if (stopping() || !await allowed()) return;
      client = await open(account);
      if (!account.phone_masked && typeof client.getMe === 'function') {
        const me = await client.getMe().catch(() => null);
        const masked = me && Number(me.id) === account.telegram_user_id ? maskPhone(me.phone) : '';
        if (masked) await accounts.updateOne({ _id: account._id }, { $set: { phone_masked: masked } });
      }
      const page = await fetchPage(client, job.cursor);
      if (stopping() || !await allowed()) return;
      // Atomic page checkpoint: restart/retry never counts a partially saved page twice.
      const session = db.client.startSession();
      try { await session.withTransaction(async () => {
        const current = await accounts.updateOne({ _id: account._id, lease_owner: lease, lease_until: { $gt: new Date(clock()) }, encrypted_session_reference: account.encrypted_session_reference, connection_status: 'connected', enabled: true, owner_enabled: { $ne: false }, removed_at: { $exists: false }, account_status: 'active' }, { $inc: { discovery_revision: 1 } }, { session });
        const authorizedUser = await authorizedWorkerUser(db, [account.user_id, account.assigned_user_id]);
        const activeUser = await db.collection('users').updateOne({ _id: authorizedUser._id, account_status: 'active' }, { $inc: { discovery_revision: 1 } }, { session });
        if (!current.matchedCount || !activeUser.matchedCount || stopping()) throw new Error('ACCOUNT_DISCOVERY_UNAVAILABLE');
        let discovered = 0, synced = 0, failed = 0;
        const at = new Date(clock());
        for (const row of page.rows) {
          const filter = { account_id: job.account_id, telegram_chat_id: row.telegram_chat_id };
          const old = await catalogue.findOne(filter, { session });
          if (old?.seen_run !== job.run_id) { discovered++; if (row.access_status === 'accessible') synced++; else failed++; }
          else if (old.access_status !== row.access_status) { if (row.access_status === 'accessible') { synced++; failed--; } else { synced--; failed++; } }
          await catalogue.updateOne(filter, { $set: { ...row, user_id: account.user_id, seen_run: job.run_id, last_synced_at: at }, $setOnInsert: { created_at: at } }, { upsert: true, session });
        }
        const finished = page.ended && job.cursor.folder === 1;
        const cursor = page.ended && !finished ? { ...emptyCursor(), folder: 1 } : page.cursor;
        if (finished) await catalogue.updateMany({ account_id: job.account_id, seen_run: { $ne: job.run_id } }, { $set: { access_status: 'no_longer_visible' } }, { session });
        const result = await jobs.updateOne({ _id: job._id, lease_owner: lease, lease_until: { $gt: at }, run_id: job.run_id }, { $set: { cursor, status: finished ? job.failed + failed > 0 ? 'partial' : 'completed' : 'queued', error: '', attempts: 0, updated_at: at, next_attempt_at: new Date(clock() + 1000), ...(finished ? { last_synced_at: at, next_sync_at: new Date(clock() + DISCOVERY_INTERVAL_MS), pagination_complete: true } : { pagination_complete: false }) }, $inc: { discovered, synced, failed, pages: 1 }, $unset: { lease_owner: '', lease_until: '' } }, { session });
        if (!result.matchedCount) throw new Error('DISCOVERY_LEASE_LOST');
      }); } finally { await session.endSession(); }
    } catch (error) {
      if (job) {
        const failure = discoveryError(error, job.attempts);
        if (account && authFailure(error)) await failAccount(db, account, error);
        if (account && failure.flood) await accounts.updateOne({ _id: account._id, lease_owner: lease }, { $set: { next_available_at: new Date(clock() + failure.delay) } });
        await jobs.updateOne({ _id: job._id, lease_owner: lease }, { $set: { status: failure.retry ? 'retry' : 'failed', error: failure.message, pagination_complete: false, next_attempt_at: new Date(clock() + failure.delay), next_sync_at: new Date(clock() + DISCOVERY_INTERVAL_MS), updated_at: new Date(clock()) }, $inc: { attempts: failure.flood ? 0 : 1 }, $unset: { lease_owner: '', lease_until: '' } });
      } else throw error;
    } finally { await client?.disconnect().catch(() => {}); if (account && lease) await releaseAccount(db, String(account._id), lease); busy = false; }
  }
  return { tick, isBusy: () => busy };
}