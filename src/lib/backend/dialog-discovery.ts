import { z } from 'zod';
const accountId = z.string().regex(/^[a-f0-9]{24}$/i).transform(v => v.toLowerCase());
export const discoveryInput = z.object({ account_id: accountId }).strict();
export const destinationInput = z.object({ account_id: accountId, destination_ids: z.array(accountId).max(100).refine(ids => new Set(ids).size === ids.length, 'Duplicate destinations') }).strict();
export const discoveryQuery = z.object({ account_id: accountId.optional(), page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });
export type DiscoveredDialog = { id: string; account_id: string; telegram_chat_id: string; title: string; member_count: number | null; username: string | null; type: string; access_status: string; last_synced_at: string | null };
export type DiscoveryStatus = { account_id: string; label: string; connection_status: string; destination_ids: string[]; status: string; discovered: number; synced: number; failed: number; pages: number; pagination_complete: boolean; last_synced_at: string | null; next_sync_at: string | null; next_attempt_at: string | null; error: string };
export type DiscoveryList = { accounts: DiscoveryStatus[]; items: DiscoveredDialog[]; total: number; page: number; pages: number };