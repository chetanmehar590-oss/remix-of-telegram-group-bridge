import { ObjectId } from 'mongodb';
import { requireWorkerAuthorization } from './authorization.mjs';
// Shared persistent-worker group gate. Re-read MongoDB and Telegram before every message.
export function groupFilter(userId, chatId, source = false) {
  return { user_id: userId, telegram_chat_id: chatId, is_active: true, access_enabled: true,
    user_removed: { $ne: true }, connection_status: "verified", [`permissions.${source ? "source" : "forwarding"}`]: true,
    ...(source ? { "bot_permissions.can_read": true } : { "permissions.target": true, "bot_permissions.can_send": true }) };
}
export async function permittedChat(db, tg, userId, chatId, source = false) {
  const user = await db.collection("users").findOne({ telegram_id: userId, account_status: "active" });
  if (!user) return null;
  await requireWorkerAuthorization(db, userId);
  const group = await db.collection("groups").findOne(groupFilter(userId, chatId, source));
  if (!group) return null;
  const bot = await tg("getMe", {});
  if (!bot.ok) throw new Error("Telegram bot identity could not be verified");
  const member = await tg("getChatMember", { chat_id: chatId, user_id: bot.result.id });
  const userMember = await tg("getChatMember", { chat_id: chatId, user_id: userId });
  const chat = await tg("getChat", { chat_id: chatId });
  for (const r of [member, userMember, chat]) {
    if (!r.ok && r.error_code === 429) { const e = new Error("Telegram FloodWait during permission check"); e.retryAfter = r.parameters?.retry_after ?? 30; throw e; }
  }
  // Channels are never forwarding destinations (they may still be sources).
  if (!source && chat.ok && chat.result.type === "channel") return null;
  const joined = member.ok && ["creator", "administrator", "member", "restricted"].includes(member.result.status) && (member.result.status !== "restricted" || member.result.is_member === true);
  const authorized = userMember.ok && ["creator", "administrator"].includes(userMember.result.status);
  const admin = member.ok && ["creator", "administrator"].includes(member.result.status);
  const canSend = joined && chat.ok && (chat.result.type === "channel" ? member.result.status === "creator" || (admin && member.result.can_post_messages === true)
    : admin || (member.result.status === "restricted" ? member.result.can_send_messages === true : chat.result.permissions?.can_send_messages === true));
  const canRead = joined && chat.ok && !chat.result.has_protected_content;
  if (!joined || !authorized || (source ? !canRead : !canSend)) {
    await db.collection("groups").updateOne({ _id: group._id }, { $set: { connection_status: "permission_error", last_error: "Bot membership or user administration is no longer authorized", updated_at: new Date() } });
    return null;
  }
  // Re-read the Owner switch after provider calls, not only when claiming the task.
  return db.collection("groups").findOne(groupFilter(userId, chatId, source));
}
// Catalogue visibility is not provider permission: MTProto checks run again in account-forwarding.
export async function permittedAccountDialog(db, userId, chatId, accountId, source = false) {
  if (!await db.collection('users').findOne({ telegram_id: userId, account_status: 'active' })) return null;
  await requireWorkerAuthorization(db, userId);
  // Own accounts and the exact Owner-saved assignment are allowed; no other user's session is visible.
  const account = await db.collection('telegram_accounts').findOne({ _id: new ObjectId(accountId), $or: [{ user_id: userId, assigned_user_id: { $in: [null, userId] } }, { assigned_user_id: userId, authorized_user_ids: userId }], connection_status: 'connected', enabled: true, owner_enabled: { $ne: false }, forwarding_enabled: true, owner_forwarding_enabled: { $ne: false }, removed_at: { $exists: false } });
  if (!account) return null;
  // Destinations need the scanning account's verified Telegram send right; channels are never destinations.
  const dialog = await db.collection('telegram_account_dialogs').findOne({ account_id: accountId, telegram_chat_id: chatId, access_status: 'accessible', ...(source ? {} : { send_permission: 'allowed', type: { $in: ['group', 'supergroup'] } }) });
  if (!dialog) return null;
  const restriction = await db.collection('groups').findOne({ user_id: userId, telegram_chat_id: chatId });
  if (restriction && (!restriction.is_active || !restriction.access_enabled || restriction.user_removed || !(source ? restriction.permissions?.source : restriction.permissions?.forwarding && restriction.permissions?.target))) return null;
  return { ...dialog, delay_sec: restriction?.delay_sec ?? 0 };
}
