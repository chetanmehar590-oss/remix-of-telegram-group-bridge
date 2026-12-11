// Step 16 Logs & Reports: Owner-only reads over the real log collections (activity, forwarding, broadcasts,
// scheduler, security, errors, transactions), summary counts, CSV exports and retention.
import type { Db, Document } from "mongodb";
import { HttpError } from "./http.server";
import { dateRange, escapeRegex, sanitize, toCsv, type LogKind, type LogQuery } from "./logs";

type Spec = { col: string; date: string; user: string; type?: string; status?: string; success?: string[]; failure?: string[]; columns: string[]; row: (d: Document) => Record<string, unknown> };
const iso = (v: unknown) => v ? new Date(v as Date).toISOString() : null;
const num = (v: unknown) => Number(v ?? 0) || 0;

export const SPECS: Record<LogKind, Spec> = {
  activity: { col: "activity_logs", date: "createdAt", user: "telegramId", type: "action", columns: ["time", "telegram_id", "action", "details"],
    row: d => ({ time: iso(d["createdAt"]), telegram_id: d["telegramId"] ?? null, action: d["action"], details: sanitize(d["meta"] ?? {}) }) },
  forwarding: { col: "forwarding_logs", date: "createdAt", user: "ownerTelegramId", type: "action", status: "status", success: ["sent"], failure: ["failed", "unknown", "retry"],
    columns: ["time", "telegram_id", "task_id", "source_chat", "target_chat", "account_id", "source_message_id", "sent_message_ids", "status", "attempts", "flood_wait", "details"],
    row: d => ({ time: iso(d["createdAt"]), telegram_id: d["ownerTelegramId"] ?? null, task_id: d["taskId"] ?? null, source_chat: d["sourceChatId"] ?? null, target_chat: d["targetChatId"] ?? null, account_id: d["accountId"] ? String(d["accountId"]) : null,
      source_message_id: d["sourceMessageId"] ?? null, sent_message_ids: Array.isArray(d["sentMessageIds"]) ? d["sentMessageIds"].join(" ") : null, status: d["status"] ?? d["action"] ?? "info", attempts: d["attempts"] ?? null, flood_wait: !!d["floodWait"], details: sanitize(d["message"] ?? "") }) },
  broadcasts: { col: "broadcasts", date: "created_at", user: "owner_id", status: "status", success: ["Completed"], failure: ["Cancelled", "Paused"],
    columns: ["time", "title", "status", "recipients", "delivered", "failed", "pending", "delivery_percent", "started_at", "completed_at"],
    row: d => { const total = num(d["recipient_count"]), ok = num(d["delivered_count"]), bad = num(d["failed_count"]);
      return { id: String(d["_id"]), time: iso(d["created_at"]), title: d["title"], status: d["status"], recipients: total, delivered: ok, failed: bad, pending: Math.max(0, total - ok - bad), delivery_percent: total ? Math.round((ok / total) * 1000) / 10 : 0, started_at: iso(d["started_at"]), completed_at: iso(d["completed_at"]) }; } },
  scheduler: { col: "task_execution_logs", date: "created_at", user: "user_id", type: "kind", status: "outcome", success: ["success"], failure: ["failed", "retry_scheduled"],
    columns: ["time", "task_id", "kind", "occurrence", "outcome", "target", "details"],
    row: d => ({ time: iso(d["created_at"]), task_id: d["task_id"], kind: d["kind"], occurrence: d["occurrence"] ?? null, outcome: d["outcome"], target: d["target_type"] ? `${d["target_type"]}:${d["target_id"] ?? ""}` : null, details: sanitize(d["message"] ?? "") }) },
  retries: { col: "task_retries", date: "created_at", user: "user_id", type: "kind", columns: ["time", "task_id", "kind", "occurrence", "attempt", "retry_at", "error"],
    row: d => ({ time: iso(d["created_at"]), task_id: d["task_id"], kind: d["kind"], occurrence: d["occurrence"] ?? null, attempt: d["attempt"], retry_at: iso(d["retry_at"]), error: sanitize(d["error"] ?? "") }) },
  security: { col: "security_logs", date: "created_at", user: "user_id", type: "event", status: "severity", success: ["info"], failure: ["warning", "critical"], columns: ["time", "telegram_id", "event", "severity", "ip", "details"],
    row: d => ({ time: iso(d["created_at"]), telegram_id: d["user_id"] ?? null, event: d["event"], severity: d["severity"], ip: d["ip"] ?? null, details: sanitize(d["meta"] ?? {}) }) },
  api_errors: { col: "system_error_logs", date: "created_at", user: "user_id", type: "route", columns: ["time", "method", "route", "status", "count", "error"],
    row: d => ({ time: iso(d["created_at"]), method: d["method"], route: d["route"], status: d["status"], count: d["count"] ?? 1, error: sanitize(d["message"] ?? "") }) },
  worker_errors: { col: "system_logs", date: "createdAt", user: "user_id", type: "source", status: "level", failure: ["error"], columns: ["time", "source", "level", "message", "details"],
    row: d => ({ time: iso(d["createdAt"]), source: d["source"] ?? null, level: d["level"] ?? null, message: sanitize(d["message"] ?? ""), details: sanitize(d["meta"] ?? {}) }) },
  transactions: { col: "transactions", date: "createdAt", user: "telegramId", type: "type", status: "status", success: ["success"], failure: ["failed"], columns: ["time", "telegram_id", "type", "amount", "status", "reference", "reason"],
    row: d => ({ time: iso(d["createdAt"]), telegram_id: d["telegramId"], type: d["type"], amount: d["amount"], status: d["status"], reference: d["ref"] ? String(d["ref"]) : null, reason: sanitize(d["reason"] ?? "") }) },
};

/** Builds the Mongo filter: Telegram ID or @username (resolved via users), type, status, outcome and dates. */
export async function buildFilter(db: Db, q: LogQuery) {
  const s = SPECS[q.kind]; const and: Document[] = [];
  const term = q.q?.trim().replace(/^@/, "");
  if (term) {
    if (/^\d{1,15}$/.test(term)) and.push({ [s.user]: Number(term) });
    else {
      const ids = (await db.collection("users").find({ username: { $regex: `^${escapeRegex(term.slice(0, 32))}`, $options: "i" } }, { projection: { telegram_id: 1 } }).limit(200).toArray()).map(u => Number(u["telegram_id"]));
      and.push({ [s.user]: { $in: ids } });
    }
  }
  if (q.type && s.type) and.push({ [s.type]: { $regex: escapeRegex(q.type), $options: "i" } });
  if (q.status && s.status) and.push({ [s.status]: q.status });
  if (q.outcome && s.status) { const list = q.outcome === "success" ? s.success : s.failure; if (list) and.push({ [s.status]: { $in: list } }); }
  let range: Record<string, Date> | null;
  try { range = dateRange(q); } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : "Invalid dates"); }
  if (range) and.push({ [s.date]: range });
  return and.length ? { $and: and } : {};
}

export async function listLogs(db: Db, q: LogQuery) {
  const s = SPECS[q.kind]; const filter = await buildFilter(db, q);
  const [total, docs] = await Promise.all([
    db.collection(s.col).countDocuments(filter),
    db.collection(s.col).find(filter).sort({ [s.date]: q.dir === "asc" ? 1 : -1 }).skip((q.page - 1) * q.size).limit(q.size).toArray(),
  ]);
  return { kind: q.kind, columns: s.columns, rows: docs.map(s.row), total, page: q.page, size: q.size, pages: Math.max(1, Math.ceil(total / q.size)) };
}

export const EXPORT_LIMIT = 10000;
export async function exportLogs(db: Db, actor: number, q: LogQuery, now = new Date()) {
  const s = SPECS[q.kind]; const filter = await buildFilter(db, q);
  const docs = await db.collection(s.col).find(filter).sort({ [s.date]: q.dir === "asc" ? 1 : -1 }).limit(EXPORT_LIMIT).toArray();
  const csv = toCsv(s.columns, docs.map(s.row));
  const { page: _p, size: _s, ...filters } = q;
  await db.collection("report_exports").insertOne({ owner_id: actor, kind: q.kind, filters, rows: docs.length, truncated: docs.length === EXPORT_LIMIT, created_at: now, expires_at: new Date(now.getTime() + 180 * 86400_000) });
  return { csv, rows: docs.length, filename: `yonic-${q.kind}-${now.toISOString().slice(0, 10)}.csv` };
}

/** Dashboard tiles, every number counted from MongoDB. */
export async function logsSummary(db: Db) {
  const c = (col: string, f: Document = {}) => db.collection(col).countDocuments(f);
  const [activities, userActions, forwardingLogs, sent, failed, broadcasts, scheduled, schedulerRuns, logins, securityEvents, apiErrors, workerErrors, schedStatus, bStatus] = await Promise.all([
    c("activity_logs"), c("activity_logs", { action: { $not: /^(owner|owner:)/ } }), c("forwarding_logs"),
    c("forwarding_queue", { status: "sent" }), c("forwarding_queue", { status: { $in: ["failed", "unknown"] } }),
    c("broadcasts"), c("scheduled_tasks"), c("task_execution_logs"),
    c("security_logs", { event: { $in: ["login", "owner_login"] } }), c("security_logs"), c("system_error_logs"), c("system_logs"),
    db.collection("scheduled_tasks").aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]).toArray(),
    db.collection("broadcasts").aggregate([{ $group: { _id: null, recipients: { $sum: "$recipient_count" }, delivered: { $sum: "$delivered_count" }, failed: { $sum: "$failed_count" }, cancelled: { $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] } } } }]).toArray(),
  ]);
  const b = bStatus[0] ?? {}; const recipients = num(b["recipients"]), delivered = num(b["delivered"]), bFailed = num(b["failed"]);
  return {
    activities, userActions, forwardingLogs, successfulMessages: sent, failedMessages: failed, broadcasts, scheduledTasks: scheduled, schedulerRuns, logins, securityEvents, apiErrors, workerErrors,
    scheduler: Object.fromEntries(schedStatus.map(x => [String(x["_id"] ?? "unknown"), num(x["n"])])),
    broadcastTotals: { recipients, delivered, failed: bFailed, pending: Math.max(0, recipients - delivered - bFailed), cancelled: num(b["cancelled"]), deliveryPercent: recipients ? Math.round((delivered / recipients) * 1000) / 10 : 0 },
  };
}

/** A user's own activity only (Mini App); internal meta is not returned. */
export async function myActivity(db: Db, tgId: number, page = 1) {
  const f = { telegramId: tgId };
  const [total, rows] = await Promise.all([db.collection("activity_logs").countDocuments(f), db.collection("activity_logs").find(f).sort({ createdAt: -1 }).skip((page - 1) * 20).limit(20).toArray()]);
  return { total, page, rows: rows.map(r => ({ action: String(r["action"]), time: iso(r["createdAt"]) })) };
}

// ---------- API error capture & retention ----------
/** Best-effort, deduplicated per route/message/minute; never throws. */
export async function recordApiError(db: Db, e: { method: string; route: string; status: number; message: string }, now = new Date()) {
  const message = String(sanitize(e.message)).slice(0, 300);
  const route = e.route.replace(/\/[0-9a-f]{24}\b/g, "/:id").replace(/\/\d{3,}\b/g, "/:n").slice(0, 160);
  const minute = Math.floor(now.getTime() / 60000);
  await db.collection("system_error_logs").updateOne({ fingerprint: `${e.method} ${route} ${message}`.slice(0, 400), minute },
    { $inc: { count: 1 }, $setOnInsert: { method: e.method, route, status: e.status, message, created_at: now, expires_at: new Date(now.getTime() + 30 * 86400_000) } }, { upsert: true }).catch(() => {});
}

export const RETENTION_BOUNDS = { min: 7, max: 730 };
export const DEFAULT_RETENTION = { activity_logs: 365, forwarding_logs: 180, broadcast_logs: 180, task_execution_logs: 180, system_logs: 90 } as const;
export type Retention = Record<keyof typeof DEFAULT_RETENTION, number>;
export async function loadRetention(db: Db): Promise<Retention> {
  const d = await db.collection("logs_settings").findOne({ key: "global" }); const v = (d?.["retention"] ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(DEFAULT_RETENTION).map(([k, def]) => { const n = Number(v[k]); return [k, Number.isInteger(n) && n >= RETENTION_BOUNDS.min && n <= RETENTION_BOUNDS.max ? n : def]; })) as Retention;
}
export async function saveRetention(db: Db, actor: number, input: unknown) {
  if (!input || typeof input !== "object") throw new HttpError(400, "Invalid retention");
  const next: Record<string, number> = {};
  for (const k of Object.keys(DEFAULT_RETENTION)) { const n = Number((input as Record<string, unknown>)[k]); if (!Number.isInteger(n) || n < RETENTION_BOUNDS.min || n > RETENTION_BOUNDS.max) throw new HttpError(400, `${k} must be ${RETENTION_BOUNDS.min}–${RETENTION_BOUNDS.max} days`); next[k] = n; }
  await db.collection("logs_settings").updateOne({ key: "global" }, { $set: { retention: next, updated_by: actor, updated_at: new Date() }, $setOnInsert: { key: "global", created_at: new Date() } }, { upsert: true });
  await db.collection("activity_logs").insertOne({ telegramId: actor, action: "owner:logs_retention", meta: next, createdAt: new Date() });
  return next;
}
