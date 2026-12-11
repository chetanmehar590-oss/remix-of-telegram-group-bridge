import { test } from 'node:test';
import assert from 'node:assert/strict';
import { providerFailure, telegramReason } from './forwarding-core.mjs';
const settings = { autoRetry: true, maxRetries: 3, stopOnError: false };
test('each failed group keeps the exact Telegram error code with a plain explanation', () => {
  assert.equal(telegramReason('CHAT_WRITE_FORBIDDEN'), 'This account cannot write in this group (CHAT_WRITE_FORBIDDEN)');
  assert.equal(telegramReason('SOMETHING_NEW'), 'Telegram rejected the message (SOMETHING_NEW)');
  assert.equal(telegramReason('free text with secrets'), 'Telegram forwarding attempt failed');
  const out = providerFailure({ errorMessage: 'CHAT_WRITE_FORBIDDEN' }, true, 1, settings);
  assert.equal(out.status, 'failed'); assert.equal(out.retryable, false); assert.match(out.message, /CHAT_WRITE_FORBIDDEN/);
});
test('FloodWait is waited out, never bypassed, and an uncertain submission is never resent', () => {
  assert.deepEqual(providerFailure({ seconds: 42 }, false, 1, settings).waitMs, 42000);
  assert.equal(providerFailure({ errorMessage: 'TIMEOUT' }, true, 1, settings).status, 'unknown');
});
