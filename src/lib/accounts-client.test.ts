import { describe, it, expect } from 'vitest';
import { accountForwardReason, importLabels, type AccountView } from './accounts-client';
import { publicAccount } from './backend/accounts';
describe('account metadata import safety', () => {
 it('imports labels only, leaving identity verification to Telegram', () => { expect(importLabels('label\nPersonal\nWork')).toEqual(['Personal', 'Work']); });
 it('rejects session credentials and claimed Telegram identities', () => { expect(() => importLabels('label,session\nPersonal,secret')).toThrow(); expect(() => importLabels('label,telegram_user_id\nPersonal,123')).toThrow(); });
 it('rejects blank and oversized labels', () => { expect(() => importLabels('label\n'+'x'.repeat(101))).toThrow(); expect(() => importLabels('label\n')).toThrow(); });
});

describe('account forwarding daily limit', () => {
 const record = (daily_limit: number) => publicAccount({ _id: 'b'.repeat(24), user_id: 123, telegram_user_id: 456, enabled: true, forwarding_enabled: true, account_status: 'active', connection_status: 'connected', daily_limit });
 it('marks an Active account with forwarding ON and a positive saved limit eligible', () => {
   expect(accountForwardReason({ record: record(250) } as AccountView)).toBe('');
 });
 it('keeps a zero saved limit ineligible with the Owner action', () => {
   expect(accountForwardReason({ record: record(0) } as AccountView)).toContain('daily sending limit above 0');
 });
});
