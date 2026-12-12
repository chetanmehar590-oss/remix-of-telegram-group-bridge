import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { Query } from 'mingo';
import { ObjectId, type Db } from 'mongodb';
import { listDiscovery, requestDiscovery, saveDestinations } from './dialog-discovery.server';
import { discoveryInput, discoveryQuery } from './dialog-discovery';
import { indexSpecs } from './mongo.server';
const id = 'a'.repeat(24);
const actor = { tgId: 321, isOwner: false };
function database(account: Record<string, unknown> | null = { _id: id, user_id: 321, telegram_user_id: 321, encrypted_session_reference: 'test-only-reference', label: 'Test account', connection_status: 'connected', account_status: 'active', enabled: true }, sync: Record<string, unknown> | null = null, dialogs: Record<string, unknown>[] = []) {
  const calls: { name: string; op: string; args: unknown[] }[] = [];
  const db = { collection: (name: string) => {
    const track = (op: string, args: unknown[]) => calls.push({ name, op, args });
    let filter: Record<string, unknown> = {};
    const matches = (row: Record<string, unknown>) => new Query(filter).test(name === 'telegram_accounts' && typeof row['_id'] === 'string' ? { ...row, _id: new ObjectId(row['_id']) } : row);
    const chain = { sort: () => chain, skip: () => chain, limit: () => chain, toArray: async () => name === 'telegram_accounts' ? account && matches(account) ? [account] : [] : name === 'telegram_dialog_syncs' ? sync && matches(sync) ? [sync] : [] : dialogs.filter(matches) };
    return { find: (...args: unknown[]) => { track('find', args); filter = args[0] as Record<string, unknown>; return chain; }, countDocuments: async () => 0, aggregate: (...args: unknown[]) => { track('aggregate', args); return { toArray: async () => [] }; },
      findOne: async (...args: unknown[]) => { track('findOne', args); filter = args[0] as Record<string, unknown>; return name === 'user_authorizations' ? { user_id: 321, status: 'approved' } : name === 'users' ? { account_status: 'active' } : name === 'telegram_accounts' ? account && matches(account) ? account : null : sync; },
      updateOne: async (...args: unknown[]) => { track('updateOne', args); return { matchedCount: 1 }; } };
  } } as unknown as Db;
  return { db, calls };
}
beforeEach(() => vi.stubEnv('OWNER_TELEGRAM_ID', '1000000001'));
afterEach(() => vi.unstubAllEnvs());
describe('account discovery security and queue contracts (not live MongoDB/Telegram)', () => {
  it('only reads accounts belonging to the signed-in user and filters catalogue by those IDs', async () => {
    const { db, calls } = database(); await listDiscovery(db, actor, {});
    expect(calls.find(c => c.name === 'telegram_accounts' && c.op === 'find')?.args[0]).toMatchObject({ $or: [{ user_id: 321, assigned_user_id: { $in: [null, 321] } }, { assigned_user_id: 321, authorized_user_ids: 321 }] });
    expect(calls.find(c => c.name === 'telegram_account_dialogs' && c.op === 'find')?.args[0]).toEqual({ account_id: { $in: [id] }, access_status: 'accessible' });
  });
  it('rejects another account selection before reading its catalogue', async () => {
    const { db, calls } = database(); await expect(listDiscovery(db, actor, { account_id: 'b'.repeat(24) })).rejects.toMatchObject({ status: 404 });
    expect(calls.some(c => c.name === 'telegram_account_dialogs')).toBe(false);
  });
  it('manual sync writes a durable marker, not a fake scan or client-supplied session', async () => {
    const { db, calls } = database(); expect(await requestDiscovery(db, actor, { account_id: id })).toMatchObject({ status: 'queued' });
    expect(calls.find(c => c.op === 'updateOne')?.args[0]).toMatchObject({ $or: [{ user_id: 321, assigned_user_id: { $in: [null, 321] } }, { assigned_user_id: 321, authorized_user_ids: 321 }], connection_status: 'connected', enabled: true });
    expect(calls.find(c => c.op === 'updateOne')?.args[1]).toMatchObject({ $set: { discovery_registered: true, discovery_requested_at: expect.any(Date) } });
  });
  it('manual sync does not reset a retry or bypass a Telegram flood wait', async () => {
    const { db, calls } = database(undefined, { status: 'retry' });
    expect(await requestDiscovery(db, actor, { account_id: id })).toMatchObject({ status: 'already_queued' }); expect(calls.some(c => c.op === 'updateOne')).toBe(false);
  });
  it('disconnected accounts cannot start discovery', async () => {
    const { db } = database({ _id: id, user_id: 321, telegram_user_id: 321, connection_status: 'disconnected' }); await expect(requestDiscovery(db, actor, { account_id: id })).rejects.toMatchObject({ status: 409 });
  });
  it('unknown/unowned accounts cannot be synced', async () => {
    const { db, calls } = database(null); await expect(requestDiscovery(db, actor, { account_id: id })).rejects.toMatchObject({ status: 404 });
    expect(calls.find(c => c.name === 'telegram_accounts')?.args[0]).toMatchObject({ $or: [{ user_id: 321, assigned_user_id: { $in: [null, 321] } }, { assigned_user_id: 321, authorized_user_ids: 321 }] });
  });
  it('Owner reads all nonremoved accounts, still filtering catalogue by their real IDs', async () => {
    const { db, calls } = database(); await listDiscovery(db, { ...actor, isOwner: true }, {}, true);
    expect(calls.find(c => c.name === 'telegram_accounts' && c.op === 'find')?.args[0]).not.toHaveProperty('user_id');
  });
  it('Owner Mini App is scoped to the opener\'s own accounts, not all managed accounts', async () => {
    const { db, calls } = database(); await listDiscovery(db, { ...actor, isOwner: true }, {});
    const filter = calls.find(c => c.name === 'telegram_accounts' && c.op === 'find')?.args[0];
    expect(filter).toMatchObject({ $or: [{ user_id: 321, assigned_user_id: { $in: [null, 321] } }, { assigned_user_id: 321, authorized_user_ids: 321 }] }); expect(filter).not.toHaveProperty('telegram_user_id');
  });
  it('every Telegram account the user connected is listed, including a second Telegram identity', async () => {
    const { db } = database({ _id: id, user_id: 321, telegram_user_id: 654, connection_status: 'expired', account_status: 'inactive', enabled: false });
    expect((await listDiscovery(db, actor, {})).accounts).toMatchObject([{ account_id: id, connection_status: 'expired', enabled: false }]);
  });
  it('accounts of another user never expose their dialogs', async () => {
    const { db } = database({ _id: id, user_id: 999, telegram_user_id: 321 });
    expect((await listDiscovery(db, actor, {})).accounts).toEqual([]);
    await expect(requestDiscovery(db, actor, { account_id: id })).rejects.toMatchObject({ status: 404 });
  });
  it('shows an Owner-assigned account and its original-owner dialogs only to the assignee', async () => {
    const assigned = { _id: id, user_id: 999, assigned_user_id: 321, authorized_user_ids: [321], telegram_user_id: 888, encrypted_session_reference: 'test-only-reference', label: 'Assigned', connection_status: 'connected', account_status: 'active', enabled: true };
    const dialog = { _id: 'b'.repeat(24), account_id: id, user_id: 999, telegram_chat_id: '-1001', title: 'Assigned group', access_status: 'accessible', type: 'supergroup', send_permission: 'allowed' };
    const { db } = database(assigned, null, [dialog]);
    const result = await listDiscovery(db, actor, {});
    expect(result.accounts.map(a => a.account_id)).toEqual([id]);
    expect(result.items.map(d => d.title)).toEqual(['Assigned group']);
    await expect(requestDiscovery(db, actor, { account_id: id })).resolves.toMatchObject({ status: 'queued' });
  });
  it('removes the original normal user from discovery after exclusive reassignment', async () => {
    const { db } = database({ _id: id, user_id: 321, assigned_user_id: 999, authorized_user_ids: [999], telegram_user_id: 321 });
    expect((await listDiscovery(db, actor, {})).accounts).toEqual([]);
  });
  it('missing MTProto session cannot start discovery', async () => {
    const { db } = database({ _id: id, user_id: 321, telegram_user_id: 321, connection_status: 'connected', account_status: 'active', enabled: true });
    await expect(requestDiscovery(db, actor, { account_id: id })).rejects.toMatchObject({ status: 409 });
  });
  it('saves multiple verified destinations on the same account and reads them back', async () => {
    const { ObjectId } = await import('mongodb');
    const targets = ['b'.repeat(24), 'c'.repeat(24)];
    const { db, calls } = database(undefined, null, targets.map(t => ({ _id: new ObjectId(t), account_id: id, user_id: 321, access_status: 'accessible', type: 'supergroup', send_permission: 'allowed' })));
    expect(await saveDestinations(db, actor, { account_id: id, destination_ids: targets })).toEqual({ account_id: id, destination_ids: targets });
    expect(calls.find(c => c.op === 'updateOne')?.args[0]).toMatchObject({ $or: [{ user_id: 321, assigned_user_id: { $in: [null, 321] } }, { assigned_user_id: 321, authorized_user_ids: 321 }] });
    expect(calls.find(c => c.op === 'updateOne')?.args[1]).toMatchObject({ $set: { forwarding_destination_ids: targets } });
    const readback = database({ _id: id, user_id: 321, telegram_user_id: 321, forwarding_destination_ids: targets });
    expect((await listDiscovery(readback.db, actor, {})).accounts[0]?.destination_ids).toEqual(targets);
  });
  it('rejects groups whose send permission is unverified or that are channels', async () => {
    const { ObjectId } = await import('mongodb'); const a = 'b'.repeat(24), b = 'c'.repeat(24);
    const { db, calls } = database(undefined, null, [{ _id: new ObjectId(a), account_id: id, user_id: 321, access_status: 'accessible', type: 'supergroup', send_permission: 'unverified' }, { _id: new ObjectId(b), account_id: id, user_id: 321, access_status: 'accessible', type: 'channel', send_permission: 'allowed' }]);
    await expect(saveDestinations(db, actor, { account_id: id, destination_ids: [a] })).rejects.toMatchObject({ status: 403 });
    await expect(saveDestinations(db, actor, { account_id: id, destination_ids: [b] })).rejects.toMatchObject({ status: 403 });
    expect(calls.some(c => c.op === 'updateOne')).toBe(false);
  });
  it('rejects foreign-account destinations without saving', async () => {
    const { ObjectId } = await import('mongodb'); const target = 'b'.repeat(24);
    const { db, calls } = database(undefined, null, [{ _id: new ObjectId(target), account_id: 'd'.repeat(24), user_id: 654, access_status: 'accessible' }]);
    await expect(saveDestinations(db, actor, { account_id: id, destination_ids: [target] })).rejects.toMatchObject({ status: 403 });
    expect(calls.some(c => c.op === 'updateOne')).toBe(false);
  });
  it('allows clearing destinations but rejects duplicates and inaccessible chats', async () => {
    const { db } = database();
    expect(await saveDestinations(db, actor, { account_id: id, destination_ids: [] })).toMatchObject({ destination_ids: [] });
    await expect(saveDestinations(db, actor, { account_id: id, destination_ids: [id, id] })).rejects.toThrow();
    await expect(saveDestinations(db, actor, { account_id: id, destination_ids: [id] })).rejects.toMatchObject({ status: 403 });
  });
  it('public status excludes stored access hashes, cursor and session data', async () => {
    const { db } = database(undefined, { _id: id, status: 'running', cursor: { secret: 'sensitive' }, lease_owner: 'private', discovered: 42 });
    const result = await listDiscovery(db, actor, {}); expect(result.accounts[0]?.discovered).toBe(42); expect(JSON.stringify(result)).not.toContain('sensitive'); expect(JSON.stringify(result)).not.toContain('private');
  });
  it('deduplication uses account ID plus Telegram chat ID, not globally unique chats', () => {
    expect(indexSpecs['telegram_account_dialogs']?.[0]).toEqual({ key: { account_id: 1, telegram_chat_id: 1 }, unique: true });
  });
  it('validates inputs and enforces bounded server pagination', () => {
    expect(discoveryInput.safeParse({ account_id: id, session: 'not accepted' }).success).toBe(false);
    expect(discoveryQuery.safeParse({ limit: 101 }).success).toBe(false);
    expect(discoveryQuery.parse({ page: '2' }).page).toBe(2);
  });
});