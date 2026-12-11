import { describe, expect, it } from 'vitest';
import type { Db } from 'mongodb';
import { listDiscovery, requestDiscovery } from './dialog-discovery.server';
import { discoveryInput, discoveryQuery } from './dialog-discovery';
import { indexSpecs } from './mongo.server';
const id = 'a'.repeat(24);
const actor = { tgId: 321, isOwner: false };
function database(account: Record<string, unknown> | null = { _id: id, user_id: 321, label: 'Test account', connection_status: 'connected', account_status: 'active', enabled: true }, sync: Record<string, unknown> | null = null) {
  const calls: { name: string; op: string; args: unknown[] }[] = [];
  const db = { collection: (name: string) => {
    const track = (op: string, args: unknown[]) => calls.push({ name, op, args });
    const chain = { sort: () => chain, skip: () => chain, limit: () => chain, toArray: async () => name === 'telegram_accounts' ? account ? [account] : [] : name === 'telegram_dialog_syncs' ? sync ? [sync] : [] : [] };
    return { find: (...args: unknown[]) => { track('find', args); return chain; }, countDocuments: async () => 0,
      findOne: async (...args: unknown[]) => { track('findOne', args); return name === 'users' ? { account_status: 'active' } : name === 'telegram_accounts' ? account : sync; },
      updateOne: async (...args: unknown[]) => { track('updateOne', args); return { matchedCount: 1 }; } };
  } } as unknown as Db;
  return { db, calls };
}
describe('account discovery security and queue contracts (not live MongoDB/Telegram)', () => {
  it('only reads accounts belonging to the signed-in user and filters catalogue by those IDs', async () => {
    const { db, calls } = database(); await listDiscovery(db, actor, {});
    expect(calls.find(c => c.name === 'telegram_accounts' && c.op === 'find')?.args[0]).toMatchObject({ user_id: 321 });
    expect(calls.find(c => c.name === 'telegram_account_dialogs' && c.op === 'find')?.args[0]).toEqual({ account_id: { $in: [id] } });
  });
  it('rejects another account selection before reading its catalogue', async () => {
    const { db, calls } = database(); await expect(listDiscovery(db, actor, { account_id: 'b'.repeat(24) })).rejects.toMatchObject({ status: 404 });
    expect(calls.some(c => c.name === 'telegram_account_dialogs')).toBe(false);
  });
  it('manual sync writes a durable marker, not a fake scan or client-supplied session', async () => {
    const { db, calls } = database(); expect(await requestDiscovery(db, actor, { account_id: id })).toMatchObject({ status: 'queued' });
    expect(calls.find(c => c.op === 'updateOne')?.args[0]).toMatchObject({ user_id: 321, connection_status: 'connected', enabled: true });
    expect(calls.find(c => c.op === 'updateOne')?.args[1]).toMatchObject({ $set: { discovery_registered: true, discovery_requested_at: expect.any(Date) } });
  });
  it('manual sync does not reset a retry or bypass a Telegram flood wait', async () => {
    const { db, calls } = database(undefined, { status: 'retry' });
    expect(await requestDiscovery(db, actor, { account_id: id })).toMatchObject({ status: 'already_queued' }); expect(calls.some(c => c.op === 'updateOne')).toBe(false);
  });
  it('disconnected accounts cannot start discovery', async () => {
    const { db } = database({ _id: id, connection_status: 'disconnected' }); await expect(requestDiscovery(db, actor, { account_id: id })).rejects.toMatchObject({ status: 409 });
  });
  it('unknown/unowned accounts cannot be synced', async () => {
    const { db, calls } = database(null); await expect(requestDiscovery(db, actor, { account_id: id })).rejects.toMatchObject({ status: 404 });
    expect(calls.find(c => c.name === 'telegram_accounts')?.args[0]).toMatchObject({ user_id: 321 });
  });
  it('Owner reads all nonremoved accounts, still filtering catalogue by their real IDs', async () => {
    const { db, calls } = database(); await listDiscovery(db, { ...actor, isOwner: true }, {});
    expect(calls.find(c => c.name === 'telegram_accounts' && c.op === 'find')?.args[0]).not.toHaveProperty('user_id');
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