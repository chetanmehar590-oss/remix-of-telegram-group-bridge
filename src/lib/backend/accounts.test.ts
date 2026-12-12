import { describe, it, expect } from 'vitest';
import { accountCreate, accountUpdate, accountScope, publicAccount, canUseAccount, accountBulk, accountBlockReason } from './accounts';
import { readableCollection, writableCollection } from './crud.server';
import { encryptSession, decryptSession } from '../../../worker/session-crypto.mjs';
// Synthetic cryptographic fixtures exist only in tests, never as configured credentials.
const key = btoa('x'.repeat(32)), id = 'a'.repeat(24);
const account = { _id: id, user_id: 123, telegram_user_id: 456, enabled: true, forwarding_enabled: true, account_status: 'active', connection_status: 'connected', last_checked_at: new Date().toISOString() };
describe('Telegram account rules', () => {
 it('rejects client-supplied identity and sessions when adding an account', () => { expect(() => accountCreate.parse({ label: 'Private', telegram_user_id: 456 })).toThrow(); expect(() => accountCreate.parse({ label: 'Private', encrypted_session_reference: 'bad' })).toThrow(); });
 it('rejects browser changes to verified connection status', () => { expect(() => accountUpdate.parse({ connection_status: 'connected' })).toThrow(); });
 it('never exposes session envelopes in public account responses', () => { const out = publicAccount({ ...account, encrypted_session_reference: 'private', phone: 'private', session: 'private' }); expect(out.telegram_user_id).toBe(456); expect(Object.keys(out)).not.toContain('encrypted_session_reference'); expect(JSON.stringify(out)).not.toContain('private'); });
 it('scopes account reads to ownership or an assigned explicit authorization', () => { expect(accountScope({ tgId: 123, isOwner: false })).toEqual({ $or: [{ user_id: 123, assigned_user_id: { $in: [null, 123] } }, { assigned_user_id: 123, authorized_user_ids: 123 }] }); });
 it('restricts user management to owned accounts, not shared records', () => { expect(accountScope({ tgId: 123, isOwner: false }, true)).toEqual({ user_id: 123 }); });
 it('requires both consent and assignment to use another user account', () => { expect(canUseAccount({ ...account, assigned_user_id: 789 }, 789)).toBe(false); expect(canUseAccount({ ...account, authorized_user_ids: [789] }, 789)).toBe(false); expect(canUseAccount({ ...account, assigned_user_id: 789, authorized_user_ids: [789] }, 789)).toBe(true); expect(canUseAccount({ ...account, assigned_user_id: 789, authorized_user_ids: [789] }, 123)).toBe(false); });
 it('blocks disabled, expired and stale accounts', () => { expect(canUseAccount({ ...account, enabled: false }, 123)).toBe(false); expect(canUseAccount({ ...account, connection_status: 'revoked' }, 123)).toBe(false); expect(canUseAccount({ ...account, last_checked_at: new Date(Date.now() - 900001).toISOString() }, 123)).toBe(false); });
 it('keeps Telegram minimum interval at least 1000 milliseconds', () => { expect(() => accountUpdate.parse({ min_interval_ms: 999 })).toThrow(); expect(accountUpdate.parse({ min_interval_ms: 1000 }).min_interval_ms).toBe(1000); });
 it('rejects bulk ambiguity and oversized requests', () => { expect(() => accountBulk.parse({ ids: [id], action: 'revoke', patch: { enabled: false } })).toThrow(); expect(() => accountBulk.parse({ ids: Array(101).fill(id), action: 'revoke' })).toThrow(); });
 it('blocks all generic credential reads and writes', () => { expect(() => readableCollection('telegram_accounts')).toThrow(); expect(() => readableCollection('telegram_account_jobs')).toThrow(); expect(() => writableCollection('telegram_accounts')).toThrow(); });
 it('blocks unvalidated generic task creation', () => { expect(() => writableCollection('forwarding_tasks')).toThrow(); });
 it('encrypts sessions with unique nonces and round trips only with the correct binding', async () => { const one = await encryptSession('session-fixture', key, 'account:123:456'), two = await encryptSession('session-fixture', key, 'account:123:456'); expect(one).not.toEqual(two); expect(one).not.toContain('session-fixture'); expect(await decryptSession(one, key, 'account:123:456')).toBe('session-fixture'); await expect(decryptSession(one, key, 'account:789:456')).rejects.toThrow(); });
 it('rejects wrong encryption keys and tampered ciphertext', async () => { const cipher = await encryptSession('fixture', key, 'bound'); await expect(decryptSession(cipher, btoa('y'.repeat(32)), 'bound')).rejects.toThrow(); await expect(decryptSession(cipher.slice(0, -8)+'AAAAAAAA', key, 'bound')).rejects.toThrow(); await expect(encryptSession('fixture', btoa('short'), 'bound')).rejects.toThrow(); });
});
describe('accountBlockReason', () => {
  const ok = { user_id: 1, enabled: true, forwarding_enabled: true, connection_status: 'connected', account_status: 'active', last_checked_at: new Date(Date.now() - 60 * 60_000) };
  it('lets an old but connected session start a task; the worker re-checks it live', () => { expect(accountBlockReason(ok, 1, { requireFresh: false })).toBe(''); expect(canUseAccount(ok, 1)).toBe(false); });
  it('names forwarding switched off', () => { expect(accountBlockReason({ ...ok, forwarding_enabled: false }, 1, { requireFresh: false })).toBe('Forwarding is off for this Telegram account; turn it on'); });
  it('names a disconnected account', () => { expect(accountBlockReason({ ...ok, connection_status: 'expired' }, 1, { requireFresh: false })).toMatch(/disconnected/); });
  it('still refuses another user', () => { expect(accountBlockReason(ok, 2, { requireFresh: false })).toMatch(/not authorized/); });
  it('reads a positive saved daily limit without changing session or forwarding fields', () => {
    const saved = publicAccount({ ...account, daily_limit: 250 });
    expect(saved.daily_limit).toBe(250);
    expect(accountBlockReason(saved, 123, { requireFresh: false })).toBe('');
    expect(saved.forwarding_enabled).toBe(true);
    expect(saved.connection_status).toBe('connected');
  });
});
