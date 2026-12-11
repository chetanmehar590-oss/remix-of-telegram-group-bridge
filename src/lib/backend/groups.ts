import { z } from "zod";

export const chatReference = z.string().trim().regex(/^(?:-[1-9]\d{0,15}|@[A-Za-z][A-Za-z0-9_]{3,31})$/, "Use a negative Telegram chat ID or @username");
export const groupCreate = z.object({
  telegram_chat_id: chatReference,
  user_id: z.number().int().positive().safe().optional(),
  group_name: z.string().trim().min(1).max(128).optional(),
  is_active: z.boolean().default(true),
  priority: z.number().int().min(1).max(1000).default(100),
  delay_sec: z.number().int().min(0).max(86400).default(30),
  permissions: z.object({ forwarding: z.boolean(), source: z.boolean(), target: z.boolean() }).strict().optional(),
}).strict();
export const userGroupPatch = z.object({ group_name: z.string().trim().min(1).max(128).optional(), is_active: z.boolean().optional() }).strict();
export const ownerGroupPatch = userGroupPatch.extend({
  access_enabled: z.boolean().optional(),
  permissions: z.object({ forwarding: z.boolean().optional(), source: z.boolean().optional(), target: z.boolean().optional() }).strict().optional(),
  priority: z.number().int().min(1).max(1000).optional(), delay_sec: z.number().int().min(0).max(86400).optional(),
}).strict();
export const groupQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(100),
  q: z.string().trim().max(100).default(""), status: z.enum(["all", "active", "inactive"]).default("all"),
  type: z.enum(["all", "group", "channel"]).default("all"), user_id: z.coerce.number().int().positive().safe().optional(),
});
export const groupBulk = z.object({ action: z.enum(["delete", "update", "sync"]), ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(100), patch: ownerGroupPatch.optional() }).strict();
export const groupImport = z.object({ groups: z.array(groupCreate).min(1).max(100) }).strict();
export const groupLimitInput = z.object({ user_id: z.number().int().positive().safe(), limit: z.number().int().min(0).max(100000000) }).strict();
export type GroupRecord = {
  _id: string; user_id: number; telegram_chat_id: string; group_name: string; username: string | null;
  group_type: "group" | "supergroup" | "channel"; member_count: number | null;
  connection_status: "verified" | "permission_error" | "disconnected";
  permissions: { forwarding: boolean; source: boolean; target: boolean };
  bot_permissions: { member: boolean; administrator: boolean; can_send: boolean; can_read: boolean };
  is_active: boolean; access_enabled: boolean; priority: number; delay_sec: number;
  created_at: string; updated_at: string; last_synced_at: string | null; last_error: string | null;
  user_removed?: boolean;
};
export type GroupList = { items: GroupRecord[]; total: number; page: number; pages: number; limit: number;
  stats: { groups: number; channels: number; total: number; members: number; sources: number; active: number; inactive: number; verified: number } };

/** A user's requested state cannot override the Owner's access switch. */
export function groupAvailable(g: Pick<GroupRecord, "is_active" | "access_enabled" | "connection_status" | "permissions">) {
  return g.is_active && g.access_enabled && g.connection_status === "verified" && g.permissions.forwarding;
}
export function groupScope(actor: { tgId: number; isOwner: boolean }, userId?: number) {
  if (!actor.isOwner && userId !== undefined && userId !== actor.tgId) throw new Error("Cannot access another user's groups");
  return actor.isOwner ? (userId === undefined ? {} : { user_id: userId }) : { user_id: actor.tgId };
}
export function botCapabilities(chatType: string, member: { status: string; is_member?: boolean; can_send_messages?: boolean; can_post_messages?: boolean }, chatPermissions?: { can_send_messages?: boolean }) {
  const admin = member.status === "administrator" || member.status === "creator";
  const joined = admin || member.status === "member" || (member.status === "restricted" && member.is_member === true);
  const canSend = joined && (chatType === "channel" ? member.status === "creator" || (admin && member.can_post_messages === true) : admin || (member.status === "restricted" ? member.can_send_messages === true : chatPermissions?.can_send_messages === true));
  return { member: joined, administrator: admin, can_send: canSend, can_read: joined };
}