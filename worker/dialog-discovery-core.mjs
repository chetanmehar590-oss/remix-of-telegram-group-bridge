// Browser-safe constants and pure rules. No Telegram requests or credentials here.
export const DISCOVERY_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const DISCOVERY_PAGE_SIZE = 100;
export const discoveryEligible = a => Boolean(a && !a.removed_at && a.connection_status === 'connected' && a.account_status === 'active' && a.enabled === true && a.owner_enabled !== false && a.encrypted_session_reference);
export function discoveryError(error, attempts = 0) {
  const code = String(error?.errorMessage ?? error?.message ?? '');
  const flood = Number(error?.seconds ?? /^FLOOD_WAIT_(\d+)$/.exec(code)?.[1]);
  if (Number.isFinite(flood) && flood > 0) return { retry: true, delay: flood * 1000, message: `Telegram FLOOD_WAIT: retry in ${flood} seconds`, flood: true };
  const network = /TIMEOUT|TIMEDOUT|ECONN|ENET|EAI_AGAIN|disconnected|Connection|RPC timed out|Request was unsuccessful|TELEGRAM_CONNECT_FAILED/i.test(code);
  return { retry: network && attempts < 5, delay: Math.min(300000, 5000 * 2 ** attempts), message: /^[A-Z][A-Z0-9_]{2,80}$/.test(code) ? `Telegram error ${code}` : network ? 'Telegram network error; discovery will retry' : 'Dialog discovery failed; retry sync or reconnect', flood: false };
}
export function discoveryChat(entity, chatId) {
  if (!entity || !['Chat', 'ChatForbidden', 'Channel', 'ChannelForbidden'].includes(entity.className)) return null;
  const inaccessible = entity.className.endsWith('Forbidden') || entity.left === true || entity.deactivated === true;
  return { telegram_chat_id: chatId, title: String(entity.title ?? chatId), username: entity.username ?? null,
    type: entity.className.startsWith('Chat') ? 'group' : entity.megagroup || entity.gigagroup ? 'supergroup' : 'channel',
    access_status: inaccessible ? 'inaccessible' : 'accessible', member_count: entity.participantsCount ?? null };
}