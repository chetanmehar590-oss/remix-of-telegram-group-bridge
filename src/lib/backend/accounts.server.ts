import { ObjectId, type Db, type Document, type Filter } from 'mongodb';
import { z } from 'zod';
import { accountCreate, accountUpdate, accountAction, accountJobInput, accountBulk, accountQuery, accountScope, publicAccount, accountBlockReason } from './accounts';
import { HttpError, requireActiveUser } from './http.server';
import { requireAuthorizedUser } from './authorization.server';
import { logActivity } from './mongo.server';
import { loadSettings } from './app-config.server';
import { oid } from './crud.server';
import { encryptSession } from '../../../worker/session-crypto.mjs';
type Actor = { tgId: number; isOwner: boolean };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const scope = (a: Actor, manage = false): Filter<Document> => accountScope(a, manage);
async function owned(db: Db, actor: Actor, id: string, manage = false) {
  await requireAuthorizedUser(db, actor);
  const doc = await db.collection('telegram_accounts').findOne({ _id: oid(id), ...scope(actor, manage), removed_at: { $exists: false } });
  if (!doc) throw new HttpError(404, 'Account not found');
  return doc;
}
async function audit(db: Db, actor: Actor, id: string, action: string) {
  await logActivity(db, { telegramId: actor.tgId, action: `account:${action}`, meta: { accountId: id } });
}
export async function listAccounts(db: Db, actor: Actor, input: unknown) {
  await requireAuthorizedUser(db, actor);
  const q = accountQuery.parse(input);
  const filter: Filter<Document> = { ...scope(actor), user_id: { $exists: true }, removed_at: { $exists: false } };
  if (q.user_id) { if (!actor.isOwner) throw new HttpError(403, 'Owner only'); filter['user_id'] = q.user_id; }
  if (q.q) filter['$and'] = [{ $or: [{ label: new RegExp(escape(q.q), 'i') }, { telegram_username: new RegExp(escape(q.q.replace(/^@/, '')), 'i') }, { telegram_user_id: Number(q.q) || -1 }, { user_id: Number(q.q) || -1 }] }];
  const col = db.collection('telegram_accounts');
  const [rows, total, counts] = await Promise.all([col.find(filter).sort({ created_at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).toArray(), col.countDocuments(filter), col.aggregate([{ $match: filter }, { $group: { _id: '$connection_status', count: { $sum: 1 } } }]).toArray()]);
  return { items: rows.map(publicAccount), total, counts, page: q.page, pages: Math.ceil(total / q.limit) };
}
export async function getAccount(db: Db, actor: Actor, id: string) {
  const doc = await owned(db, actor, id);
  await audit(db, actor, id, 'view');
  const [events, errors] = await Promise.all([db.collection('activity_logs').find({ 'meta.accountId': id }).sort({ createdAt: -1 }).limit(100).toArray(), db.collection('system_logs').find({ 'meta.accountId': id }).sort({ createdAt: -1 }).limit(100).toArray()]);
  // Log payloads are not exposed: future provider error bodies can contain credentials.
  return { account: publicAccount(doc), events: events.map(e => ({ id: String(e._id), action: String(e['action']), time: e['createdAt'] })), errors: errors.map(e => ({ id: String(e._id), message: String(e['message']), time: e['createdAt'] })) };
}
export async function createAccount(db: Db, actor: Actor, input: unknown) {
  const data = accountCreate.parse(input);
  const settings = await loadSettings(db);
  if (!actor.isOwner && (!settings.accountCreation || !settings.features.accounts)) throw new HttpError(403, 'Adding Telegram accounts is disabled by the Owner');
  const session = db.client.startSession();
  let result: ReturnType<typeof publicAccount> | undefined;
  try { await session.withTransaction(async () => {
    const user = await requireAuthorizedUser(db, actor);
    await db.collection('users').updateOne({ _id: user._id }, { $inc: { account_catalogue_version: 1 } }, { session });
    const expired = user['subscription_expires_at'] && new Date(user['subscription_expires_at']).getTime() <= Date.now();
    const plan = await db.collection('plans').findOne({ code: expired ? 'free' : user['subscription_id'], active: true }, { session });
    const cap = Math.min(Number(plan?.['limits']?.accounts ?? 0), settings.maxAccounts);
    const count = await db.collection('telegram_accounts').countDocuments({ user_id: actor.tgId, removed_at: { $exists: false } }, { session });
    if (!actor.isOwner && count >= cap) throw new HttpError(409, 'Your account limit has been reached');
    const now = new Date();
    const doc = { _id: new ObjectId(), ...data, user_id: actor.tgId, account_status: 'inactive', connection_status: 'disconnected', enabled: true, forwarding_enabled: false, authorized_user_ids: [], assigned_user_id: null, daily_limit: 0, min_interval_ms: 3000, created_at: now, updated_at: now, last_active_at: null, last_checked_at: null, forwarded: 0, failed: 0 };
    await db.collection('telegram_accounts').insertOne(doc, { session });
    await db.collection('activity_logs').insertOne({ telegramId: actor.tgId, action: 'account:add', meta: { accountId: String(doc._id) }, createdAt: now }, { session });
    result = publicAccount(doc);
  }); } finally { await session.endSession(); }
  if (!result) throw new HttpError(500, 'Account was not created');
  return result;
}
export async function updateAccount(db: Db, actor: Actor, id: string, input: unknown) {
  const patch = accountUpdate.parse(input);
  const doc = await owned(db, actor, id, true);
  if (!actor.isOwner && ((patch.enabled === true && doc['owner_enabled'] === false) || (patch.forwarding_enabled === true && doc['owner_forwarding_enabled'] === false))) throw new HttpError(403, 'The Owner disabled this account or its forwarding access');
  if (!actor.isOwner && (patch.daily_limit !== undefined || patch.min_interval_ms !== undefined || patch.assigned_user_id !== undefined)) throw new HttpError(403, 'Owner controls limits and assignment');
  if ((patch.authorize_user_id || patch.withdraw_authorization) && doc['user_id'] !== actor.tgId) throw new HttpError(403, 'Only the verified account owner can grant access');
  const grants: number[] = Array.isArray(doc['authorized_user_ids']) ? doc['authorized_user_ids'] : [];
  if (patch.authorize_user_id) { await requireAuthorizedUser(db, { tgId: patch.authorize_user_id }); if (doc['connection_status'] !== 'connected') throw new HttpError(409, 'Connect your account before authorizing another user'); }
  if (patch.assigned_user_id && patch.assigned_user_id !== doc['user_id'] && !grants.includes(patch.assigned_user_id)) throw new HttpError(403, 'The verified account owner must authorize this user first');
  if (patch.assigned_user_id) await requireAuthorizedUser(db, { tgId: patch.assigned_user_id });
  const { authorize_user_id, withdraw_authorization, ...values } = patch;
  const nextGrants = authorize_user_id ? [...new Set([...grants, authorize_user_id])] : withdraw_authorization ? grants.filter(v => v !== withdraw_authorization) : grants;
  const session = db.client.startSession();
  let result: ReturnType<typeof publicAccount> | undefined;
  try { await session.withTransaction(async () => {
    // Account settings are field-level atomic writes. Telegram session checks and forwarding activity
    // also touch this record, so an updated_at precondition can reject an otherwise valid Owner save.
    const next = await db.collection('telegram_accounts').findOneAndUpdate({ _id: doc._id }, { $set: { ...values, ...(actor.isOwner && patch.enabled !== undefined ? { owner_enabled: patch.enabled } : {}), ...(actor.isOwner && patch.forwarding_enabled !== undefined ? { owner_forwarding_enabled: patch.forwarding_enabled } : {}), authorized_user_ids: nextGrants, ...(withdraw_authorization !== undefined && withdraw_authorization === doc['assigned_user_id'] ? { assigned_user_id: null } : {}), updated_at: new Date() } }, { returnDocument: 'after', session });
    if (!next) throw new HttpError(409, 'Account changed; refresh and retry');
    await db.collection('activity_logs').insertOne({ telegramId: actor.tgId, action: 'account:update', meta: { accountId: id }, createdAt: new Date() }, { session });
    result = publicAccount(next);
  }); } finally { await session.endSession(); }
  if (!result) throw new HttpError(500, 'Account was not updated');
  // Read after the transaction commits: the API and UI must reflect the stored value for this exact ID,
  // not a stale form or a pre-commit response.
  const stored = await db.collection('telegram_accounts').findOne({ _id: doc._id, ...scope(actor, true), removed_at: { $exists: false } });
  if (!stored) throw new HttpError(500, 'Account update could not be read back from MongoDB');
  if (patch.daily_limit !== undefined && Number(stored['daily_limit'] ?? 0) !== patch.daily_limit) throw new HttpError(500, `MongoDB read-back failed: daily limit is ${Number(stored['daily_limit'] ?? 0)}, expected ${patch.daily_limit}`);
  return publicAccount(stored);
}
function configured() {
  for (const key of ['TELEGRAM_API_ID', 'TELEGRAM_API_HASH', 'ACCOUNT_SESSION_KEY']) if (!process.env[key]) throw new HttpError(503, `Telegram account authorization is not configured (${key} missing)`);
}
export async function actOnAccount(db: Db, actor: Actor, id: string, input: unknown) {
  const { action, method, phone } = accountAction.parse(input);
  const doc = await owned(db, actor, id, action !== 'refresh');
  if (action === 'connect' && doc['user_id'] !== actor.tgId) throw new HttpError(403, 'Only the account owner may reconnect');
  configured();
  const now = new Date();
  const jobOid = new ObjectId();
  const phoneLogin = action === 'connect' && method === 'phone' && phone;
  const encryptedPhone = phoneLogin ? await encryptSession(phone.startsWith('+') ? phone : `+${phone}`, process.env['ACCOUNT_SESSION_KEY']!, `phone:${String(jobOid)}`) : undefined;
  // Lets the worker prove it holds the same ACCOUNT_SESSION_KEY before it touches Telegram.
  const keyCheck = action === 'connect' ? await encryptSession('ok', process.env['ACCOUNT_SESSION_KEY']!, `check:${String(jobOid)}`) : undefined;
  const session = db.client.startSession();
  let jobId = '';
  try { await session.withTransaction(async () => {
    // Serialize actions on this account and reject concurrent QR/refresh/revocation jobs.
    await db.collection('telegram_accounts').updateOne({ _id: doc._id }, { $inc: { job_version: 1 } }, { session });
    const pending = await db.collection('telegram_account_jobs').findOne({ account_id: id, status: { $in: ['queued', 'running', 'qr', 'code_required', 'password_required'] }, expires_at: { $gt: now } }, { session });
    if (pending) throw new HttpError(409, 'An account operation is already in progress');
    const job = { _id: jobOid, account_id: id, user_id: Number(doc['user_id']), actor_id: actor.tgId, action, method: phoneLogin ? 'phone' : 'qr', ...(encryptedPhone ? { encrypted_phone: encryptedPhone } : {}), ...(keyCheck ? { key_check: keyCheck } : {}), status: 'queued', created_at: now, expires_at: new Date(Date.now() + 5 * 60_000) };
    await db.collection('telegram_account_jobs').insertOne(job, { session });
    jobId = String(job._id);
    if (action === 'revoke' || action === 'remove') {
      await db.collection('telegram_accounts').updateOne({ _id: doc._id }, { $set: { enabled: false, forwarding_enabled: false, connection_status: 'revoking', updated_at: now }, $unset: { lease_owner: '', lease_until: '' } }, { session });
      await db.collection('forwarding_tasks').updateMany({ accountIds: id, status: { $in: ['queued', 'running'] } }, { $set: { status: 'paused', lastError: 'Account session revocation requested', updatedAt: now } }, { session });
    }
    await db.collection('activity_logs').insertOne({ telegramId: actor.tgId, action: `account:${action}:requested`, meta: { accountId: id }, createdAt: now }, { session });
  }); } finally { await session.endSession(); }
  return { job_id: jobId, status: 'queued' };
}
export async function accountJob(db: Db, actor: Actor, jobId: string, input?: unknown) {
  await requireAuthorizedUser(db, actor);
  const job = await db.collection('telegram_account_jobs').findOne({ _id: oid(jobId), actor_id: actor.tgId, expires_at: { $gt: new Date() } });
  if (!job) throw new HttpError(404, 'Authorization request expired or not found');
  if (input !== undefined) {
    const body = accountJobInput.parse(input);
    const isCode = 'code' in body;
    const wanted = isCode ? 'code_required' : 'password_required';
    if (job['status'] !== wanted || job['user_id'] !== actor.tgId) throw new HttpError(409, isCode ? 'No Telegram login code is waiting' : 'No two-step verification challenge is waiting');
    const key = process.env['ACCOUNT_SESSION_KEY'];
    if (!key) throw new HttpError(503, 'Session encryption is not configured');
    const encrypted = await encryptSession(isCode ? body.code : body.password, key, `${isCode ? 'code' : 'challenge'}:${jobId}`);
    await db.collection('telegram_account_jobs').updateOne({ _id: job._id, status: wanted }, { $set: { encrypted_challenge: encrypted } });
  }
  const qrValid = job['qr_expires_at'] instanceof Date && job['qr_expires_at'].getTime() > Date.now();
  return { job_id: jobId, status: job['status'], qr_url: job['status'] === 'qr' && qrValid ? job['qr_url'] : null, qr_expires_at: job['qr_expires_at'] ?? null, error: job['error'] ?? '', expires_at: job['expires_at'] };
}
export async function bulkAccounts(db: Db, actor: Actor, input: unknown) {
  const data = accountBulk.parse(input);
  // Validate every identifier against the actor's scope before changing anything.
  for (const id of data.ids) await owned(db, actor, id, true);
  const results = [];
  for (const id of data.ids) {
    try { results.push(data.action ? await actOnAccount(db, actor, id, { action: data.action }) : await updateAccount(db, actor, id, data.patch)); }
    catch (error) { throw new HttpError(error instanceof HttpError ? error.status : 409, `${results.length} of ${data.ids.length} account operations completed; ${error instanceof Error ? error.message : 'refresh and retry'}`); }
  }
  return { results };
}
export async function assignTaskAccount(db: Db, actor: Actor, taskId: string, input: unknown) {
  await requireAuthorizedUser(db, actor);
  const { account_id } = z.object({ account_id: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(input);
  const task = await db.collection('forwarding_tasks').findOne({ _id: oid(taskId), ownerTelegramId: actor.tgId, status: { $in: ['draft', 'paused', 'queued'] } });
  if (!task) throw new HttpError(404, 'An editable task owned by you was not found');
  if (task['schemaVersion'] === 2 && (task['prepared'] === true || await db.collection('forwarding_queue').countDocuments({ taskId: String(task._id) }))) throw new HttpError(409, 'Account identity is fixed once a task is prepared; create a new task to change sender');
  const account = await owned(db, actor, account_id);
  const blocked = accountBlockReason(account, actor.tgId, { requireFresh: false }); // the worker re-checks the live session before sending
  if (blocked) throw new HttpError(409, blocked);
  if (account['lease_until'] && new Date(account['lease_until']).getTime() > Date.now()) throw new HttpError(409, 'Account is in use by another task');
  const result = await db.collection('forwarding_tasks').updateOne({ _id: task._id, status: task['status'] }, { $set: { accountIds: [account_id], updatedAt: new Date() } });
  if (!result.matchedCount) throw new HttpError(409, 'Task changed; refresh and retry');
  await audit(db, actor, account_id, 'task:assign');
  return { assigned: true };
}
