// End-to-end QR login job flow against an in-memory collection store and a scripted Telegram client.
// This proves queue/claim/status logic only; it is not a live Telegram login.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { accountJobRunner } from './account-runtime.mjs';

const get = (d, k) => k.split('.').reduce((v, p) => v?.[p], d);
const eq = (a, b) => a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a instanceof Date && b instanceof Date ? +a === +b : a === b;
function cond(v, c) {
  if (c && typeof c === 'object' && !(c instanceof Date) && !(c instanceof ObjectId) && Object.keys(c).some(k => k.startsWith('$'))) return Object.entries(c).every(([op, x]) =>
    op === '$in' ? x.some(y => eq(v, y)) : op === '$nin' ? !x.some(y => eq(v, y)) : op === '$ne' ? !eq(v, x) : op === '$gt' ? v > x : op === '$lte' ? v <= x : op === '$exists' ? (v !== undefined) === x : false);
  return eq(v, c);
}
const match = (d, q) => Object.entries(q).every(([k, c]) => k === '$or' ? c.some(x => match(d, x)) : k === '$and' ? c.every(x => match(d, x)) : cond(get(d, k), c));
function apply(d, u) { for (const [k, v] of Object.entries(u.$set ?? {})) d[k] = v; for (const k of Object.keys(u.$unset ?? {})) delete d[k]; for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + v; }
function fakeDb() {
  const store = {};
  const col = n => { const rows = (store[n] ??= []); return {
    findOne: async q => rows.find(r => match(r, q)) ?? null,
    insertOne: async d => { rows.push({ _id: new ObjectId(), ...d }); },
    updateOne: async (q, u) => { const r = rows.find(x => match(x, q)); if (r) apply(r, u); return { matchedCount: r ? 1 : 0 }; },
    updateMany: async (q, u) => { const m = rows.filter(x => match(x, q)); m.forEach(r => apply(r, u)); return { matchedCount: m.length }; },
    deleteOne: async q => { const i = rows.findIndex(x => match(x, q)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
    findOneAndUpdate: async (q, u, o = {}) => { const r = rows.find(x => match(x, q)); if (!r) return null; const before = { ...r }; apply(r, u); return o.returnDocument === 'before' ? before : r; },
  }; };
  return { store, collection: col, client: { startSession: () => ({ withTransaction: async f => f(), endSession: async () => {} }) } };
}
const tick = () => new Promise(r => setTimeout(r, 5));
async function until(fn) { for (let i = 0; i < 400; i++) { if (await fn()) return; await tick(); } throw new Error('condition not reached'); }

let db, accountId, jobId;
beforeEach(() => {
  process.env.TELEGRAM_API_ID = '12345'; process.env.TELEGRAM_API_HASH = 'hash'; process.env.ACCOUNT_SESSION_KEY = Buffer.alloc(32, 7).toString('base64');
  db = fakeDb(); const acc = new ObjectId(); accountId = String(acc); jobId = new ObjectId();
  db.store.users = [{ telegram_id: 555, account_status: 'active' }];
  db.store.user_authorizations = [{ user_id: 555, status: 'approved' }];
  db.store.telegram_accounts = [{ _id: acc, user_id: 555, connection_status: 'pending', account_status: 'inactive', enabled: true }];
  // Same shape the web API (actOnAccount) inserts.
  db.store.telegram_account_jobs = [{ _id: jobId, account_id: accountId, user_id: 555, actor_id: 555, action: 'connect', status: 'queued', created_at: new Date(), expires_at: new Date(Date.now() + 300000) }];
});
const job = () => db.store.telegram_account_jobs[0], account = () => db.store.telegram_accounts[0];

test('worker claims a queued web job, publishes the QR, then saves a verified encrypted session', async () => {
  let scan;
  const client = { session: { save: () => 'session-string' }, disconnect: async () => {}, invoke: async () => {},
    signInUserWithQrCode: async (_c, h) => { await h.qrCode({ token: Buffer.from('tok'), expires: Math.floor(Date.now() / 1000) + 30 }); await new Promise(r => { scan = r; }); return { id: 999n, username: 'u', firstName: 'F', bot: false }; } };
  const runner = accountJobRunner(db, 'w1', { open: async () => client });
  await runner.tick();
  await until(() => job().status === 'qr');
  assert.equal(job().claimed_by, 'w1');
  assert.match(job().qr_url, /^tg:\/\/login\?token=/);
  scan();
  await until(() => job().status === 'completed');
  assert.equal(account().connection_status, 'connected');
  assert.equal(account().telegram_user_id, 999);
  assert.ok(account().discovery_requested_at instanceof Date);
  assert.equal(account().discovery_registered, true);
  assert.ok(account().encrypted_session_reference && !String(account().encrypted_session_reference).includes('session-string'));
  assert.equal(job().qr_url, undefined);
  await runner.close();
});

test('two-step password challenge is consumed from the job and login completes', async () => {
  const { encryptSession } = await import('./session-crypto.mjs');
  let got;
  const client = { session: { save: () => 's' }, disconnect: async () => {}, invoke: async () => {},
    signInUserWithQrCode: async (_c, h) => { got = await h.password(); return { id: 1000n, bot: false }; } };
  const runner = accountJobRunner(db, 'w1', { open: async () => client });
  await runner.tick();
  await until(() => job().status === 'password_required');
  job().encrypted_challenge = await encryptSession('pw', process.env.ACCOUNT_SESSION_KEY, `challenge:${jobId}`);
  await until(() => job().status === 'completed');
  assert.equal(got, 'pw');
  await runner.close();
});

test('Telegram errors mark the job failed with a safe message and release the account', async () => {
  const client = { disconnect: async () => {}, invoke: async () => {}, signInUserWithQrCode: async () => { throw new Error('raw provider secret'); } };
  const runner = accountJobRunner(db, 'w1', { open: async () => client });
  await runner.tick();
  await until(() => job().status === 'failed');
  assert.equal(job().error, 'Telegram login failed while waiting for the QR scan; retry or reconnect');
  assert.equal(account().lease_owner, undefined);
  await runner.close();
});

test('phone login: an incorrect code shows the exact reason and asks again on the same login', async () => {
  const { encryptSession } = await import('./session-crypto.mjs');
  const key = process.env.ACCOUNT_SESSION_KEY;
  job().method = 'phone'; job().encrypted_phone = await encryptSession('+919876543210', key, `phone:${jobId}`);
  const codes = [];
  const client = { session: { save: () => 'session-string' }, disconnect: async () => {}, invoke: async () => {},
    signInUser: async (_c, h) => { for (;;) { const c = await h.phoneCode(); codes.push(c); if (c === '24680') return { id: 778n, username: 'p', bot: false }; const e = Object.assign(new Error('PHONE_CODE_INVALID'), { errorMessage: 'PHONE_CODE_INVALID' }); if (await h.onError(e)) throw new Error('AUTH_USER_CANCEL'); } } };
  const runner = accountJobRunner(db, 'w1', { open: async () => client });
  await runner.tick();
  await until(() => job().status === 'code_required');
  job().encrypted_challenge = await encryptSession('11111', key, `code:${jobId}`);
  await until(() => job().error === 'Incorrect Telegram login code; enter it again');
  assert.equal(job().status, 'code_required');
  job().encrypted_challenge = await encryptSession('24680', key, `code:${jobId}`);
  await until(() => job().status === 'completed');
  assert.deepEqual(codes, ['11111', '24680']);
  assert.equal(account().telegram_user_id, 778);
  await runner.close();
});

test('missing TELEGRAM_API_ID, TELEGRAM_API_HASH or ACCOUNT_SESSION_KEY leaves the job queued', async () => {
  for (const k of ['TELEGRAM_API_ID', 'TELEGRAM_API_HASH', 'ACCOUNT_SESSION_KEY']) {
    const saved = process.env[k]; delete process.env[k];
    await accountJobRunner(db, 'w1', { open: async () => { throw new Error('should not open'); } }).tick();
    assert.equal(job().status, 'queued'); process.env[k] = saved;
  }
});

test('expired jobs are not claimed and stale QR flows are failed', async () => {
  job().expires_at = new Date(Date.now() - 1000); job().status = 'qr';
  await accountJobRunner(db, 'w1', { open: async () => { throw new Error('should not open'); } }).tick();
  assert.equal(job().status, 'failed');
});

test('phone login: worker sends the code request, waits for the user code, then saves the session', async () => {
  const { encryptSession } = await import('./session-crypto.mjs');
  const key = process.env.ACCOUNT_SESSION_KEY;
  job().method = 'phone'; job().encrypted_phone = await encryptSession('+919876543210', key, `phone:${jobId}`);
  let seen;
  const client = { session: { save: () => 'session-string' }, disconnect: async () => {}, invoke: async () => {},
    signInUser: async (_c, h) => { seen = h.phoneNumber; const code = await h.phoneCode(); assert.equal(code, '24680'); return { id: 777n, username: 'p', bot: false }; } };
  const runner = accountJobRunner(db, 'w1', { open: async () => client });
  await runner.tick();
  await until(() => job().status === 'code_required');
  assert.equal(seen, '+919876543210');
  job().encrypted_challenge = await encryptSession('24680', key, `code:${jobId}`);
  await until(() => job().status === 'completed');
  assert.equal(account().telegram_user_id, 777);
  assert.ok(account().discovery_requested_at instanceof Date);
  assert.equal(account().discovery_registered, true);
  assert.equal(job().encrypted_phone, undefined);
  await runner.close();
});

test('a Worker with a different ACCOUNT_SESSION_KEY than the web fails clearly before contacting Telegram', async () => {
  const { encryptSession } = await import('./session-crypto.mjs');
  job().key_check = await encryptSession('ok', Buffer.alloc(32, 9).toString('base64'), `check:${jobId}`);
  let opened = false;
  const runner = accountJobRunner(db, 'w1', { open: async () => { opened = true; return {}; } });
  await runner.tick();
  await until(() => job().status === 'failed');
  assert.equal(opened, false);
  assert.match(job().error, /ACCOUNT_SESSION_KEY does not match/);
  await runner.close();
});

test('a matching key check passes and a Telegram API_ID_INVALID reported through onError is shown, not hidden', async () => {
  const { encryptSession } = await import('./session-crypto.mjs');
  job().key_check = await encryptSession('ok', process.env.ACCOUNT_SESSION_KEY, `check:${jobId}`);
  const client = { session: { save: () => 's' }, disconnect: async () => {}, invoke: async () => {},
    signInUserWithQrCode: async (_c, h) => { const err = Object.assign(new Error('API_ID_INVALID'), { errorMessage: 'API_ID_INVALID' }); if (await h.onError(err)) throw new Error('AUTH_USER_CANCEL'); } };
  const runner = accountJobRunner(db, 'w1', { open: async () => client });
  await runner.tick();
  await until(() => job().status === 'failed');
  assert.match(job().error, /TELEGRAM_API_ID \/ TELEGRAM_API_HASH/);
  await runner.close();
});

test('login jobs open a login client (DC redirects allowed) and unknown Telegram codes are shown', async () => {
  let opts;
  const client = { session: { save: () => 's' }, disconnect: async () => {}, invoke: async () => {},
    signInUserWithQrCode: async () => { throw Object.assign(new Error('PHONE_MIGRATE_5'), { errorMessage: 'PHONE_MIGRATE_5' }); } };
  const runner = accountJobRunner(db, 'w1', { open: async (_s, o) => { opts = o; return client; } });
  await runner.tick();
  await until(() => job().status === 'failed');
  assert.deepEqual(opts, { login: true });
  assert.match(job().error, /Telegram error PHONE_MIGRATE_5/);
  await runner.close();
});
