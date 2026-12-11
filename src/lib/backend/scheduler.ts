// Browser-safe Scheduler & Automation schemas.
import { z } from "zod";
import { RULE_TRIGGERS, SCHEDULE_MODES, TASK_ACTIONS, TASK_STATUSES, localToDate, validTimezone } from "../../../worker/scheduler-core.mjs";
export { RULE_TRIGGERS, SCHEDULE_MODES, TASK_ACTIONS, TASK_STATUSES };

const local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time");
export const scheduleSchema = z.object({
  mode: z.enum(SCHEDULE_MODES as [string, ...string[]]), startLocal: local, timezone: z.string().min(1).max(64).refine(validTimezone, "Unknown timezone"),
  intervalMinutes: z.number().int().min(15, "Minimum interval is 15 minutes").max(43200).optional(), expiresLocal: local.nullable().optional(),
}).superRefine((s, ctx) => {
  if (s.mode === "interval" && !s.intervalMinutes) ctx.addIssue({ code: "custom", path: ["intervalMinutes"], message: "Choose a repeat interval" });
  try { localToDate(s.startLocal, s.timezone); } catch { ctx.addIssue({ code: "custom", path: ["startLocal"], message: "That time does not exist in this timezone" }); return; }
  if (s.expiresLocal) { try { if (localToDate(s.expiresLocal, s.timezone) <= localToDate(s.startLocal, s.timezone)) ctx.addIssue({ code: "custom", path: ["expiresLocal"], message: "Expiry must be after the start" }); } catch { ctx.addIssue({ code: "custom", path: ["expiresLocal"], message: "Invalid expiry time" }); } }
});
export const failureSchema = { maxRetries: z.number().int().min(0).max(5), retryDelaySec: z.number().int().min(30).max(3600), failureAction: z.enum(["fail", "pause", "skip"]) };
export const taskSchema = z.object({
  name: z.string().trim().min(2, "Task name is required").max(80), action: z.enum(TASK_ACTIONS as [string, ...string[]]),
  sourceId: z.string().trim().min(1, "Choose what to send").max(64), audience: z.string().max(40).optional(),
  schedule: scheduleSchema, enabled: z.boolean(), ...failureSchema,
}).superRefine((t, ctx) => { if (t.action !== "content" && !/^[a-f0-9]{24}$/.test(t.sourceId)) ctx.addIssue({ code: "custom", path: ["sourceId"], message: "Choose a valid source" }); });
export type TaskInput = z.infer<typeof taskSchema>;
export const ruleSchema = z.object({
  name: z.string().trim().min(2).max(80), trigger: z.enum(RULE_TRIGGERS as [string, ...string[]]), days: z.number().int().min(1).max(365),
  title: z.string().trim().min(2).max(120), message: z.string().trim().min(2).max(4096), notificationType: z.enum(["General", "Subscription", "Account", "Important"]),
  repeatCondition: z.enum(["once_per_user", "every_run"]), schedule: scheduleSchema, enabled: z.boolean(), ...failureSchema,
});
export type RuleInput = z.infer<typeof ruleSchema>;
export const ACTION_LABEL: Record<string, string> = { forward: "Message Forwarding", group_message: "Group Message", broadcast: "Broadcast", notification: "Notification", content: "Content Delivery" };
export const MODE_LABEL: Record<string, string> = { once: "One-time", daily: "Daily", weekly: "Weekly", monthly: "Monthly", interval: "Repeat interval" };
export const STATUS_LABEL: Record<string, string> = { pending: "Pending", running: "Running", paused: "Paused", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };
export const TRIGGER_LABEL: Record<string, string> = { new_user: "New user registered", plan_expiring: "Plan expiring soon", inactive_users: "User inactive" };
