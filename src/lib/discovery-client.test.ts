import { describe, expect, it, vi } from 'vitest';
import type { DiscoveredDialog } from './backend/dialog-discovery';
import { fetchOwnDiscovery } from './discovery-client';
import { apiFetch } from './api-client';
vi.mock('./api-client', () => ({ apiFetch: vi.fn() }));
const row = (id: string, accountId: string, access = 'accessible'): DiscoveredDialog => ({ id, account_id: accountId, telegram_chat_id: id, title: 'Test-only dialog', member_count: null, username: null, type: 'supergroup', access_status: access, send_permission: 'allowed', send_reason: '', membership: 'member', last_synced_at: null });
describe('account-specific discovery browser rules (test-only records)', () => {
  it('loads every catalogue page before offering the full destination list', async () => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(apiFetch).mockResolvedValueOnce({ items: [row('1', 'a')], accounts: [], pages: 3 })
      .mockResolvedValueOnce({ items: [row('2', 'a')] }).mockResolvedValueOnce({ items: [row('3', 'a')] });
    expect((await fetchOwnDiscovery()).items.map(d => d.id)).toEqual(['1', '2', '3']);
    expect(vi.mocked(apiFetch).mock.calls.map(c => c[0])).toEqual(['/api/me/groups/discovery?limit=100', '/api/me/groups/discovery?limit=100&page=2', '/api/me/groups/discovery?limit=100&page=3']);
  });
});