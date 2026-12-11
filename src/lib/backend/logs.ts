// Pure Step 16 Logs & Reports rules (browser-safe, tested): query parsing, sanitizing and CSV.
import { z } from "zod";

export const LOG_KINDS = ["activity", "forwarding", "broadcasts", "scheduler", "retries", "security", "api_errors", "worker_errors", "transactions"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export const LOG_KIND_LABELS: Record<LogKind, string> = { activity: "User Activity", forwarding: "Forwarding", broadcasts: "Broadcasts", scheduler: "Scheduler", retries: "Scheduler Retries", security: "Security", api_errors: "API Errors", worker_errors: "Worker Errors", transactions: "Financial Transactions" };

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const logQuerySchema = z.object({
  kind: z.enum(LOG_KINDS).default("activity"),
  q: z.string().trim().max(64).optional(),
  type: z.string().trim().max(64).optional(),
  status: z.string().trim().max(32).optional(),
  outcome: z.enum(["success", "failure"]).optional(),
  from: dateStr.optional(), to: dateStr.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  size: z.coerce.number().int().min(5).max(100).default(25),
  dir: z.enum(["asc", "desc"]).default("desc"),
});
export type LogQuery = z.infer<typeof logQuerySchema>;
export function parseLogQuery(params: URLSearchParams | Record<string, string>): LogQuery {
  const raw = Object.fromEntries(params instanceof URLSearchParams ? params : Object.entries(params));
  for (const k of Object.keys(raw)) if (raw[k] === "") delete raw[k];
  return logQuerySchema.parse(raw);
}

/** Date range in UTC; `to` is inclusive of the whole day. */
export function dateRange(q: Pick<LogQuery, "from" | "to">) {
  const r: Record<string, Date> = {};
  if (q.from) r["$gte"] = new Date(`${q.from}T00:00:00.000Z`);
  if (q.to) r["$lt"] = new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 86400_000);
  if (r["$gte"] && r["$lt"] && r["$gte"] >= r["$lt"]) throw new Error("From date must be before To date");
  return Object.keys(r).length ? r : null;
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SENSITIVE = /(token|secret|password|passwd|session|cookie|authorization|init_?data|hash|api_?key|private|otp|encrypted|credential|mongo_?uri)/i;
/** Removes credential-like keys and token-shaped values before logs leave the server. */
export function sanitize(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === "string") return v.replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[redacted]").replace(/mongodb(\+srv)?:\/\/\S+/gi, "[redacted]").slice(0, 500);
  if (typeof v !== "object") return v;
  if (v instanceof Date) return v.toISOString();
  if (depth > 3) return "[…]";
  if (Array.isArray(v)) return v.slice(0, 20).map(x => sanitize(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = SENSITIVE.test(k) ? "[redacted]" : sanitize(x, depth + 1);
  return out;
}

const cell = (v: unknown) => { const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
export function toCsv(columns: string[], rows: Record<string, unknown>[]) { return [columns.map(cell).join(","), ...rows.map(r => columns.map(c => cell(r[c])).join(","))].join("\n"); }
