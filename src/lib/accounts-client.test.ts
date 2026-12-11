import { describe, it, expect } from 'vitest';
import { importLabels } from './accounts-client';
describe('account metadata import safety', () => {
 it('imports labels only, leaving identity verification to Telegram', () => { expect(importLabels('label\nPersonal\nWork')).toEqual(['Personal', 'Work']); });
 it('rejects session credentials and claimed Telegram identities', () => { expect(() => importLabels('label,session\nPersonal,secret')).toThrow(); expect(() => importLabels('label,telegram_user_id\nPersonal,123')).toThrow(); });
 it('rejects blank and oversized labels', () => { expect(() => importLabels('label\n'+'x'.repeat(101))).toThrow(); expect(() => importLabels('label\n')).toThrow(); });
});
