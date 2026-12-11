import { describe, expect, it } from 'vitest';
import type { DiscoveredDialog } from './backend/dialog-discovery';
import { unifyGroups, senderFor, groupBlockReason, planSends, effectiveSelection, unifySources } from './forward-targets';

// Test-only catalogue rows; these prove selection rules, not a live Telegram scan.
const row = (id: string, chat: string, account: string, extra: Partial<DiscoveredDialog> = {}): DiscoveredDialog => ({ id, account_id: account, telegram_chat_id: chat, title: `Group ${chat}`, member_count: null, username: null, type: 'supergroup', access_status: 'accessible', send_permission: 'allowed', send_reason: 'Member with permission to send messages', membership: 'member', last_synced_at: null, ...extra });

describe('unified group list across accounts', () => {
  it('merges the same chat seen by two accounts into one row and keeps both accounts', () => {
    const groups = unifyGroups([row('d1', '-1001', 'A'), row('d2', '-1001', 'B'), row('d3', '-1002', 'B')]);
    expect(groups.map(g => g.chatId)).toEqual(['-1001', '-1002']);
    expect(groups[0]?.links.map(l => l.accountId)).toEqual(['A', 'B']);
  });
  it('excludes channels, denied groups and chats the account left', () => {
    const groups = unifyGroups([row('c', '-1', 'A', { type: 'channel' }), row('d', '-2', 'A', { send_permission: 'denied' }), row('l', '-3', 'A', { access_status: 'inaccessible' }), row('g', '-4', 'A', { type: 'group' })]);
    expect(groups.map(g => g.chatId)).toEqual(['-4']);
  });
  it('still offers channels as forwarding sources', () => {
    expect(unifySources([row('c', '-1', 'A', { type: 'channel' })]).map(s => s.chatId)).toEqual(['-1']);
  });
});

describe('account-to-group matching', () => {
  const groups = unifyGroups([row('a1', '-1', 'A', { send_permission: 'unverified', send_reason: 'Telegram did not return group permissions; rescan to verify' }), row('b1', '-1', 'B'), row('a2', '-2', 'A'), row('a3', '-3', 'A', { send_permission: 'unverified', send_reason: 'Not verified' })]);
  it('sends through an account that has verified permission, never one that is unverified', () => {
    expect(senderFor(groups[0]!, ['A', 'B'])?.accountId).toBe('B');
  });
  it('unverified-only groups cannot be selected and show the reason', () => {
    expect(senderFor(groups[2]!, ['A', 'B'])).toBeNull();
    expect(groupBlockReason(groups[2]!, ['A', 'B'])).toBe('Not verified');
  });
  it('a group whose only permitted account is not chosen is not sendable', () => {
    expect(senderFor(groups[0]!, ['A'])).toBeNull();
    expect(groupBlockReason(groups[0]!, ['A'])).toBe('The account that can send here is not selected for forwarding');
  });
  it('splits the selection into one task per sending account with that account’s own dialog IDs', () => {
    const plan = planSends(['-1', '-2', '-3'], groups, ['A', 'B']);
    expect(Object.fromEntries(plan.perAccount)).toEqual({ B: ['b1'], A: ['a2'] });
    expect(plan.unassigned).toEqual(['-3']);
  });
  it('never sends to the source group', () => {
    expect(planSends(['-2'], groups, ['A'], '-2').unassigned).toEqual(['-2']);
  });
  it('keeps selections across refresh only while still sendable', () => {
    expect(effectiveSelection(new Set(['-1', '-2', '-3', '-9']), groups, ['A', 'B'])).toEqual(['-1', '-2']);
  });
});
