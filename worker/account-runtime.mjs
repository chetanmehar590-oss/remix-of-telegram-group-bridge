import { safeAutoNotify } from './notification-core.mjs';
// Node-only MTProto runtime: never imported by a UI route or the preview SSR graph.
import { TelegramClient, Api } from 'teleproto';
import { StringSession } from 'teleproto/sessions';
import { ObjectId } from 'mongodb';
import { encryptSession, decryptSession } from './session-crypto.mjs';
import { DISCOVERY_SCHEMA, maskPhone } from './dialog-discovery-core.mjs';
import { requireWorkerAuthorization } from './authorization.mjs';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const binding = a => `account:${a.user_id}:${a.telegram_user_id}`;
export const authFailure = e => /AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(e?.errorMessage ?? e?.message ?? '');
// The SDK counts total attempts, not retries: 1 sends once, 0 would send nothing.
export const mtprotoOptions = { connectionRetries: 2, requestRetries: 1, floodSleepThreshold: 0, autoReconnect: false };
// Login clients only wait for a code/password and never send messages, so reconnecting keeps the same auth key
// (and the phone_code_hash bound to it) instead of failing when Telegram drops an idle connection mid-login.
export const loginMtprotoOptions = { ...mtprotoOptions, autoReconnect: true };
const code = e => String(e?.errorMessage ?? e?.message ?? '');
// Known, non-secret causes are shown to the user; anything else stays generic.
const KNOWN = [
  [/^API_ID_(INVALID|PUBLISHED_FLOOD)$/, 'Telegram rejected TELEGRAM_API_ID / TELEGRAM_API_HASH on the Worker; copy both again from my.telegram.org'],
  [/^SESSION_KEY_MISMATCH$/, 'Worker ACCOUNT_SESSION_KEY does not match the Web Service; set the exact same value on both and redeploy'],
  [/ACCOUNT_SESSION_KEY must encode exactly 32 bytes/, 'Worker ACCOUNT_SESSION_KEY is not a valid 32-byte base64 key'],
  [/^MTProto authorization credentials missing$/, 'Worker is missing TELEGRAM_API_ID, TELEGRAM_API_HASH or ACCOUNT_SESSION_KEY'],
  [/^TELEGRAM_CONNECT_FAILED$/, 'Worker could not connect to Telegram servers; try again in a minute'],
  [/^PHONE_NUMBER_FLOOD$|^PHONE_PASSWORD_FLOOD$/, 'Telegram blocked new login attempts for now; wait and try later'],
  [/^PHONE_NUMBER_(INVALID|BANNED|UNOCCUPIED)$/, 'Telegram did not accept this phone number; use full number with country code, e.g. +91...'],
  [/^PHONE_CODE_(INVALID|EMPTY)$/, 'Incorrect Telegram login code'],
  [/^PHONE_CODE_EXPIRED$/, 'Telegram login code expired; try again'],
  [/^PASSWORD_HASH_INVALID$/, 'Incorrect Telegram two-step verification password'],
  [/^AUTH_TOKEN_(EXPIRED|INVALID)$/, 'QR code expired; tap Add via QR again'],
  [/^AUTH_USER_CANCEL$|^Authorization expired$/, 'Login timed out; start again'],
  [/^Account owner unavailable$|^Account authorization is no longer valid$/, 'Your Mini App account is not active; open the Mini App again and retry'],
  [/^Owner authorization is (pending|rejected|revoked); protected Telegram features are blocked$/, null],
  [/^RECAPTCHA_CHECK_/, 'Telegram asked for a reCAPTCHA check for this login, which only the official Telegram apps can show; use Add via QR'],
  [/^Telegram requires a payment to send the login code/, 'Telegram wants a paid SMS for this number, which only the official Telegram apps support; log in with Add via QR'],
  [/^Telegram requires a login email for this account/, 'Telegram requires a login email to be set up for this number first; set it in the official Telegram app or use Add via QR'],
  [/^Telegram sent the login code to the account email/, 'Telegram sent the login code to the account email, which this login does not support yet; use Add via QR'],
  [/^No account is registered with this phone number/, 'No Telegram account exists for this number; create it in the official Telegram app first'],
  [/^Code is empty$/, 'Enter the login code Telegram sent'],
  [/^PHONE_CODE_HASH_(EMPTY|INVALID)$|^The login code cannot be resent$/, 'Telegram login request is no longer valid; start the phone login again'],
  [/^Connection to dc \d+ was lost$|^Cannot send requests while disconnected/, 'Connection to Telegram was lost during login; start again'],
  [/^RPC timed out after \d+ms$|^Request was unsuccessful \d+ time\(s\)$/, 'Telegram did not respond in time; try again'],
  [/^Account already connected$|^Reconnect must use the original Telegram account$|^Telegram identity already connected to another account record$/, null],
];
export const RETRYABLE = /^(PHONE_CODE_INVALID|PHONE_CODE_EMPTY|PASSWORD_HASH_INVALID|Code is empty|Password is empty)$/;
export const safeError = e => {
  if (authFailure(e)) return 'Telegram session is expired or revoked';
  if (e?.seconds) return `Telegram FloodWait: ${e.seconds} seconds`;
  const c = code(e);
  for (const [re, msg] of KNOWN) if (re.test(c)) return msg ?? c;
  // Telegram RPC codes (e.g. PHONE_MIGRATE_5) carry no secrets and make unknown failures diagnosable.
  if (/^[A-Z][A-Z0-9_]{2,60}$/.test(c)) return `Telegram error ${c}; retry or reconnect`;
  return 'Telegram account operation failed; retry or reconnect';
};
// Which login step failed, shown with otherwise unrecognised errors so the user and Owner can tell them apart.
const STEP = { connect: 'connecting to Telegram', send_code: 'requesting the login code', sign_in: 'checking the login code', password: 'checking the two-step password', qr: 'waiting for the QR scan', save: 'saving the session' };
export const loginError = (e, step) => {
  const msg = safeError(e);
  return msg === 'Telegram account operation failed; retry or reconnect' && STEP[step] ? `Telegram login failed while ${STEP[step]}; retry or reconnect` : msg;
};
export function authorizedAccount(a, userId, now = Date.now()) {
  return a && !a.removed_at && a.enabled === true && a.owner_enabled !== false && a.forwarding_enabled === true && a.owner_forwarding_enabled !== false && a.account_status === 'active' && a.connection_status === 'connected' &&
    ((a.user_id === userId && (a.assigned_user_id == null || a.assigned_user_id === userId)) || (a.assigned_user_id === userId && a.authorized_user_ids?.includes(userId))) && new Date(a.last_checked_at).getTime() > now - 900000;
}
function settings() {
  const apiId = Number(process.env.TELEGRAM_API_ID), apiHash = process.env.TELEGRAM_API_HASH, key = process.env.ACCOUNT_SESSION_KEY;
  if (!Number.isSafeInteger(apiId) || apiId < 1 || !apiHash || !key) throw new Error('MTProto authorization credentials missing');
  return { apiId, apiHash, key };
}
// Login clients allow a few attempts so Telegram's DC redirects (PHONE_MIGRATE_X, USER_MIGRATE_X) can be followed;
// with a single attempt the SDK throws before switching DC. Session clients keep one attempt to avoid duplicate sends.
async function open(session = '', { login = false } = {}) {
  const { apiId, apiHash } = settings();
  const client = new TelegramClient(new StringSession(session), apiId, apiHash, login ? loginMtprotoOptions : mtprotoOptions);
  client.setLogLevel('none');
  try { await client.connect(); }
  catch (e) { console.error('[accounts] Telegram connect failed:', code(e).slice(0, 200)); await client.disconnect().catch(() => {}); throw new Error('TELEGRAM_CONNECT_FAILED'); }
  const invoke = client.invoke.bind(client);
  client.invoke = (request, dcId, options = {}) => invoke(request, dcId, { timeout: 30000, maxRetryCount: login ? 3 : 0, ...options });
  return client;
}
export async function openAccount(account) {
  const { key } = settings();
  if (!account.encrypted_session_reference) throw new Error('AUTH_KEY_UNREGISTERED');
  const client = await open(await decryptSession(account.encrypted_session_reference, key, binding(account)));
  try { const me = await client.getMe(); if (Number(me.id) !== account.telegram_user_id || me.bot) throw new Error('AUTH_KEY_INVALID'); return client; }
  catch (e) { await client.disconnect().catch(() => {}); throw e; }
}
async function activity(db, job, action) {
  await db.collection('activity_logs').insertOne({ telegramId: job.actor_id, action: `account:${action}`, meta: { accountId: job.account_id }, createdAt: new Date() });
}
export async function failAccount(db, account, error, shown) {
  const message = shown ?? safeError(error);
  if (authFailure(error)) {
    await db.collection('telegram_accounts').updateOne({ _id: account._id }, { $set: { connection_status: /REVOKED/.test(error.errorMessage ?? error.message) ? 'revoked' : 'expired', account_status: 'inactive', last_error: message, updated_at: new Date() } });
    await db.collection('forwarding_tasks').updateMany({ accountIds: String(account._id), status: { $in: ['queued', 'running'] } }, { $set: { status: 'paused', lastError: message, updatedAt: new Date() } });
    if (account.connection_status === 'connected') for (const uid of new Set([account.user_id, account.assigned_user_id].filter(Boolean))) await safeAutoNotify(db, { event: 'account_disconnected', userId: uid, key: `${account._id}:${account.last_checked_at ? new Date(account.last_checked_at).getTime() : 0}`, vars: { account: account.label ?? account.telegram_username ?? 'account', reason: /REVOKED/.test(error.errorMessage ?? error.message) ? 'session revoked' : 'session expired' } });
  }
  await db.collection('system_logs').insertOne({ source: 'accounts', level: 'error', message, meta: { accountId: String(account._id) }, createdAt: new Date() });
}
export async function leaseAccount(db, id, owner, ms = 60000, now = Date.now()) {
  return db.collection('telegram_accounts').findOneAndUpdate({ _id: new ObjectId(id), $and: [
    { $or: [{ lease_until: { $exists: false } }, { lease_until: { $lte: new Date(now) } }, { lease_owner: owner }] },
    { $or: [{ next_available_at: { $exists: false } }, { next_available_at: { $lte: new Date(now) } }] }
  ] }, { $set: { lease_owner: owner, lease_until: new Date(now + ms) } }, { returnDocument: 'after' });
}
export async function releaseAccount(db, id, owner) {
  await db.collection('telegram_accounts').updateOne({ _id: new ObjectId(id), lease_owner: owner }, { $unset: { lease_owner: '', lease_until: '' } });
}
async function runJob(db, job, workerId, controller = new AbortController(), deps = {}) {
  const accounts = db.collection('telegram_accounts'), jobs = db.collection('telegram_account_jobs');
  let client, newlyAuthorized = false, saved = false, authError, step = 'connect';
  const lease = `${workerId}:job:${job._id}`;
  const timeout = setTimeout(() => controller.abort(), Math.max(1, new Date(job.expires_at).getTime() - Date.now()));
  const account = await leaseAccount(db, job.account_id, lease, 5 * 60000);
  if (!account) { clearTimeout(timeout); await jobs.updateOne({ _id: job._id }, { $set: { status: 'queued' }, $unset: { claimed_by: '' } }); return; }
  try {
    const user = await db.collection('users').findOne({ telegram_id: job.user_id, account_status: 'active' });
    if (!user || account.user_id !== job.user_id) throw new Error('Account owner unavailable');
    const actor = await db.collection('users').findOne({ telegram_id: job.actor_id, account_status: 'active' });
    const isOwner = String(job.actor_id) === process.env.OWNER_TELEGRAM_ID;
    if (!actor || (!isOwner && job.actor_id !== account.user_id && !(job.action === 'refresh' && account.assigned_user_id === job.actor_id && account.authorized_user_ids?.includes(job.actor_id)))) throw new Error('Account authorization is no longer valid');
    await requireWorkerAuthorization(db, job.actor_id);
    if (job.action === 'connect') {
      if (account.connection_status === 'connected') throw new Error('Account already connected');
      const { apiId, apiHash, key } = settings();
      if (job.key_check) {
        const ok = await decryptSession(job.key_check, key, `check:${job._id}`).catch(e => { if (/32 bytes/.test(code(e))) throw e; return null; });
        if (ok !== 'ok') throw new Error('SESSION_KEY_MISMATCH');
      }
      client = await (deps.open ?? open)('', { login: true });
      // Waits for a value the user submits through the web API (encrypted per job and purpose).
      const awaitChallenge = async (status, purpose) => {
        await jobs.updateOne({ _id: job._id }, { $set: { status }, $unset: { qr_url: '', encrypted_challenge: '' } });
        let authorizationChecks = 0;
        while (!controller.signal.aborted) {
          if (++authorizationChecks % 8 === 0) await requireWorkerAuthorization(db, job.actor_id);
          const challenge = await jobs.findOneAndUpdate({ _id: job._id, status, encrypted_challenge: { $exists: true } }, { $unset: { encrypted_challenge: '' } }, { returnDocument: 'before' });
          if (challenge) { await jobs.updateOne({ _id: job._id }, { $unset: { error: '' } }); return decryptSession(challenge.encrypted_challenge, key, `${purpose}:${job._id}`); }
          await sleep(250);
        }
        throw new Error('AUTH_USER_CANCEL');
      };
      const password = async () => { step = 'password'; const v = await awaitChallenge('password_required', 'challenge'); return v; };
      // A mistyped code or 2FA password keeps the same Telegram login (and phone_code_hash) alive: show the exact
      // reason and ask again instead of failing the account; every other error aborts with its real cause.
      const retryOrAbort = async e => {
        if (!controller.signal.aborted && RETRYABLE.test(code(e))) {
          console.error(`[accounts] job ${job._id} retryable at ${step}: ${code(e).slice(0, 80)}`);
          await jobs.updateOne({ _id: job._id }, { $set: { error: `${safeError(e)}; enter it again` } });
          return false;
        }
        authError = e; return true;
      };
      step = job.method === 'phone' ? 'send_code' : 'qr';
      const me = job.method === 'phone' && job.encrypted_phone
        ? await client.signInUser({ apiId, apiHash }, {
          phoneNumber: await decryptSession(job.encrypted_phone, key, `phone:${job._id}`),
          phoneCode: async (_app, info) => { if (info?.type) await jobs.updateOne({ _id: job._id }, { $set: { code_delivery: String(info.type) } }); const v = await awaitChallenge('code_required', 'code'); step = 'sign_in'; return v; },
          password,
          onError: retryOrAbort,
        })
        : await client.signInUserWithQrCode({ apiId, apiHash }, {
        abortSignal: controller.signal,
        qrCode: async ({ token, expires }) => {
          await jobs.updateOne({ _id: job._id, status: { $in: ['running', 'qr'] } }, { $set: { status: 'qr', qr_url: `tg://login?token=${token.toString('base64url')}`, qr_expires_at: new Date(expires * 1000) } });
        },
        password,
        onError: retryOrAbort,
      });
      newlyAuthorized = true; step = 'save';
      if (!me || me.bot || !Number.isSafeInteger(Number(me.id))) throw new Error('Invalid Telegram user identity');
      const telegramId = Number(me.id);
      if (account.telegram_user_id && account.telegram_user_id !== telegramId) throw new Error('Reconnect must use the original Telegram account');
      const existing = await accounts.findOne({ telegram_user_id: telegramId, _id: { $ne: account._id } });
      const reusable = existing && existing.user_id === job.user_id && existing.removed_at && !existing.encrypted_session_reference;
      if (existing && !reusable) throw new Error('Telegram identity already connected to another account record');
      const encrypted = await encryptSession(client.session.save(), key, `account:${job.user_id}:${telegramId}`);
      await requireWorkerAuthorization(db, job.user_id);
      if (controller.signal.aborted) throw new Error('Authorization expired');
      // No credential is written until Telegram supplies a verified profile.
      const session = db.client.startSession();
      try { await session.withTransaction(async () => {
        if (reusable) {
          const deleted = await accounts.deleteOne({ _id: existing._id, user_id: job.user_id, removed_at: { $exists: true }, encrypted_session_reference: { $exists: false } }, { session });
          if (!deleted.deletedCount) throw new Error('Account catalogue changed; reconnect');
        }
        const result = await accounts.updateOne({ _id: account._id, lease_owner: lease, connection_status: { $nin: ['revoking'] }, removed_at: { $exists: false } }, { $set: {
          telegram_user_id: telegramId, telegram_username: me.username ?? '', first_name: me.firstName ?? '', last_name: me.lastName ?? '', encrypted_session_reference: encrypted,
          connection_status: 'connected', account_status: 'active', last_checked_at: new Date(), last_active_at: new Date(), last_error: '', updated_at: new Date(), discovery_requested_at: new Date(), discovery_registered: true, discovery_schema: DISCOVERY_SCHEMA, ...(maskPhone(me.phone) ? { phone_masked: maskPhone(me.phone) } : {}),
        } }, { session });
        if (!result.matchedCount) throw new Error('Authorization cancelled');
        await db.collection('activity_logs').insertOne({ telegramId: job.actor_id, action: 'account:authorization:verified', meta: { accountId: job.account_id }, createdAt: new Date() }, { session });
      }); } finally { await session.endSession(); }
      saved = true;
    } else if (job.action === 'refresh') {
      client = await openAccount(account);
      const me = await client.getMe();
      await accounts.updateOne({ _id: account._id, lease_owner: lease, connection_status: { $ne: 'revoking' } }, { $set: { telegram_username: me.username ?? '', first_name: me.firstName ?? '', last_name: me.lastName ?? '', connection_status: 'connected', account_status: 'active', last_checked_at: new Date(), last_error: '', updated_at: new Date() } });
    } else {
      if (account.encrypted_session_reference) {
        try { client = await openAccount(account); await client.invoke(new Api.auth.LogOut()); }
        catch (e) { if (!authFailure(e)) throw e; } // Telegram already invalidated this session.
      }
      await accounts.updateOne({ _id: account._id, lease_owner: lease }, { $set: { account_status: 'inactive', connection_status: 'revoked', enabled: false, forwarding_enabled: false, assigned_user_id: null, authorized_user_ids: [], updated_at: new Date(), ...(job.action === 'remove' ? { removed_at: new Date() } : {}) }, $unset: { encrypted_session_reference: '' } });
    }
    await jobs.updateOne({ _id: job._id }, { $set: { status: 'completed' }, $unset: { qr_url: '', encrypted_challenge: '', encrypted_phone: '' } });
    await activity(db, job, `${job.action}:completed`);
  } catch (caught) {
    const error = caught?.message === 'AUTH_USER_CANCEL' && authError && !controller.signal.aborted ? authError : caught;
    // Exact Telegram/SDK error for the Koyeb Worker log; phone, code, password and session never appear in these messages.
    console.error(`[accounts] job ${job._id} (${job.action}/${job.method ?? 'qr'}) failed at ${job.action === 'connect' ? step : job.action}: ${error?.constructor?.name ?? 'Error'} ${code(error).slice(0, 200)}`);
    const shown = job.action === 'connect' ? loginError(error, step) : safeError(error);
    if (newlyAuthorized && !saved && client) await client.invoke(new Api.auth.LogOut()).catch(() => {});
    await failAccount(db, account, error, shown);
    await accounts.updateOne({ _id: account._id }, { $set: { last_error: shown, updated_at: new Date(), ...(error.seconds ? { next_available_at: new Date(Date.now() + error.seconds * 1000) } : {}) } });
    await jobs.updateOne({ _id: job._id }, { $set: { status: 'failed', error: shown }, $unset: { qr_url: '', encrypted_challenge: '', encrypted_phone: '' } });
  } finally {
    clearTimeout(timeout);
    await client?.disconnect().catch(() => {});
    await releaseAccount(db, job.account_id, lease);
  }
}
// deps.open lets tests supply a Telegram client; production always uses the real MTProto client.
export function accountJobRunner(db, workerId, deps = {}) {
  const active = new Set();
  const controllers = new Set();
  return { isBusy: () => active.size > 0, async tick() {
    if (!process.env.TELEGRAM_API_ID || !process.env.TELEGRAM_API_HASH || !process.env.ACCOUNT_SESSION_KEY) return;
    // A crashed QR flow is not resumed using a guessed status. It must be explicitly restarted.
    await db.collection('telegram_account_jobs').updateMany({ status: { $in: ['running', 'qr', 'code_required', 'password_required'] }, expires_at: { $lte: new Date() } }, { $set: { status: 'failed', error: 'Authorization request expired; reconnect' }, $unset: { qr_url: '', encrypted_challenge: '', encrypted_phone: '' } });
    if (active.size >= 4) return;
    const job = await db.collection('telegram_account_jobs').findOneAndUpdate({ status: 'queued', expires_at: { $gt: new Date() } }, { $set: { status: 'running', claimed_by: workerId } }, { returnDocument: 'after' });
    if (!job) return;
    const controller = new AbortController(); controllers.add(controller);
    const promise = runJob(db, job, workerId, controller, deps).catch(() => {});
    active.add(promise); promise.finally(() => { active.delete(promise); controllers.delete(controller); });
  }, async close() { for (const controller of controllers) controller.abort(); await Promise.allSettled(active); } };
}
