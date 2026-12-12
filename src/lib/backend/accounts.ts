import { z } from 'zod';
const userId = z.number().int().positive().safe();
export const accountCreate = z.object({ label: z.string().trim().min(1).max(100) }).strict();
export const accountUpdate = z.object({ label: z.string().trim().min(1).max(100).optional(), enabled: z.boolean().optional(), forwarding_enabled: z.boolean().optional(), daily_limit: z.number().int().min(0).max(100000).optional(), min_interval_ms: z.number().int().min(1000).max(86400000).optional(), assigned_user_id: userId.nullable().optional(), authorize_user_id: userId.optional(), withdraw_authorization: userId.optional() }).strict();
export const accountAction = z.object({ action: z.enum(['connect', 'refresh', 'revoke', 'remove']), label: z.string().max(100).optional(), method: z.enum(['qr', 'phone']).optional(), phone: z.string().trim().transform(v => v.replace(/[\s()-]/g, '')).pipe(z.string().regex(/^\+?[1-9]\d{6,14}$/, 'Enter the phone number with country code, e.g. +919876543210')).optional() }).strict().refine(v => v.method !== 'phone' || (v.action === 'connect' && Boolean(v.phone)), 'Phone login needs a phone number');
export const accountJobInput = z.union([z.object({ password: z.string().min(1).max(256) }).strict(), z.object({ code: z.string().trim().regex(/^\d{4,8}$/, 'Enter the login code Telegram sent') }).strict()]);
export const accountBulk = z.object({ ids: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(100), patch: accountUpdate.optional(), action: z.enum(['refresh', 'revoke', 'remove']).optional() }).strict().refine(v => Boolean(v.patch) !== Boolean(v.action), 'Provide either patch or action');
export const accountQuery = z.object({ q: z.string().trim().max(100).default(''), user_id: z.coerce.number().int().positive().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(100) });
export function accountScope(actor: { tgId: number; isOwner: boolean }, manage = false) {
  return actor.isOwner ? {} : manage ? { user_id: actor.tgId } : { $or: [{ user_id: actor.tgId, assigned_user_id: { $in: [null, actor.tgId] } }, { assigned_user_id: actor.tgId, authorized_user_ids: actor.tgId }] };
}
// Exact reason an account cannot start forwarding, or '' when it can. Task creation skips the
// freshness check because the worker opens the live Telegram session (getMe) before every task.
export function accountBlockReason(a: Record<string, unknown>, user: number, { requireFresh = true, now = Date.now() } = {}) {
  const assigned = a['assigned_user_id'] === user && Array.isArray(a['authorized_user_ids']) && a['authorized_user_ids'].includes(user);
  const own = a['user_id'] === user && (a['assigned_user_id'] == null || a['assigned_user_id'] === user);
  if (!own && !assigned) return 'This Telegram account is not authorized for you';
  if (a['connection_status'] !== 'connected' || a['account_status'] !== 'active') return 'This Telegram account is disconnected; log in again in Accounts';
  if (a['owner_enabled'] === false) return 'The Owner disabled this Telegram account';
  if (a['enabled'] !== true) return 'This Telegram account is disabled; enable it in Accounts';
  if (a['owner_forwarding_enabled'] === false) return 'The Owner turned off forwarding for this Telegram account';
  if (a['forwarding_enabled'] !== true) return 'Forwarding is off for this Telegram account; turn it on';
  if (requireFresh && !(new Date(String(a['last_checked_at'] ?? '')).getTime() > now - 15 * 60_000)) return 'Telegram session check is older than 15 minutes; refresh the account';
  return '';
}
export function canUseAccount(a: Record<string, unknown>, user: number, now = Date.now()) {
  return accountBlockReason(a, user, { now }) === '';
}
// Explicit allowlist: no session reference, auth challenge, phone or credentials ever leave the server.
export function publicAccount(a: Record<string, unknown>) {
  return { id: String(a['_id']), user_id: Number(a['user_id']), telegram_user_id: a['telegram_user_id'] == null ? null : Number(a['telegram_user_id']),
    telegram_username: String(a['telegram_username'] ?? ''), first_name: String(a['first_name'] ?? ''), last_name: String(a['last_name'] ?? ''), label: String(a['label'] ?? ''), phone_masked: String(a['phone_masked'] ?? ''),
    account_status: String(a['account_status'] ?? 'inactive'), connection_status: String(a['connection_status'] ?? 'disconnected'), enabled: a['enabled'] === true && a['owner_enabled'] !== false, forwarding_enabled: a['forwarding_enabled'] === true && a['owner_forwarding_enabled'] !== false,
    assigned_user_id: a['assigned_user_id'] == null ? null : Number(a['assigned_user_id']), daily_limit: Number(a['daily_limit'] ?? 0), min_interval_ms: Number(a['min_interval_ms'] ?? 3000),
    last_active_at: a['last_active_at'] ?? null, last_checked_at: a['last_checked_at'] ?? null, created_at: a['created_at'] ?? null, updated_at: a['updated_at'] ?? null,
    forwarded: Number(a['forwarded'] ?? 0), failed: Number(a['failed'] ?? 0), last_error: String(a['last_error'] ?? ''), in_use: Boolean(a['lease_until'] && new Date(String(a['lease_until'])).getTime() > Date.now()) };
}
export type AccountRecord = ReturnType<typeof publicAccount>;