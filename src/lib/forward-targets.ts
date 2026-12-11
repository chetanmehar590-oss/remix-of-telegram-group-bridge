// Browser-safe rules for the Mini App's unified group list and account-to-group matching.
// The server and Worker re-check every permission; these rules only decide what the user may pick.
import type { DiscoveredDialog } from './backend/dialog-discovery';

export type GroupAccountLink = { accountId: string; dialogId: string; permission: DiscoveredDialog['send_permission']; reason: string; membership: string };
export type UnifiedGroup = { chatId: string; title: string; type: string; members: number | null; links: GroupAccountLink[] };

const destinationType = (d: DiscoveredDialog) => d.type === 'group' || d.type === 'supergroup';

/** One row per Telegram chat, keeping every account that sees it. Channels and denied rows never appear. */
export function unifyGroups(items: DiscoveredDialog[]): UnifiedGroup[] {
  const byChat = new Map<string, UnifiedGroup>();
  for (const d of items) {
    if (d.access_status !== 'accessible' || !destinationType(d) || d.send_permission === 'denied') continue;
    const group = byChat.get(d.telegram_chat_id) ?? { chatId: d.telegram_chat_id, title: d.title, type: d.type, members: d.member_count, links: [] };
    if (!group.links.some(l => l.accountId === d.account_id)) group.links.push({ accountId: d.account_id, dialogId: d.id, permission: d.send_permission, reason: d.send_reason, membership: d.membership });
    if (group.members == null && d.member_count != null) group.members = d.member_count;
    byChat.set(d.telegram_chat_id, group);
  }
  return [...byChat.values()].sort((a, b) => a.title.localeCompare(b.title) || a.chatId.localeCompare(b.chatId));
}

/** Readable chats usable as a forwarding source (channels included). */
export function unifySources(items: DiscoveredDialog[]) {
  const byChat = new Map<string, { chatId: string; title: string; accountIds: string[] }>();
  for (const d of items) {
    if (d.access_status !== 'accessible') continue;
    const s = byChat.get(d.telegram_chat_id) ?? { chatId: d.telegram_chat_id, title: d.title, accountIds: [] };
    if (!s.accountIds.includes(d.account_id)) s.accountIds.push(d.account_id);
    byChat.set(d.telegram_chat_id, s);
  }
  return [...byChat.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** The account that will send to this group: the first chosen account with Telegram-verified send permission. */
export function senderFor(group: UnifiedGroup, accountOrder: string[]): GroupAccountLink | null {
  for (const id of accountOrder) {
    const link = group.links.find(l => l.accountId === id && l.permission === 'allowed');
    if (link) return link;
  }
  return null;
}

/** Why a group cannot be selected right now, or '' when it can. */
export function groupBlockReason(group: UnifiedGroup, accountOrder: string[]) {
  if (senderFor(group, accountOrder)) return '';
  const verified = group.links.filter(l => l.permission === 'allowed');
  if (verified.length) return 'The account that can send here is not selected for forwarding';
  return group.links[0]?.reason || 'Send permission not verified';
}

/** Split the selection into one task per sending account; groups with no eligible sender are reported, never sent. */
export function planSends(selectedChatIds: Iterable<string>, groups: UnifiedGroup[], accountOrder: string[], sourceChatId = '') {
  const byChat = new Map(groups.map(g => [g.chatId, g]));
  const perAccount = new Map<string, string[]>();
  const unassigned: string[] = [];
  for (const chatId of selectedChatIds) {
    const group = byChat.get(chatId);
    const link = group && chatId !== sourceChatId ? senderFor(group, accountOrder) : null;
    if (!link) { unassigned.push(chatId); continue; }
    perAccount.set(link.accountId, [...(perAccount.get(link.accountId) ?? []), link.dialogId]);
  }
  return { perAccount, unassigned };
}

/** Selection kept across refreshes and filters, limited to groups that are still sendable. */
export function effectiveSelection(selected: Set<string>, groups: UnifiedGroup[], accountOrder: string[]) {
  return groups.filter(g => selected.has(g.chatId) && senderFor(g, accountOrder)).map(g => g.chatId);
}
