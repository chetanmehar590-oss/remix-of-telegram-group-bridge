export const BROADCAST_INTERVAL_MS: number;
export const MAX_ATTEMPTS: number;
export function botEligible(user: Record<string, unknown> | null | undefined): boolean;
export function recoverRecipient(status: string): string;
export function deliveryOutcome(result: unknown, attempts: number): { status: string; retryable: boolean; waitMs: number; error: string };
export function scheduleInstant(local: string, timezone: string): string;
export function localSchedule(iso: string, timezone: string): string;
export function nextOccurrence(iso: string, timezone: string, repeat: string, now: number): string;

export function broadcastEligibleFilter(): Record<string, unknown>;
export function broadcastAudienceFilter(draft: { audience: string; selectedIds: string[] }, now?: Date): Record<string, unknown>;
