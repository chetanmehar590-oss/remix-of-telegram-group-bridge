import type { Db, Document } from 'mongodb';
import { discoveryInput, discoveryQuery, destinationInput } from './dialog-discovery';
import { HttpError } from './http.server';
import { requireAuthorizedUser } from './authorization.server';
import { accountScope } from './accounts';
import { oid } from './crud.server';
type Actor = { tgId: number; isOwner: boolean };
// Every account the user connected belongs to that user record; Owner-wide scope only on the admin route.
const scope = (a: Actor, admin = false) => admin && a.isOwner ? {} : accountScope({ ...a, isOwner: false });
// Destinations: groups/supergroups the scanning account is a member of and not denied sending; "unverified" stays visible but unselectable.
// Channels stay in the catalogue only as possible forwarding sources.
export const destinationFilter = { access_status: 'accessible', type: { $in: ['group', 'supergroup'] }, send_permission: { $ne: 'denied' } };
const date = (v: unknown) => v instanceof Date ? v.toISOString() : null;
function status(a: Document, s?: Document, counts: { sendable: number; unverified: number } = { sendable: 0, unverified: 0 }) {
  return { account_id: String(a['_id']), label: String(a['label'] ?? a['telegram_username'] ?? 'Account'), connection_status: String(a['connection_status']), account_status: String(a['account_status'] ?? 'inactive'), enabled: a['enabled'] === true && a['owner_enabled'] !== false, forwarding_enabled: a['forwarding_enabled'] === true && a['owner_forwarding_enabled'] !== false, phone_masked: String(a['phone_masked'] ?? ''), ...counts, destination_ids: Array.isArray(a['forwarding_destination_ids']) ? a['forwarding_destination_ids'].map(String) : [], status: String(s?.['status'] ?? (a['discovery_requested_at'] ? 'queued' : 'not_synced')),
    discovered: Number(s?.['discovered'] ?? 0), synced: Number(s?.['synced'] ?? 0), failed: Number(s?.['failed'] ?? 0), pages: Number(s?.['pages'] ?? 0), pagination_complete: s?.['pagination_complete'] === true,
    last_synced_at: date(s?.['last_synced_at']), next_sync_at: date(s?.['next_sync_at']), next_attempt_at: date(s?.['next_attempt_at']), error: String(s?.['error'] ?? '') };
}
export async function listDiscovery(db: Db, actor: Actor, input: unknown, admin = false) {
  await requireAuthorizedUser(db, actor);
  const q = discoveryQuery.parse(input);
  const accounts = await db.collection('telegram_accounts').find({ ...scope(actor, admin), removed_at: { $exists: false } }, { projection: { _id: 1, label: 1, telegram_username: 1, connection_status: 1, account_status: 1, enabled: 1, owner_enabled: 1, forwarding_enabled: 1, owner_forwarding_enabled: 1, phone_masked: 1, discovery_requested_at: 1, forwarding_destination_ids: 1 } }).sort({ created_at: -1 }).toArray();
  if (q.account_id && !accounts.some(a => String(a['_id']) === q.account_id)) throw new HttpError(404, 'Account not found');
  const ids = accounts.map(a => String(a['_id']));
  // The account IDs above are the security boundary; dialog user_id remains the original session owner.
  const filter = { account_id: q.account_id ?? { $in: ids }, ...(!(admin && actor.isOwner) ? { access_status: 'accessible' } : {}) };
  const [syncs, items, total, counts] = await Promise.all([
    db.collection<Document & { _id: string }>('telegram_dialog_syncs').find({ _id: { $in: ids } }).toArray(),
    db.collection('telegram_account_dialogs').find(filter, { projection: { account_id: 1, telegram_chat_id: 1, title: 1, member_count: 1, username: 1, type: 1, access_status: 1, send_permission: 1, send_reason: 1, membership: 1, last_synced_at: 1 } }).sort({ title: 1, _id: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).toArray(),
    db.collection('telegram_account_dialogs').countDocuments(filter),
    ids.length ? db.collection('telegram_account_dialogs').aggregate([{ $match: { account_id: { $in: ids }, ...destinationFilter } }, { $group: { _id: { a: '$account_id', p: '$send_permission' }, n: { $sum: 1 } } }]).toArray() : Promise.resolve([] as Document[]),
  ]);
  const countFor = (id: string) => ({ sendable: counts.filter(c => c['_id']?.a === id && c['_id']?.p === 'allowed').reduce((n, c) => n + Number(c['n']), 0), unverified: counts.filter(c => c['_id']?.a === id && c['_id']?.p !== 'allowed').reduce((n, c) => n + Number(c['n']), 0) });
  return { accounts: accounts.map(a => status(a, syncs.find(s => s['_id'] === String(a['_id'])), countFor(String(a['_id'])))), items: items.map(d => ({ id: String(d['_id']), account_id: String(d['account_id']), telegram_chat_id: String(d['telegram_chat_id']), title: String(d['title']), member_count: typeof d['member_count'] === 'number' ? d['member_count'] : null, username: d['username'] == null ? null : String(d['username']), type: String(d['type']), access_status: String(d['access_status']), send_permission: d['send_permission'] === 'allowed' || d['send_permission'] === 'denied' ? d['send_permission'] as 'allowed' | 'denied' : 'unverified' as const, send_reason: String(d['send_reason'] ?? 'Rescan needed to verify send permission'), membership: String(d['membership'] ?? 'unknown'), last_synced_at: date(d['last_synced_at']) })), total, page: q.page, pages: Math.ceil(total / q.limit) };
}
export async function requestDiscovery(db: Db, actor: Actor, input: unknown, admin = false) {
  await requireAuthorizedUser(db, actor);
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
  await requireAuthorizedUser(db, actor);
  const q = destinationInput.parse(input);
  const account = await db.collection('telegram_accounts').findOne({ _id: oid(q.account_id), ...scope(actor), removed_at: { $exists: false } });
  if (!account) throw new HttpError(404, 'Connect your own Telegram account before selecting destinations');
  if (account['connection_status'] !== 'connected' || account['enabled'] !== true || account['owner_enabled'] === false) throw new HttpError(409, 'Connect and enable your Telegram account first');
  const rows = await db.collection('telegram_account_dialogs').find({ _id: { $in: q.destination_ids.map(oid) }, account_id: q.account_id, ...destinationFilter, send_permission: 'allowed' }).toArray();
  if (rows.length !== q.destination_ids.length) throw new HttpError(403, 'Select only groups where this Telegram account has verified permission to send');
  const result = await db.collection('telegram_accounts').updateOne({ _id: account['_id'], ...scope(actor), connection_status: 'connected', enabled: true, owner_enabled: { $ne: false }, removed_at: { $exists: false } }, { $set: { forwarding_destination_ids: q.destination_ids, updated_at: new Date() } });
  if (!result.matchedCount) throw new HttpError(409, 'Account changed; refresh and retry');
  return { account_id: q.account_id, destination_ids: q.destination_ids };
}
