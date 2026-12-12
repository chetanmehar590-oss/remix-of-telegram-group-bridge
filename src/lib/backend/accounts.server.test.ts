import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { ObjectId, type Db } from 'mongodb';
import { getAccount, listAccounts, updateAccount, actOnAccount, accountJob, assignTaskAccount, createAccount, bulkAccounts } from './accounts.server';
const id = 'a'.repeat(24), secondId = 'b'.repeat(24), actor = { tgId: 123, isOwner: false }, owner = { tgId: 1000000001, isOwner: true };
// Contract doubles only: no real Telegram connection or MongoDB certification is implied.
function database(overrides: Record<string, unknown> = {}, missing = false, withSecond = false, authorizationStatus = 'approved') {
 const account = { _id: new ObjectId(id), user_id: 123, telegram_user_id: 456, label: 'Test contract', enabled: true, forwarding_enabled: true, account_status: 'active', connection_status: 'connected', last_checked_at: new Date(), updated_at: new Date(), daily_limit: 0, ...overrides };
 const accounts = withSecond ? [account, { ...account, _id: new ObjectId(secondId), telegram_user_id: 457, label: 'Second account' }] : [account];
 const calls: { name: string; operation: string; args: unknown[] }[] = [];
 const session = { withTransaction: async (fn: () => Promise<void>) => fn(), endSession: vi.fn() };
 const db = { client: { startSession: () => session }, collection: (name: string) => {
   const track = (operation: string, args: unknown[]) => calls.push({ name, operation, args });
   const chain = { sort: () => chain, skip: () => chain, limit: () => chain, toArray: async () => name === 'telegram_accounts' ? [account] : [] };
   return {
    findOne: async (...args: unknown[]) => { track('findOne', args); if (name === 'user_authorizations') return { user_id: 123, status: authorizationStatus }; if (name === 'users') return { _id: new ObjectId(), telegram_id: 123, account_status: 'active', subscription_id: 'free' }; if (name === 'plans') return { limits: { accounts: 2 } }; if (name === 'telegram_accounts') { if (missing) return null; const filter = args[0] as { _id?: ObjectId }; return accounts.find(row => !filter._id || row._id.equals(filter._id)) ?? null; } if (name === 'forwarding_tasks') return { _id: new ObjectId(id), status: 'draft' }; return null; },
    find: (...args: unknown[]) => { track('find', args); return chain; }, aggregate: () => ({ toArray: async () => [] }), countDocuments: async () => 0,
    insertOne: async (...args: unknown[]) => { track('insertOne', args); return { acknowledged: true }; },
    updateOne: async (...args: unknown[]) => { track('updateOne', args); return { matchedCount: 1 }; }, updateMany: async (...args: unknown[]) => { track('updateMany', args); return { matchedCount: 1 }; },
    findOneAndUpdate: async (...args: unknown[]) => { track('findOneAndUpdate', args); const filter = args[0] as { _id?: ObjectId }; const selected = accounts.find(row => !filter._id || row._id.equals(filter._id)); if (!selected) return null; const update = args[1] as { $set?: Record<string, unknown> }; Object.assign(selected, update.$set); return selected; },
   };
 } } as unknown as Db;
 return { db, calls, accounts };
}
beforeEach(() => vi.stubEnv('OWNER_TELEGRAM_ID', String(owner.tgId)));
afterEach(() => vi.unstubAllEnvs());
describe('protected account operations', () => {
 it('lists only user-scoped records with no credential fields', async () => { const {db,calls} = database({ encrypted_session_reference: 'secret-fixture' }); const data = await listAccounts(db, actor, {}); expect(JSON.stringify(data)).not.toContain('secret-fixture'); const find = calls.find(c => c.name === 'telegram_accounts' && c.operation === 'find'); expect((find?.args[0] as Record<string, unknown>)['$or']).toEqual([{ user_id: 123, assigned_user_id: { $in: [null, 123] } }, { assigned_user_id: 123, authorized_user_ids: 123 }]); });
 it('rejects user-supplied owner search scope', async () => { await expect(listAccounts(database().db, actor, { user_id: 456 })).rejects.toMatchObject({ status: 403 }); });
 it('blocks Pending, Rejected and Revoked users from protected account features', async () => { for (const status of ['pending', 'rejected', 'revoked']) await expect(listAccounts(database({}, false, false, status).db, actor, {})).rejects.toMatchObject({ status: 403 }); });
 it('conceals another user account as not found', async () => { await expect(getAccount(database({}, true).db, actor, id)).rejects.toMatchObject({ status: 404 }); });
 it('rejects limit changes by ordinary users', async () => { await expect(updateAccount(database().db, actor, id, { daily_limit: 100 })).rejects.toMatchObject({ status: 403 }); });
 it('saves and reads back the exact second account daily limit without touching the first', async () => {
   const { db, calls, accounts } = database({}, false, true);
   const result = await updateAccount(db, owner, secondId, { daily_limit: 250 });
   expect(result.id).toBe(secondId);
   expect(result.daily_limit).toBe(250);
   expect(accounts[0]?.daily_limit).toBe(0);
   expect(accounts[1]?.daily_limit).toBe(250);
   const update = calls.find(c => c.name === 'telegram_accounts' && c.operation === 'findOneAndUpdate');
   expect((update?.args[0] as { _id: ObjectId })._id.toHexString()).toBe(secondId);
   expect(update?.args[0]).not.toHaveProperty('updated_at');
   const reads = calls.filter(c => c.name === 'telegram_accounts' && c.operation === 'findOne');
   expect((reads.at(-1)?.args[0] as { _id: ObjectId })._id.toHexString()).toBe(secondId);
 });
 it('rejects Owner assignment without verified-owner consent', async () => { await expect(updateAccount(database().db, owner, id, { assigned_user_id: 789 })).rejects.toMatchObject({ status: 403 }); });
 it('allows Owner assignment only after prior consent', async () => { const {db,calls} = database({ authorized_user_ids: [789] }); await updateAccount(db, owner, id, { assigned_user_id: 789 }); const update = calls.find(c => c.operation === 'findOneAndUpdate'); expect((update?.args[1] as { $set: { assigned_user_id: number } }).$set.assigned_user_id).toBe(789); });
 it('prevents Owner forging account-owner consent', async () => { await expect(updateAccount(database().db, owner, id, { authorize_user_id: 789 })).rejects.toMatchObject({ status: 403 }); });
 it('requires the account owner to reconnect', async () => { await expect(actOnAccount(database().db, owner, id, { action: 'connect' })).rejects.toMatchObject({ status: 403 }); });
 it('reports missing MTProto configuration without claiming connected', async () => { vi.stubEnv('TELEGRAM_API_ID', ''); await expect(actOnAccount(database().db, actor, id, { action: 'connect' })).rejects.toMatchObject({ status: 503 }); });
 it('queues revocation and disables forwarding before provider work', async () => { vi.stubEnv('TELEGRAM_API_ID', '123'); vi.stubEnv('TELEGRAM_API_HASH', 'unit'); vi.stubEnv('ACCOUNT_SESSION_KEY', btoa('z'.repeat(32))); const {db,calls} = database(); const result = await actOnAccount(db, owner, id, { action: 'revoke' }); expect(result.status).toBe('queued'); const update = calls.find(c => c.name === 'telegram_accounts' && c.operation === 'updateOne' && (c.args[1] as { $set?: {connection_status?: string}}).$set?.connection_status === 'revoking'); expect((update?.args[1] as {$set: {enabled: boolean;forwarding_enabled:boolean}}).$set).toMatchObject({ enabled: false, forwarding_enabled: false }); expect(calls.some(c => c.name === 'forwarding_tasks' && c.operation === 'updateMany')).toBe(true); });
 it('does not reveal another users authorization challenge', async () => { await expect(accountJob(database().db, actor, id)).rejects.toMatchObject({ status: 404 }); });
 it('creates only a disconnected record until Telegram verifies ownership', async () => { const {db,calls}=database(); const result=await createAccount(db,actor,{label:'Own label'}); expect(result.connection_status).toBe('disconnected'); const insert=calls.find(c=>c.name==='telegram_accounts'&&c.operation==='insertOne'); expect((insert?.args[0] as Record<string,unknown>)['user_id']).toBe(123); });
 it('requires scoped authorization for task assignment', async () => { await expect(assignTaskAccount(database({ user_id: 789 }).db, actor, id, { account_id: id })).rejects.toMatchObject({ status: 409 }); });
 it('rejects disabled accounts for task assignment', async () => { await expect(assignTaskAccount(database({ enabled: false }).db, actor, id, { account_id: id })).rejects.toMatchObject({ status: 409 }); });
 it('scopes bulk management before any edits', async () => { const {db,calls}=database({},true); await expect(bulkAccounts(db,actor,{ids:[id],patch:{enabled:false}})).rejects.toMatchObject({status:404}); expect(calls.filter(c=>c.operation==='findOneAndUpdate')).toHaveLength(0); });
});

describe('Owner account locks', () => {
 it('does not let a user undo an Owner account disable', async () => { await expect(updateAccount(database({ owner_enabled: false }).db, actor, id, { enabled: true })).rejects.toMatchObject({ status: 403 }); });
 it('does not let a user undo an Owner forwarding disable', async () => { await expect(updateAccount(database({ owner_forwarding_enabled: false }).db, actor, id, { forwarding_enabled: true })).rejects.toMatchObject({ status: 403 }); });
});
