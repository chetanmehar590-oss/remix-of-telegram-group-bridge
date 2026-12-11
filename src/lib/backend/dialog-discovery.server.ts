import type { Db, Document } from 'mongodb';
import { discoveryInput, discoveryQuery, destinationInput } from './dialog-discovery';
import { HttpError, requireActiveUser } from './http.server';
import { oid } from './crud.server';
type Actor = { tgId: number; isOwner: boolean };
const scope = (a: Actor, admin = false) => admin && a.isOwner ? {} : { user_id: a.tgId, telegram_user_id: a.tgId };
const date = (v: unknown) => v instanceof Date ? v.toISOString() : null;
function status(a: Document, s?: Document) {
  return { account_id: String(a['_id']), label: String(a['label'] ?? a['telegram_username'] ?? 'Account'), connection_status: String(a['connection_status']), destination_ids: Array.isArray(a['forwarding_destination_ids']) ? a['forwarding_destination_ids'].map(String) : [], status: String(s?.['status'] ?? (a['discovery_requested_at'] ? 'queued' : 'not_synced')),
    discovered: Number(s?.['discovered'] ?? 0), synced: Number(s?.['synced'] ?? 0), failed: Number(s?.['failed'] ?? 0), pages: Number(s?.['pages'] ?? 0), pagination_complete: s?.['pagination_complete'] === true,
    last_synced_at: date(s?.['last_synced_at']), next_sync_at: date(s?.['next_sync_at']), next_attempt_at: date(s?.['next_attempt_at']), error: String(s?.['error'] ?? '') };
}
export async function listDiscovery(db: Db, actor: Actor, input: unknown, admin = false) {
  await requireActiveUser(db, actor);
  const q = discoveryQuery.parse(input);
  const accounts = await db.collection('telegram_accounts').find({ ...scope(actor, admin), removed_at: { $exists: false } }, { projection: { _id: 1, label: 1, telegram_username: 1, connection_status: 1, discovery_requested_at: 1, forwarding_destination_ids: 1 } }).sort({ created_at: -1 }).toArray();
  if (q.account_id && !accounts.some(a => String(a['_id']) === q.account_id)) throw new HttpError(404, 'Account not found');
  const ids = accounts.map(a => String(a['_id']));
  const filter = { account_id: q.account_id ?? { $in: ids }, ...(!(admin && actor.isOwner) ? { user_id: actor.tgId } : {}) };
  const [syncs, items, total] = await Promise.all([
    db.collection<Document & { _id: string }>('telegram_dialog_syncs').find({ _id: { $in: ids } }).toArray(),
    db.collection('telegram_account_dialogs').find(filter, { projection: { account_id: 1, telegram_chat_id: 1, title: 1, member_count: 1, username: 1, type: 1, access_status: 1, last_synced_at: 1 } }).sort({ title: 1, _id: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).toArray(),
    db.collection('telegram_account_dialogs').countDocuments(filter),
  ]);
  return { accounts: accounts.map(a => status(a, syncs.find(s => s['_id'] === String(a['_id'])))), items: items.map(d => ({ id: String(d['_id']), account_id: String(d['account_id']), telegram_chat_id: String(d['telegram_chat_id']), title: String(d['title']), member_count: typeof d['member_count'] === 'number' ? d['member_count'] : null, username: d['username'] == null ? null : String(d['username']), type: String(d['type']), access_status: String(d['access_status']), last_synced_at: date(d['last_synced_at']) })), total, page: q.page, pages: Math.ceil(total / q.limit) };
}
export async function requestDiscovery(db: Db, actor: Actor, input: unknown, admin = false) {
  await requireActiveUser(db, actor);
  const q = discoveryInput.parse(input);
  const account = await db.collection('telegram_accounts').findOne({ _id: oid(q.account_id), ...scope(actor, admin), removed_at: { $exists: false } });
  if (!account) throw new HttpError(404, 'Account not found');
  if (account['connection_status'] !== 'connected' || account['account_status'] !== 'active' || account['enabled'] !== true || account['owner_enabled'] === false || !account['encrypted_session_reference']) throw new HttpError(409, 'Connect and enable this Telegram account before syncing');
  const current = await db.collection<Document & { _id: string }>('telegram_dialog_syncs').findOne({ _id: q.account_id });
  if (account['discovery_requested_at'] || current && ['queued', 'running', 'retry'].includes(String(current['status']))) return { status: 'already_queued', account_id: q.account_id };
  const result = await db.collection('telegram_accounts').updateOne({ _id: account['_id'], ...scope(actor, admin), connection_status: 'connected', enabled: true, owner_enabled: { $ne: false }, removed_at: { $exists: false }, discovery_requested_at: { $exists: false } }, { $set: { discovery_requested_at: new Date(), discovery_registered: true } });
  if (!result.matchedCount) throw new HttpError(409, 'Account changed; refresh and retry');
  return { status: 'queued', account_id: q.account_id };
}
export async function saveDestinations(db: Db, actor: Actor, input: unknown) {
  await requireActiveUser(db, actor);
  const q = destinationInput.parse(input);
  const account = await db.collection('telegram_accounts').findOne({ _id: oid(q.account_id), ...scope(actor), removed_at: { $exists: false } });
  if (!account) throw new HttpError(404, 'Connect your own Telegram account before selecting destinations');
  if (account['connection_status'] !== 'connected' || account['enabled'] !== true || account['owner_enabled'] === false) throw new HttpError(409, 'Connect and enable your Telegram account first');
  const rows = await db.collection('telegram_account_dialogs').find({ _id: { $in: q.destination_ids.map(oid) }, account_id: q.account_id, user_id: actor.tgId, access_status: 'accessible' }).toArray();
  if (rows.length !== q.destination_ids.length) throw new HttpError(403, 'Select accessible destinations from this Telegram account only');
  const result = await db.collection('telegram_accounts').updateOne({ _id: account['_id'], ...scope(actor), connection_status: 'connected', enabled: true, owner_enabled: { $ne: false }, removed_at: { $exists: false } }, { $set: { forwarding_destination_ids: q.destination_ids, updated_at: new Date() } });
  if (!result.matchedCount) throw new HttpError(409, 'Account changed; refresh and retry');
  return { account_id: q.account_id, destination_ids: q.destination_ids };
}
