import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './api-client';
import { type AccountRecord, accountBlockReason } from './backend/accounts';
import Papa from 'papaparse';
export type AccountDraft = { identifier: string; name: string; userId: string; planId: string; enabled: boolean; forwarding: boolean; autoReconnect: boolean; dailyLimit: number; minInterval: number };
export type AccountView = AccountDraft & { id: string; login: string; session: string; verified: boolean; usage: 'Idle' | 'In Use'; forwarded: number; lastCheck: string; record: AccountRecord };
export type AccountEvent = { id: string; accountId: string; name: string; time: string; event: string };
export type AccountJob = { job_id: string; status: string; qr_url: string | null; qr_expires_at: string | null; error: string; expires_at: string };
export function accountStatus(a: AccountView) { return !a.enabled ? 'Disabled' : a.record.connection_status === 'connected' ? 'Active' : ['revoked', 'expired', 'disconnected', 'revoking'].includes(a.record.connection_status) ? 'Expired' : 'Unverified'; }
/** Exact reason this account cannot start forwarding, or '' when it can (the worker re-checks the live session). */
export function accountForwardReason(a: AccountView, userId = a.record.assigned_user_id ?? a.record.user_id) { return accountBlockReason(a.record, userId, { requireFresh: false }) || (a.record.daily_limit <= 0 ? 'The Owner must set a daily sending limit above 0 for this Telegram account (Owner Panel → Accounts)' : ''); }
export function accountCanForward(a: AccountView) { return accountForwardReason(a) === ''; }
function view(a: AccountRecord): AccountView { return { id: a.id, identifier: a.telegram_username ? `@${a.telegram_username}` : a.telegram_user_id ? String(a.telegram_user_id) : 'Not authorized', name: a.label || `${a.first_name} ${a.last_name}`.trim(), userId: String(a.assigned_user_id ?? a.user_id), planId: '', enabled: a.enabled, forwarding: a.forwarding_enabled, autoReconnect: false, dailyLimit: a.daily_limit, minInterval: a.min_interval_ms, login: a.connection_status === 'connected' ? 'Logged in' : 'Logged out', session: a.connection_status, verified: a.connection_status === 'connected', usage: a.in_use ? 'In Use' : 'Idle', forwarded: a.forwarded, lastCheck: a.last_checked_at ? String(a.last_checked_at) : '', record: a }; }
export function useAccountsApi(admin = false) {
 const qc = useQueryClient(), base = `/api/${admin ? 'admin' : 'me'}/accounts`;
 const query = useQuery({ queryKey: ['accounts', admin], queryFn: async () => {
   let page = 1; const items: AccountRecord[] = [];
   for (;;) { const data = await apiFetch<{ items: AccountRecord[]; pages: number }>(`${base}/?page=${page}&limit=100`); items.push(...data.items); if (page >= data.pages) return items; page++; }
 }, retry: false, refetchInterval: 1000 });
 const refresh = () => qc.invalidateQueries({ queryKey: ['accounts'] });
 const request = async <T,>(path: string, method: string, body?: unknown) => { const result = await apiFetch<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); await refresh(); return result; };
 return { query, accounts: (query.data ?? []).map(view), refresh,
   add: (label: string) => request<AccountRecord>(`${base}/`, 'POST', { label }),
   patch: (ids: string[], patch: unknown) => request(`${base}/`, 'PATCH', { ids, patch }),
   update: (id: string, patch: unknown) => request<AccountRecord>(`${base}/${id}`, 'PATCH', patch),
   action: (id: string, action: string, extra?: { method: 'qr' | 'phone'; phone?: string }) => request<{ job_id: string; status: string }>(`${base}/${id}`, 'POST', { action, ...extra }),
   detail: (id: string) => apiFetch<{ account: AccountRecord; events: { id: string; action: string; time: string }[]; errors: { id: string; message: string; time: string }[] }>(`${base}/${id}`),
 };
}
export function accountCsv(rows: AccountView[]) { return Papa.unparse(rows.map(a => ({ label: a.name, telegram_user_id: a.record.telegram_user_id, telegram_username: a.record.telegram_username, user_id: a.record.user_id, assigned_user_id: a.record.assigned_user_id, connection_status: a.record.connection_status, enabled: a.enabled, forwarded: a.forwarded, created_at: a.record.created_at, last_active_at: a.record.last_active_at }))); }
export function importLabels(text: string) {
 const result = Papa.parse<Record<string, string>>(text, { header: true, delimiter: ',', skipEmptyLines: true });
 if (result.errors.length || !result.data.length || result.data.length > 100) throw new Error('Import between 1 and 100 account labels');
 if (result.meta.fields?.some(k => k !== 'label')) throw new Error('Import accepts a label column only, never sessions, credentials or claimed identities');
 return result.data.map(r => { const label = r['label']?.trim(); if (!label || label.length > 100) throw new Error('Each label must be 1–100 characters'); return label; });
}
