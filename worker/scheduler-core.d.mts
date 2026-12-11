export const SCHEDULE_MODES: string[]; export const TASK_ACTIONS: string[]; export const USER_ACTIONS: string[]; export const TASK_STATUSES: string[]; export const RULE_TRIGGERS: string[];
export type ScheduleSpec = { mode: string; startLocal: string; timezone: string; intervalMinutes?: number | undefined; expiresLocal?: string | null | undefined };
export function localToDate(local: string, timezone: string): Date;
export function validTimezone(tz: string): boolean;
export function nextOccurrence(schedule: ScheduleSpec, prev: Date, after: Date): Date | null;
export function firstRun(schedule: ScheduleSpec, now: Date): Date | null;
export function retryDelayMs(baseSec: number, attempt: number): number;
export class PermanentError extends Error { permanent: true; }
export function isTemporary(e: unknown): boolean;
