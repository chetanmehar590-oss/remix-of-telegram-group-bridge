import { describe, expect, it, vi } from 'vitest';
import type { DiscoveredDialog } from './backend/dialog-discovery';
import { accountDestinations, fetchOwnDiscovery } from './discovery-client';
import { apiFetch } from './api-client';
vi.mock('./api-client', () => ({ apiFetch: vi.fn() }));
const row = (id: string, accountId: string, access = 'accessible'): DiscoveredDialog => ({ id, account_id: accountId, telegram_chat_id: id, title: 'Test-only dialog', member_count: null, username: null, type: 'supergroup', access_status: access, last_synced_at: null });
describe('account-specific discovery browser rules (test-only records)', () => {
  it('only offers visible destinations from the selected account', () => {
    const items = [row('1', 'a'), row('2', 'b'), row('3', 'a', 'inaccessible'), row('4', 'a', 'no_longer_visible')];
    expect(accountDestinations(items, 'a').map(d => d.id)).toEqual(['1']);
  });
  it('never offers the selected source as a destination', () => {
    expect(accountDestinations([row('1', 'a'), row('2', 'a')], 'a', '1').map(d => d.id)).toEqual(['2']);
  });
  it('loads every catalogue page before offering the full destination list', async () => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValueOnce({ items: [row('1', 'a')], accounts: [], pages: 3 })
      .mockResolvedValueOnce({ items: [row('2', 'a')] }).mockResolvedValueOnce({ items: [row('3', 'a')] });
    expect((await fetchOwnDiscovery()).items.map(d => d.id)).toEqual(['1', '2', '3']);
    expect(vi.mocked(apiFetch).mock.calls.map(c => c[0])).toEqual(['/api/me/groups/discovery?limit=100', '/api/me/groups/discovery?limit=100&page=2', '/api/me/groups/discovery?limit=100&page=3']);
  });
});