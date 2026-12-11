import { describe, it, expect } from 'vitest';
import { forwardCreate } from './forwarding';
const base = { name: 'x', targetIds: ['a'.repeat(24), 'b'.repeat(24)], accountId: 'c'.repeat(24), idempotencyKey: 'key12345' };
describe('source group requirement', () => {
  it('text message to many groups needs no source group', () => {
    expect(forwardCreate.safeParse({ ...base, messageType: 'Custom message', message: 'hi' }).success).toBe(true);
  });
  it('forwarding existing messages still needs a source group', () => {
    expect(forwardCreate.safeParse({ ...base, messageType: 'Recent messages' }).success).toBe(false);
  });
});
