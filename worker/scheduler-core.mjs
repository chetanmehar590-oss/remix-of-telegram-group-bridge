// Scheduler rules shared by the web API (TypeScript imports this file) and the Koyeb worker. No MongoDB imports: safe for browsers.
import { Temporal } from '@js-temporal/polyfill';

export const SCHEDULE_MODES = ['once', 'daily', 'weekly', 'monthly', 'interval'];
export const TASK_ACTIONS = ['forward', 'group_message', 'broadcast', 'notification', 'content'];
export const USER_ACTIONS = ['forward', 'group_message'];
export const TASK_STATUSES = ['pending', 'running', 'paused', 'completed', 'failed', 'cancelled'];
export const RULE_TRIGGERS = ['new_user', 'plan_expiring', 'inactive_users'];

/** Local wall time in a timezone → UTC Date. Rejects times that do not exist (DST gaps). */
export function localToDate(local, timezone) {
  return new Date(Temporal.PlainDateTime.from(local).toZonedDateTime(timezone, { disambiguation: 'reject' }).toInstant().epochMilliseconds);
}
export function validTimezone(tz) { try { Temporal.Now.instant().toZonedDateTimeISO(tz); return true; } catch { return false; } }

/** Next occurrence strictly after `after`, stepping from the previous run in the task's own timezone (keeps wall-clock time across DST). */
export function nextOccurrence(schedule, prev, after) {
  if (schedule.mode === 'once') return null;
  let d = Temporal.Instant.fromEpochMilliseconds(prev.getTime()).toZonedDateTimeISO(schedule.timezone);
  const bound = after.getTime();
  for (let i = 0; i < 100000; i++) {
    d = schedule.mode === 'monthly' ? d.add({ months: 1 }) : schedule.mode === 'weekly' ? d.add({ days: 7 }) : schedule.mode === 'daily' ? d.add({ days: 1 }) : d.add({ minutes: schedule.intervalMinutes });
    if (d.epochMilliseconds > bound) break;
  }
  const next = new Date(d.epochMilliseconds);
  if (schedule.expiresLocal && next.getTime() > localToDate(schedule.expiresLocal, schedule.timezone).getTime()) return null;
  return next;
}
/** First run: the start time, or the next occurrence after now when the start already passed (recurring only). */
export function firstRun(schedule, now) {
  const start = localToDate(schedule.startLocal, schedule.timezone);
  if (start.getTime() > now.getTime()) return start;
  if (schedule.mode === 'once') return start.getTime() > now.getTime() - 60000 ? now : null;
  return nextOccurrence(schedule, start, now);
}
export function retryDelayMs(baseSec, attempt) { return Math.min(baseSec * 1000 * 2 ** Math.max(0, attempt - 1), 6 * 3600 * 1000); }

/** Errors that will not fix themselves (missing source, limits, disabled features) are not retried. */
export class PermanentError extends Error { constructor(message) { super(message); this.permanent = true; } }
export function isTemporary(e) { return !(e && e.permanent); }
