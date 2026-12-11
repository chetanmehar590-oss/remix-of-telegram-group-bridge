// Pure queue rules, shared by the persistent worker and its contract tests.
export const terminalJobs = new Set(['sent', 'failed', 'skipped', 'unknown', 'cancelled']);
export function jobKey(taskId, targetChatId, sourceMessageKey) { return `${taskId}:${targetChatId}:${sourceMessageKey}`; }
export function recoveryState(status) { return status === 'sending' ? 'unknown' : status === 'claimed' ? 'queued' : status; }
export function providerFailure(error, submitted, attempts, settings) {
 const wait = Number(error?.seconds ?? error?.retryAfter ?? 0);
 if (wait > 0) return { status: 'retry', retryable: true, waitMs: wait * 1000, message: `Telegram FloodWait: ${wait} seconds` };
 const message = error?.errorMessage ?? error?.message ?? '';
 if (/AUTH_KEY|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(message)) return { status: 'failed', retryable: false, pause: true, message: 'Telegram account authentication failed' };
 const rejected = /CHAT_|CHANNEL_|USER_NOT_PARTICIPANT|MESSAGE_ID_INVALID|MESSAGE_EMPTY|MEDIA_|SEND_AS_PEER_INVALID/.test(error?.errorMessage ?? '');
 if (submitted && !rejected && !error?.permissionError) return { status: 'unknown', retryable: false, pause: true, message: 'Telegram result is uncertain; no automatic resend' };
 const retryable = !submitted && !error?.permissionError && !/CHAT_|CHANNEL_|USER_NOT_PARTICIPANT|MESSAGE_ID_INVALID/.test(message);
 const retry = retryable && settings.autoRetry && attempts <= settings.maxRetries;
 return { status: retry ? 'retry' : 'failed', retryable, pause: settings.stopOnError && !retry, waitMs: retry ? Math.min(60000, 1000 * 2 ** attempts) : 0, message: error?.permissionError ? String(error.message) : 'Telegram forwarding attempt failed' };
}
export function nextSendTime({ now, taskDelay, minDelay, speed, accountInterval, groupDelay, lastAttemptAt = 0, floodUntil = 0 }) {
 if (![now, taskDelay, minDelay, speed, accountInterval, groupDelay, lastAttemptAt, floodUntil].every(Number.isFinite) || speed <= 0) throw new Error('Invalid forwarding timing');
 return Math.max(now, floodUntil, lastAttemptAt + Math.max(1000, taskDelay * 1000, minDelay * 1000, 1000 / speed, accountInterval, groupDelay * 1000));
}
export function acknowledgementIds(result, randomId) {
 if (result?.className === 'UpdateShortSentMessage' && Number.isInteger(result.id) && result.id > 0) return [result.id];
 const ids = [];
 for (const update of result?.updates ?? []) {
  if (update.className === 'UpdateMessageID' && String(update.randomId) === String(randomId) && update.id > 0) ids.push(update.id);
 }
 return [...new Set(ids)];
}
