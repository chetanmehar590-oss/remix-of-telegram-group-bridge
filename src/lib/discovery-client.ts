import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './api-client';
import type { DiscoveryList, DiscoveredDialog } from './backend/dialog-discovery';

export function accountDestinations(items: DiscoveredDialog[], accountId: string, sourceId = '') {
  return items.filter(d => d.account_id === accountId && d.access_status === 'accessible' && d.id !== sourceId);
}
export async function fetchOwnDiscovery() {
  const first = await apiFetch<DiscoveryList>('/api/me/groups/discovery?limit=100');
  const items = [...first.items];
  for (let page = 2; page <= first.pages; page++) {
    const part = await apiFetch<DiscoveryList>(`/api/me/groups/discovery?limit=100&page=${page}`);
    items.push(...part.items);
  }
  return { ...first, items };
}
export function useOwnDiscovery() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['own-discovery'], queryFn: fetchOwnDiscovery, retry: false, refetchInterval: 1000 });
  const save = async (accountId: string, destinationIds: string[]) => {
    await apiFetch('/api/me/groups/destinations', { method: 'PUT', body: JSON.stringify({ account_id: accountId, destination_ids: destinationIds }) });
    await client.invalidateQueries({ queryKey: ['own-discovery'] });
  };
  const sync = async (accountId: string) => {
    await apiFetch('/api/me/groups/discovery', { method: 'POST', body: JSON.stringify({ account_id: accountId }) });
    await client.invalidateQueries({ queryKey: ['own-discovery'] });
  };
  return { query, save, sync };
}