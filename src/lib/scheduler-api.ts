// Browser client for Scheduler APIs. Users hit /api/me/scheduler (own tasks), the Owner /api/admin/scheduler.
import { apiFetch } from "@/lib/api-client";
import type { RuleInput, TaskInput } from "@/lib/backend/scheduler";

export type Task = TaskInput & { id: string; sourceName: string; userId: number | null; status: string; nextRunAt: string | null; lastRunAt: string | null; lastError: string | null; lastOutcome: string | null; runs: number; failures: number; retryCount: number; occurrence: number; revision: number; createdAt: string | null };
export type Stats = { total: number; pending: number; running: number; completed: number; failed: number; paused: number; cancelled: number; nextRunAt: string | null; nextTaskName: string | null };
export type Source = { action: string; id: string; name: string };
export type LogRow = { taskId: string; kind: string; occurrence: number | null; outcome: string; message: string; targetType: string | null; targetId: string | null; createdAt: string | null };
export type Rule = RuleInput & { id: string; status: string; nextRunAt: string | null; lastRunAt: string | null; lastError: string | null; runs: number; revision: number };

const base = (owner: boolean) => (owner ? "/api/admin/scheduler" : "/api/me/scheduler");
const json = (method: string, body?: unknown): RequestInit => (body === undefined ? { method } : { method, body: JSON.stringify(body) });
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");
export const listTasksApi = (owner: boolean, f: Record<string, string>) => apiFetch<{ tasks: Task[]; stats: Stats }>(`${base(owner)}/tasks?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`);
export const createTaskApi = (owner: boolean, task: TaskInput, idempotencyKey: string) => apiFetch<Task>(`${base(owner)}/tasks`, json("POST", { task, idempotencyKey }));
export const editTaskApi = (owner: boolean, id: string, task: TaskInput, revision: number) => apiFetch<Task>(`${base(owner)}/tasks/${id}`, json("PUT", { task, revision }));
export const deleteTaskApi = (owner: boolean, id: string) => apiFetch(`${base(owner)}/tasks/${id}`, json("DELETE"));
export const controlTaskApi = (owner: boolean, id: string, action: "pause" | "resume" | "run_now" | "cancel") => apiFetch<Task>(`${base(owner)}/tasks/${id}/control`, json("POST", { action }));
export const duplicateTaskApi = (owner: boolean, id: string) => apiFetch<Task>(`${base(owner)}/tasks/${id}/duplicate`, json("POST", {}));
export const taskLogsApi = (owner: boolean, id: string) => apiFetch<{ logs: LogRow[]; retries: { occurrence: number; attempt: number; error: string; retryAt: string | null }[] }>(`${base(owner)}/tasks/${id}/logs`);
export const sourcesApi = (owner: boolean) => apiFetch<Source[]>(`${base(owner)}/sources`);
export const allLogsApi = () => apiFetch<{ logs: LogRow[] }>("/api/admin/scheduler/logs");
export const rulesApi = () => apiFetch<Rule[]>("/api/admin/scheduler/rules");
export const saveRuleApi = (r: RuleInput, id?: string) => apiFetch<Rule>(id ? `/api/admin/scheduler/rules/${id}` : "/api/admin/scheduler/rules", json(id ? "PUT" : "POST", r));
export const toggleRuleApi = (id: string, enabled: boolean) => apiFetch<Rule>(`/api/admin/scheduler/rules/${id}`, json("PATCH", { enabled }));
export const deleteRuleApi = (id: string) => apiFetch(`/api/admin/scheduler/rules/${id}`, json("DELETE"));
export const fmtWhen = (d: string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const TIMEZONES = ["Asia/Kolkata", "UTC", "Asia/Dubai", "Asia/Karachi", "Asia/Dhaka", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles"];
