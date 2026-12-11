export const DEFAULT_RETENTION: Record<string, number>;
export function purgeLogs(db: unknown, now?: Date): Promise<Record<string, number>>;
