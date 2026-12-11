import { useSyncExternalStore } from "react";
import { z } from "zod";
import { forwardingGroups, sourceGroups, getManagedGroups, type ManagedGroup } from "./group-store";

export const forwardingSettingsSchema = z.object({
  speed: z.number().positive().max(30), delay: z.number().int().min(1).max(86400),
  messageLimit: z.number().int().min(1).max(100000), groupLimit: z.number().int().min(1).max(10000),
  accountLimit: z.number().int().min(1).max(100), autoForward: z.boolean(),
  media: z.boolean(), skipDuplicates: z.boolean(), autoRetry: z.boolean(),
  maxRetries: z.number().int().min(0).max(10), stopOnError: z.boolean(),
});
export type ForwardingSettings = z.infer<typeof forwardingSettingsSchema>;
export type TaskStatus = "Running" | "Paused" | "Queued" | "Completed" | "Failed" | "Stopped" | "FloodWait";
export type TaskAction = "Pause" | "Resume" | "Stop" | "Retry";
const taskSchema = z.object({
  name: z.string().trim().min(1).max(80), sourceId: z.string().min(1),
  targetIds: z.array(z.string()).min(1).refine(v => new Set(v).size === v.length, "Duplicate target groups"),
  messageType: z.enum(["Recent messages", "Custom message"]), message: z.string().trim().max(4096),
  messageLimit: z.number().int().min(1).max(100000), delay: z.number().int().min(1).max(86400),
  accountLimit: z.number().int().min(1).max(100), media: z.boolean(), automatic: z.boolean(),
}).refine(v => v.messageType !== "Custom message" || v.message.length > 0, "Enter a custom message");
export type TaskDraft = z.infer<typeof taskSchema>;
export type ForwardTask = TaskDraft & {
  id: string; status: TaskStatus; progress: number; processed: number;
  createdAt: string; retryAt: number; retries: number; error: string;
};
export type ForwardLog = { id: number; taskId: string; taskName: string; time: string; event: string; level: "Info" | "Error" | "Warning" };
const defaults: ForwardingSettings = { speed: 1, delay: 5, messageLimit: 1000, groupLimit: 50, accountLimit: 10, autoForward: false, media: true, skipDuplicates: true, autoRetry: true, maxRetries: 3, stopOnError: true };

// Provider limits are supplied by the real service later, never assumed to be a universal Telegram rate.
export function nextAllowedAt(now: number, lastSentAt: number, requestedSpeed: number, apiIntervalMs: number, delaySeconds: number, floodWaitUntil: number) {
  if (![now, lastSentAt, requestedSpeed, apiIntervalMs, delaySeconds, floodWaitUntil].every(Number.isFinite) || requestedSpeed <= 0 || apiIntervalMs < 0 || delaySeconds < 0) throw new Error("Invalid timing values");
  return Math.max(now, floodWaitUntil, lastSentAt + Math.max(1000 / requestedSpeed, apiIntervalMs, delaySeconds * 1000));
}
export function validateTask(input: TaskDraft, groups: ManagedGroup[], settings: ForwardingSettings) {
  const task = taskSchema.parse(input);
  const allowed = forwardingGroups(groups);
  if (!sourceGroups(groups).some(g => g.id === task.sourceId)) throw new Error("Select an enabled forwarding source");
  if (task.targetIds.some(id => !allowed.some(g => g.id === id) || id === task.sourceId)) throw new Error("Target unavailable or identical to source");
  if (task.targetIds.length > settings.groupLimit) throw new Error(`Group limit is ${settings.groupLimit}`);
  if (task.messageLimit > settings.messageLimit) throw new Error(`Message limit is ${settings.messageLimit}`);
  if (task.accountLimit > settings.accountLimit) throw new Error(`Account limit is ${settings.accountLimit}`);
  if (task.delay < settings.delay) throw new Error(`Minimum delay is ${settings.delay} seconds`);
  if (task.media && !settings.media) throw new Error("Media forwarding is disabled globally");
  if (task.automatic && !settings.autoForward) throw new Error("Auto Forward is disabled globally");
  return task;
}
export function availableActions(task: ForwardTask): TaskAction[] {
  if (task.status === "Running") return ["Pause", "Stop"];
  if (["Paused", "Queued", "FloodWait"].includes(task.status)) return ["Resume", "Stop"];
  if (task.status === "Failed") return ["Retry", "Stop"];
  return [];
}
export function transitionTask(task: ForwardTask, action: TaskAction, now: number, settings: ForwardingSettings) {
  if (!availableActions(task).includes(action)) throw new Error("This task action is unavailable");
  if ((action === "Resume" || action === "Retry") && now < task.retryAt) throw new Error("FloodWait active: wait until the provider retry time");
  if (action === "Retry" && task.retries >= settings.maxRetries) throw new Error("Retry limit reached");
  return { ...task, status: (action === "Pause" ? "Paused" : action === "Stop" ? "Stopped" : action === "Retry" ? "Queued" : "Running") as TaskStatus, retries: task.retries + (action === "Retry" ? 1 : 0), error: action === "Retry" ? "" : task.error };
}
function sampleTask(id: number, name: string, status: TaskStatus, progress: number): ForwardTask {
  const groups = forwardingGroups(getManagedGroups());
  const source = groups.find(g => g.source);
  const targets = groups.filter(g => g.id !== source?.id).slice(0, 3);
  return { id: `FW-${id}`, name, sourceId: source?.id ?? "", targetIds: targets.map(g => g.id), messageType: "Recent messages", message: "", messageLimit: 100, delay: 5, accountLimit: 2, media: true, automatic: false, status, progress, processed: progress, createdAt: "2026-12-01T08:00:00Z", retryAt: 0, retries: 0, error: status === "Failed" ? "Sample: target permission denied" : "" };
}
const initial: { settings: ForwardingSettings; tasks: ForwardTask[]; logs: ForwardLog[] } = {
  settings: defaults,
  tasks: [sampleTask(1, "Offer Forward", "Running", 85), sampleTask(2, "News Update", "Completed", 100), sampleTask(3, "Promo Message", "Running", 42), sampleTask(4, "Daily Update", "Queued", 0), sampleTask(5, "Bulk Forward", "Paused", 67), sampleTask(6, "Media Bulletin", "Failed", 20)],
  logs: [{ id: 1, taskId: "FW-6", taskName: "Media Bulletin", time: "2026-12-01T08:05:00Z", event: "Sample error: target permission denied", level: "Error" as const }],
};
let state = initial;
const listeners = new Set<() => void>();
function publish(next: typeof state) { state = next; listeners.forEach(fn => fn()); }
export function useForwardingDemo() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => initial); }
export function getForwardingDemo() { return state; }
function log(task: ForwardTask, event: string, level: ForwardLog["level"] = "Info"): ForwardLog { return { id: state.logs.length + 1, taskId: task.id, taskName: task.name, time: new Date().toISOString(), event, level }; }
export function createDemoTask(input: TaskDraft) {
  const data = validateTask(input, getManagedGroups(), state.settings);
  const task: ForwardTask = { ...data, id: `FW-${state.tasks.length + 1}`, status: "Queued", progress: 0, processed: 0, createdAt: new Date().toISOString(), retryAt: 0, retries: 0, error: "" };
  publish({ ...state, tasks: [...state.tasks, task], logs: [...state.logs, log(task, "Sample task created — no messages sent")] }); return task;
}
export function controlDemoTask(id: string, action: TaskAction) {
  const task = state.tasks.find(t => t.id === id);
  if (!task) throw new Error("Task not found");
  if (action === "Resume" || action === "Retry") validateTask(task, getManagedGroups(), state.settings);
  const next = transitionTask(task, action, Date.now(), state.settings);
  publish({ ...state, tasks: state.tasks.map(t => t.id === id ? next : t), logs: [...state.logs, log(next, `${action} applied to sample task`)] });
}
export function saveForwardingSettings(input: ForwardingSettings) {
  const settings = forwardingSettingsSchema.parse(input);
  // Changes never silently restart work; switching automatic/media forwarding off pauses affected sample tasks.
  const tasks = state.tasks.map(t => t.status === "Running" && ((t.automatic && !settings.autoForward) || (t.media && !settings.media)) ? { ...t, status: "Paused" as const } : t);
  publish({ ...state, settings, tasks });
}
export function resetForwardingDemo() { publish(initial); }