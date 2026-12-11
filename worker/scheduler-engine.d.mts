import type { Db, Collection } from 'mongodb';
export const SCHEDULER_LEASE_MS: number;
export function schedulerEngine(db: Db, options: { workerId: string; clock?: () => number; stopping?: () => boolean }): { tick(): Promise<void>; recover(): Promise<void>; runOne(col: Collection, kind: 'task' | 'rule'): Promise<boolean>; heartbeat(status?: string): Promise<void> };
