import type { Db } from 'mongodb';
export const NOTIFY_INTERVAL_MS: number;
export function notificationEngine(db: Db, options: { workerId: string; send: (recipient: Record<string, unknown>) => Promise<unknown>; clock?: () => number; stopping?: () => boolean }): {
  tick(): Promise<void>; recover(): Promise<void>; expand(): Promise<boolean>; sendOne(): Promise<boolean>; scanSubscriptions(): Promise<void>; heartbeat(status?: string): Promise<void>;
};
export function telegramNotificationSender(token: string, fetcher?: typeof fetch): (recipient: Record<string, unknown>) => Promise<unknown>;
