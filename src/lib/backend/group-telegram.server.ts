import { HttpError } from "./http.server";
import { botCapabilities, chatReference } from "./groups";

type Chat = { id: number; title: string; username?: string; type: string; permissions?: { can_send_messages?: boolean }; has_protected_content?: boolean };
type Member = { status: string; is_member?: boolean; can_send_messages?: boolean; can_post_messages?: boolean };
export class TelegramGroupError extends HttpError {
  constructor(status: number, message: string, public connection: "permission_error" | "disconnected", public retryAfter = 0) { super(status, message); }
}
export async function telegramGroupCall<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = process.env["TELEGRAM_BOT_TOKEN"];
  if (!token) throw new HttpError(503, "Telegram is not configured (TELEGRAM_BOT_TOKEN missing)");
  let response: Response;
  try { response = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) }); }
  catch { throw new HttpError(502, "Telegram could not be reached; connection was not verified"); }
  const result = await response.json().catch(() => null) as { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } } | null;
  if (!response.ok || !result?.ok || result.result === undefined) {
    const status = result?.error_code ?? response.status;
    const message = result?.description ?? `Telegram request failed (${status})`;
    // Never log the provider URL, which contains a private bot token.
    console.error("Telegram group verification failed", { method, status, message });
    if (status === 429) throw new TelegramGroupError(429, message, "disconnected", result?.parameters?.retry_after ?? 30);
    if (status === 401) throw new HttpError(503, `Telegram credentials rejected: ${message}`);
    throw new TelegramGroupError(status === 403 ? 403 : 422, message, status === 403 ? "permission_error" : "disconnected");
  }
  return result.result;
}

/** Only Telegram evidence supplies chat identity, type, member count and bot access. */
export async function verifyTelegramGroup(reference: string, authorizedUser: number) {
  const chat = await telegramGroupCall<Chat>("getChat", { chat_id: chatReference.parse(reference) });
  if (!["group", "supergroup", "channel"].includes(chat.type) || !Number.isSafeInteger(chat.id) || chat.id >= 0) throw new TelegramGroupError(422, "Only Telegram groups and channels are supported", "disconnected");
  const bot = await telegramGroupCall<{ id: number }>("getMe", {});
  const membership = await telegramGroupCall<Member>("getChatMember", { chat_id: chat.id, user_id: bot.id });
  const capabilities = botCapabilities(chat.type, membership, chat.permissions);
  if (!capabilities.member) throw new TelegramGroupError(403, "The bot is not a member of this chat", "permission_error");
  const owner = await telegramGroupCall<Member>("getChatMember", { chat_id: chat.id, user_id: authorizedUser });
  if (owner.status !== "creator" && owner.status !== "administrator") throw new TelegramGroupError(403, "The assigned user must be a verified administrator of this Telegram chat", "permission_error");
  // Telegram may omit this information; unknown remains null, never a fabricated count.
  let count: number | null = null;
  try { count = await telegramGroupCall<number>("getChatMemberCount", { chat_id: chat.id }); }
  catch (e) { if (!(e instanceof TelegramGroupError) || e.status === 429) throw e; }
  return { telegram_chat_id: String(chat.id), group_name: chat.title, username: chat.username ? `@${chat.username}` : null,
    group_type: chat.type as "group" | "supergroup" | "channel", member_count: count,
    bot_permissions: { ...capabilities, can_read: capabilities.can_read && !chat.has_protected_content }, connection_status: "verified" as const };
}