import { z } from 'zod';
const id = z.string().regex(/^[a-f\d]{24}$/i);
export const forwardingSettingsSchema = z.object({
 enabled: z.boolean().default(false), speed: z.number().finite().min(0.001).max(1).default(0.2), delay: z.number().int().min(1).max(86400).default(5), maxDelay: z.number().int().min(1).max(86400).default(86400),
 messageLimit: z.number().int().min(1).max(100).default(100), groupLimit: z.number().int().min(1).max(1000).default(50), accountLimit: z.literal(1).default(1),
 autoForward: z.boolean().default(false), media: z.boolean().default(true), skipDuplicates: z.literal(true).default(true), autoRetry: z.boolean().default(true), maxRetries: z.number().int().min(0).max(10).default(3), stopOnError: z.boolean().default(true),
}).strict().refine(v => v.maxDelay >= v.delay, 'Maximum delay must not be below the minimum delay');
export const safeForwardingDefaults = forwardingSettingsSchema.parse({});
export type ForwardingSettings = z.infer<typeof forwardingSettingsSchema>;
export const forwardingPrefs = z.object({ delay: z.number().int().min(1).max(86400).default(5), asCopy: z.boolean().default(false), media: z.boolean().default(true), stopOnError: z.boolean().default(true), randomDelay: z.boolean().default(false) }).strict();
export const forwardCreate = z.object({ name: z.string().trim().min(1).max(80), user_id: z.number().int().positive().safe().optional(), sourceId: id.or(z.literal('')).default(''), targetIds: z.array(id).min(1).max(1000).refine(v => new Set(v).size === v.length, 'Duplicate targets'), accountId: id,
 messageType: z.enum(['Recent messages', 'Custom message']).default('Recent messages'), message: z.string().trim().max(4096).default(''), messageIds: z.array(z.number().int().positive().max(2147483647)).max(100).default([]), messageLimit: z.number().int().min(1).max(100).default(10),
 delay: z.number().int().min(1).max(86400).default(5), media: z.boolean().default(true), asCopy: z.boolean().default(false), randomDelay: z.boolean().default(false), repeat: z.boolean().default(false), repeatEverySec: z.number().int().min(3).max(3600).default(5), automatic: z.boolean().default(false), intervalSec: z.number().int().min(60).max(86400).default(300),
 runAt: z.string().datetime().optional(), start: z.boolean().default(false), idempotencyKey: z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/),
}).strict().superRefine((v, ctx) => {
 if (v.messageType !== 'Custom message' && !v.sourceId) ctx.addIssue({ code: 'custom', path: ['sourceId'], message: 'Select a source group' });
 if (v.sourceId && v.targetIds.includes(v.sourceId)) ctx.addIssue({ code: 'custom', path: ['targetIds'], message: 'Source cannot be a target' });
 if (v.messageType === 'Custom message' && !v.message) ctx.addIssue({ code: 'custom', path: ['message'], message: 'Enter a text message' });
 if (v.repeat && (v.messageType !== 'Custom message' || v.automatic || v.sourceId)) ctx.addIssue({ code: 'custom', path: ['repeat'], message: 'Repeat works only for a written text message' });
 if (v.automatic && v.messageType === 'Custom message') ctx.addIssue({ code: 'custom', path: ['automatic'], message: 'Automatic forwarding watches new source messages only' });
 if (new Set(v.messageIds).size !== v.messageIds.length) ctx.addIssue({ code: 'custom', path: ['messageIds'], message: 'Duplicate message IDs' });
 if (v.messageIds.length > v.messageLimit) ctx.addIssue({ code: 'custom', path: ['messageIds'], message: 'Explicit message IDs exceed the task message limit' });
});
export type ForwardCreate = z.infer<typeof forwardCreate>;
export const taskStatuses = ['draft', 'scheduled', 'queued', 'running', 'paused', 'stopped', 'cancelled', 'completed', 'failed'] as const;
export type TaskStatus = typeof taskStatuses[number];
export const forwardAction = z.object({ action: z.enum(['start', 'pause', 'resume', 'stop', 'cancel', 'retry']) }).strict();
export type TaskAction = z.infer<typeof forwardAction>['action'];
export function nextTaskStatus(status: string, action: TaskAction): TaskStatus {
 const allowed: Record<TaskAction, string[]> = { start: ['draft'], pause: ['scheduled', 'queued', 'running'], resume: ['paused'], stop: ['draft', 'scheduled', 'queued', 'running', 'paused', 'failed'], cancel: ['draft', 'scheduled', 'queued', 'running', 'paused', 'failed'], retry: ['failed', 'paused'] };
 if (!allowed[action].includes(status)) throw new Error(`${action} is not allowed for ${status} tasks`);
 return action === 'pause' ? 'paused' : action === 'stop' ? 'stopped' : action === 'cancel' ? 'cancelled' : 'queued';
}
export function allowedTaskActions(status: string) { return (['start','pause','resume','stop','cancel','retry'] as TaskAction[]).filter(action => { try { nextTaskStatus(status, action); return true; } catch { return false; } }); }
export function effectiveDelayMs(taskDelay: number, settings: ForwardingSettings, accountInterval: number, groupDelay = 0, providerWaitUntil = 0, lastSentAt = 0, now = Date.now()) {
 return Math.max(now, providerWaitUntil, lastSentAt + Math.max(1000, taskDelay * 1000, settings.delay * 1000, 1000 / settings.speed, accountInterval, groupDelay * 1000));
}
export function forwardScope(actor: { tgId: number; isOwner: boolean }) { return actor.isOwner ? {} : { ownerTelegramId: actor.tgId }; }
export function publicTask(t: Record<string, unknown>, counters: Record<string, number> = {}) {
 const sent = counters['sent'] ?? 0, failed = counters['failed'] ?? 0, skipped = counters['skipped'] ?? 0, unknown = counters['unknown'] ?? 0, total = Object.values(counters).reduce((a,b) => a+b,0);
 return { id: String(t['_id']), name: String(t['name'] ?? 'Legacy task'), ownerTelegramId: Number(t['ownerTelegramId']), sourceId: String(t['sourceId'] ?? ''), targetIds: Array.isArray(t['targetIds']) ? t['targetIds'] as string[] : [], sourceChatId: String(t['sourceChatId'] ?? ''), targetChatIds: Array.isArray(t['targetChatIds']) ? t['targetChatIds'] as string[] : [], accountId: String((t['accountIds'] as string[] | undefined)?.[0] ?? ''),
 status: String(t['status']), messageType: String(t['messageType'] ?? 'Recent messages'), message: String(t['customText'] ?? ''), messageLimit: Number(t['messageLimit'] ?? 0), delay: Number(t['delaySec'] ?? 0), media: t['includeMedia'] === true, asCopy: t['asCopy'] === true, automatic: t['automatic'] === true, repeat: t['repeat'] === true, repeatEverySec: Number(t['repeatEverySec'] ?? 0), runAt: t['runAt'] ?? null, createdAt: t['createdAt'] ?? null, updatedAt: t['updatedAt'] ?? null, nextAttemptAt: t['nextAttemptAt'] ?? null,
 error: String(t['lastError'] ?? ''), retries: Number(t['retryCount'] ?? 0), schemaVersion: Number(t['schemaVersion'] ?? 0), sent, failed, unknown, skipped, total, progress: total ? Math.floor((sent+failed+skipped)*100/total) : 0, prepared: t['prepared'] === true };
}
export type ForwardTaskDTO = ReturnType<typeof publicTask>;
