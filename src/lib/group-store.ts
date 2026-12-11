// Shared browser adapter for authenticated MongoDB group APIs; never seeds a catalogue.
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import Papa from "papaparse";
import { apiFetch } from "./api-client";
import { groupCreate, type GroupList, type GroupRecord } from "./backend/groups";

export const managedGroupSchema = z.object({
  id: z.string(), chatId: z.string().default(""), name: z.string().trim().min(1).max(128), username: z.string().default(""),
  members: z.number().int().min(0).nullable(), type: z.enum(["Group", "Channel"]), active: z.boolean(), forwarding: z.boolean(), source: z.boolean(),
  autoJoin: z.boolean(), forceJoin: z.boolean(), priority: z.number().int().min(1).max(1000), delay: z.number().int().min(0).max(86400),
  userId: z.number().optional(), connection: z.string().optional(), accessEnabled: z.boolean().optional(), canSend: z.boolean().optional(), canRead: z.boolean().optional(),
  createdAt: z.string().optional(), syncedAt: z.string().nullable().optional(), lastError: z.string().nullable().optional(),
});
export type ManagedGroup = z.infer<typeof managedGroupSchema>;
export function managedGroup(g: GroupRecord): ManagedGroup {
  return { id: g._id, chatId: g.telegram_chat_id, name: g.group_name, username: g.username ?? "", members: g.member_count,
    type: g.group_type === "channel" ? "Channel" : "Group", active: g.is_active && g.access_enabled && !g.user_removed, accessEnabled: g.access_enabled,
    forwarding: g.permissions.forwarding && g.permissions.target, source: g.permissions.source, autoJoin: false, forceJoin: false,
    priority: g.priority, delay: g.delay_sec, userId: g.user_id, connection: g.connection_status, canSend: g.bot_permissions.can_send, canRead: g.bot_permissions.can_read,
    createdAt: g.created_at, syncedAt: g.last_synced_at, lastError: g.last_error };
}
let snapshot: ManagedGroup[] = [];
const base = (owner = false) => `/api/${owner ? "admin" : "me"}/groups`;
export async function fetchGroupCatalogue(owner = false, exporting = false) {
  const path = `${base(owner)}${exporting ? "/export" : "/"}`;
  const first = await apiFetch<GroupList>(`${path}?limit=100&page=1`);
  const items = [...first.items];
  for (let page = 2; page <= first.pages; page++) {
    const part = await apiFetch<GroupList>(`${path}?limit=100&page=${page}`); items.push(...part.items);
  }
  return { ...first, items };
}
export function useGroupState(owner = false) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["groups", owner], queryFn: () => fetchGroupCatalogue(owner), refetchInterval: 1000, retry: false });
  const groups = query.data?.items.map(managedGroup) ?? [];
  useEffect(() => { snapshot = query.data?.items.map(managedGroup) ?? []; }, [query.data]);
  return { groups, stats: query.data?.stats, error: query.error?.message ?? "", loading: query.isPending,
    refresh: async () => { await client.invalidateQueries({ queryKey: ["groups"] }); } };
}
export function useManagedGroups(owner = false) { return useGroupState(owner).groups; }
export function getManagedGroups() { return snapshot; }
// Channels are never forwarding destinations; they may still be sources.
export function forwardingGroups(list: ManagedGroup[]) { return list.filter(g => g.type !== "Channel" && g.active && g.accessEnabled !== false && g.forwarding && g.canSend === true && g.connection === "verified").sort((a, b) => a.priority - b.priority); }
export function sourceGroups(list: ManagedGroup[]) { return list.filter(g => g.active && g.accessEnabled !== false && g.source && g.canRead === true && g.connection === "verified").sort((a, b) => a.priority - b.priority); }
export async function saveManagedGroup(input: ManagedGroup, originalId?: string, owner = true) {
  if (originalId) return apiFetch(`${base(owner)}/${originalId}`, { method: "PATCH", body: JSON.stringify(owner ? {
    group_name: input.name, is_active: input.active, priority: input.priority, delay_sec: input.delay,
    permissions: { forwarding: input.forwarding, target: input.forwarding, source: input.source },
  } : { group_name: input.name, is_active: input.active }) });
  return apiFetch(`${base(owner)}/`, { method: "POST", body: JSON.stringify({ groups: [{ telegram_chat_id: input.chatId || input.id,
    group_name: input.name, is_active: input.active, ...(owner ? { priority: input.priority, delay_sec: input.delay, permissions: { forwarding: input.forwarding, target: input.forwarding, source: input.source }, ...(input.userId ? { user_id: input.userId } : {}) } : {}) }] }) });
}
export async function patchManagedGroups(ids: string[], patch: Partial<ManagedGroup>, owner = true) {
  if (patch.autoJoin !== undefined || patch.forceJoin !== undefined) throw new Error("Telegram bots cannot automatically join users to chats");
  const data = { ...(patch.active !== undefined ? { is_active: patch.active } : {}), ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.delay !== undefined ? { delay_sec: patch.delay } : {}), ...((patch.forwarding !== undefined || patch.source !== undefined) ? { permissions: {
      ...(patch.forwarding !== undefined ? { forwarding: patch.forwarding, target: patch.forwarding } : {}), ...(patch.source !== undefined ? { source: patch.source } : {}) } } : {}) };
  for (let i = 0; i < ids.length; i += 100) {
    const r = await apiFetch<{ results: { ok: boolean; error?: string }[] }>(`${base(owner)}/`, { method: "PATCH", body: JSON.stringify({ action: "update", ids: ids.slice(i, i + 100), patch: data }) });
    const failed = r.results.filter(x => !x.ok); if (failed.length) throw new Error(failed.map(x => x.error).join("; "));
  }
}
export async function deleteManagedGroups(ids: string[], owner = true) {
  for (let i = 0; i < ids.length; i += 100) await apiFetch(`${base(owner)}/`, { method: "PATCH", body: JSON.stringify({ action: "delete", ids: ids.slice(i, i + 100) }) });
}
export async function syncManagedGroups(ids: string[], owner = true) {
  const errors: string[] = []; let changed = 0;
  for (let i = 0; i < ids.length; i += 10) {
    const r = await apiFetch<{ changed: number; results: { ok: boolean; error?: string }[] }>(`${base(owner)}/`, { method: "PATCH", body: JSON.stringify({ action: "sync", ids: ids.slice(i, i + 10) }) });
    changed += r.changed; errors.push(...r.results.filter(x => !x.ok).map(x => x.error ?? "Verification failed"));
    if (errors.length) break;
  }
  return { changed, errors };
}
export function groupCsv(list: ManagedGroup[]) { return Papa.unparse(list.map(g => ({ telegram_chat_id: g.chatId, group_name: g.name, user_id: g.userId, username: g.username,
  group_type: g.type, member_count: g.members, is_active: g.active, connection_status: g.connection, created_at: g.createdAt, last_synced_at: g.syncedAt })), { escapeFormulae: true }); }
export function parseGroupCsv(text: string, owner = true) {
  const r = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy" });
  if (r.errors.length || !r.data.length || r.data.length > 100) throw new Error("Import requires 1–100 valid CSV rows");
  const unescape = (v: string | undefined) => v?.replace(/^'(?=[-+@=])/, "");
  return r.data.map(row => {
    const active = row["is_active"] ?? row["active"];
    if (active !== undefined && active !== "true" && active !== "false") throw new Error("Status must be true or false");
    return groupCreate.parse({ telegram_chat_id: unescape(row["telegram_chat_id"] ?? row["chatId"] ?? row["id"]),
      ...((row["group_name"] ?? row["name"]) ? { group_name: row["group_name"] ?? row["name"] } : {}),
      ...(owner && row["user_id"] ? { user_id: Number(row["user_id"]) } : {}), ...(active !== undefined ? { is_active: active === "true" } : {}) });
  });
}
export async function importManagedGroups(text: string, owner = true) {
  const result = await apiFetch<{ inserted: number }>(`${base(owner)}/`, { method: "POST", body: JSON.stringify({ groups: parseGroupCsv(text, owner) }) });
  return result.inserted;
}