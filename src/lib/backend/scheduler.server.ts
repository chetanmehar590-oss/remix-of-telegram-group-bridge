// MongoDB operations for Scheduler & Automation. Owner manages everything; users manage only their own forwarding schedules.
import { ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";
import { HttpError } from "./http.server";
import { requireAuthorizedUser } from "./authorization.server";
import { isOwnerId } from "./telegram-auth";
import { loadSettings } from "./app-config.server";
import { USER_ACTIONS, firstRun } from "../../../worker/scheduler-core.mjs";
import { ruleSchema, taskSchema, type RuleInput, type TaskInput } from "./scheduler";

const T = "scheduled_tasks", R = "automation_rules", L = "task_execution_logs", RT = "task_retries";
export type Actor = { tgId: number; isOwner: boolean };
const ownerCheck = (a: Actor) => { if (!a.isOwner || !isOwnerId(a.tgId, process.env["OWNER_TELEGRAM_ID"])) throw new HttpError(403, "Owner only"); };
const oid = (id: string, what = "Task") => { if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, `${what} not found`); return new ObjectId(id); };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const audit = (db: Db, a: Actor, action: string, meta: Record<string, unknown>) => db.collection("activity_logs").insertOne({ telegramId: a.tgId, action: `scheduler_${action}`, meta, createdAt: new Date() });
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
function parse<S extends z.ZodTypeAny>(s: S, body: unknown): z.infer<S> { const r = s.safeParse(body); if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Invalid input", r.error.issues); return r.data; }

export const taskDto = (t: Document) => ({ id: String(t["_id"]), name: t["name"], action: t["action"], sourceId: t["source_id"], sourceName: t["source_name"] ?? "", audience: t["audience"] ?? null, userId: t["user_id"] ?? null,
  schedule: t["schedule"], enabled: t["enabled"] !== false, status: t["status"], maxRetries: t["max_retries"], retryDelaySec: t["retry_delay_sec"], failureAction: t["failure_action"],
  nextRunAt: iso(t["next_run_at"]), lastRunAt: iso(t["last_run_at"]), lastError: t["last_error"] ?? null, lastOutcome: t["last_outcome"] ?? null, runs: t["runs"] ?? 0, failures: t["failures"] ?? 0, retryCount: t["retry_count"] ?? 0, occurrence: t["occurrence"] ?? 1, revision: t["revision"] ?? 1, createdAt: iso(t["created_at"]), updatedAt: iso(t["updated_at"]) });
export const ruleDto = (r: Document) => ({ id: String(r["_id"]), name: r["name"], trigger: r["trigger"], days: r["params"]?.days ?? 3, title: r["title"], message: r["message"], notificationType: r["notification_type"], repeatCondition: r["repeat_condition"],
  schedule: r["schedule"], enabled: r["enabled"] !== false, status: r["status"], maxRetries: r["max_retries"], retryDelaySec: r["retry_delay_sec"], failureAction: r["failure_action"], nextRunAt: iso(r["next_run_at"]), lastRunAt: iso(r["last_run_at"]), lastError: r["last_error"] ?? null, runs: r["runs"] ?? 0, revision: r["revision"] ?? 1 });

/** Checks the source exists and the actor may schedule it; returns the user the task belongs to (null = Owner-wide). */
async function resolveSource(db: Db, a: Actor, d: TaskInput) {
  if (!a.isOwner && !USER_ACTIONS.includes(d.action)) throw new HttpError(403, "Only forwarding schedules are available on your plan");
  if (d.action === "forward" || d.action === "group_message") {
    const f = await db.collection("forwarding_tasks").findOne({ _id: oid(d.sourceId, "Forwarding task"), deletedAt: { $exists: false } });
    if (!f || (!a.isOwner && f["ownerTelegramId"] !== a.tgId)) throw new HttpError(404, "Forwarding task not found");
    if (d.action === "group_message" && f["messageType"] !== "Custom message") throw new HttpError(400, "Group messages need a forwarding task with a custom message");
    return { userId: Number(f["ownerTelegramId"]), name: String(f["name"]) };
  }
  if (d.action === "broadcast") { const b = await db.collection("broadcasts").findOne({ _id: oid(d.sourceId, "Broadcast"), schema_version: 1 }); if (!b) throw new HttpError(404, "Broadcast not found"); return { userId: null, name: String(b["title"]) }; }
  if (d.action === "notification") { const n = await db.collection("notifications").findOne({ _id: oid(d.sourceId, "Notification") }); if (!n) throw new HttpError(404, "Notification not found"); return { userId: null, name: String(n["title"]) }; }
  const c = await db.collection("app_content").findOne({ content_id: d.sourceId }); if (!c) throw new HttpError(404, "Published content not found");
  return { userId: null, name: String(c["item"]?.title || c["item"]?.name || d.sourceId) };
}
/** Plan scheduledTasks limit, Owner's global max and the Scheduler switch apply to users server-side. */
async function enforceUserLimits(db: Db, a: Actor, excludeId?: ObjectId) {
  if (a.isOwner) return;
  const app = await loadSettings(db);
  if (!app.features.scheduler) throw new HttpError(403, "The Scheduler has been disabled by the Owner");
  const user = await requireAuthorizedUser(db, a);
  const plan = await db.collection("plans").findOne({ code: user["subscription_id"] ?? "free" });
  const planMax = Number(plan?.["limits"]?.scheduledTasks ?? 0);
  const count = await db.collection(T).countDocuments({ user_id: a.tgId, status: { $in: ["pending", "running", "paused"] }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) });
  if (count >= Math.min(planMax, app.maxScheduledTasks)) throw new HttpError(409, planMax <= count ? "Your plan's scheduled-task limit has been reached" : "Maximum scheduled tasks reached");
}
function computeNext(d: { schedule: TaskInput["schedule"] }, now: Date) {
  const n = firstRun(d.schedule, now);
  if (!n) throw new HttpError(400, "The start time has already passed and the task does not repeat");
  return n;
}
const scope = (a: Actor) => (a.isOwner ? {} : { user_id: a.tgId });
async function getTask(db: Db, a: Actor, id: string) { const t = await db.collection(T).findOne({ _id: oid(id), ...scope(a) }); if (!t) throw new HttpError(404, "Task not found"); return t; }

export async function createTask(db: Db, a: Actor, body: unknown, now = new Date()) {
  const b = parse(z.object({ task: z.unknown(), idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) }), body);
  const d = parse(taskSchema, b.task);
  const prior = await db.collection(T).findOne({ created_by: a.tgId, idempotency_key: b.idempotencyKey });
  if (prior) return taskDto(prior);
  const src = await resolveSource(db, a, d);
  if (!a.isOwner) await enforceUserLimits(db, a);
  const next = computeNext(d, now);
  const doc = { _id: new ObjectId(), name: d.name, action: d.action, source_id: d.sourceId, source_name: src.name, audience: d.audience ?? null, user_id: src.userId, created_by: a.tgId, idempotency_key: b.idempotencyKey, schedule: d.schedule, enabled: d.enabled,
    status: d.enabled ? "pending" : "paused", next_run_at: next, occurrence: 1, runs: 0, failures: 0, retry_count: 0, max_retries: d.maxRetries, retry_delay_sec: d.retryDelaySec, failure_action: d.failureAction, revision: 1, created_at: now, updated_at: now };
  try { await db.collection(T).insertOne(doc); } catch (e) { if ((e as { code?: number }).code === 11000) { const p = await db.collection(T).findOne({ created_by: a.tgId, idempotency_key: b.idempotencyKey }); if (p) return taskDto(p); } throw e; }
  await audit(db, a, "create", { id: String(doc._id), action: d.action });
  return taskDto(doc);
}
export async function editTask(db: Db, a: Actor, id: string, body: unknown, now = new Date()) {
  const b = parse(z.object({ task: z.unknown(), revision: z.number().int().min(1) }), body);
  const d = parse(taskSchema, b.task); const t = await getTask(db, a, id);
  if (t["status"] === "running") throw new HttpError(409, "The task is running; try again in a moment");
  const src = await resolveSource(db, a, d);
  const next = computeNext(d, now);
  const status = ["completed", "cancelled", "failed"].includes(String(t["status"])) ? "pending" : d.enabled ? (t["status"] === "paused" && t["enabled"] !== false ? "paused" : "pending") : "paused";
  if (!a.isOwner && status !== "paused" && !["pending", "paused"].includes(String(t["status"]))) await enforceUserLimits(db, a, t["_id"] as ObjectId);
  const r = await db.collection(T).findOneAndUpdate({ _id: t["_id"], revision: b.revision, status: { $ne: "running" } }, { $set: { name: d.name, action: d.action, source_id: d.sourceId, source_name: src.name, audience: d.audience ?? null, user_id: src.userId, schedule: d.schedule, enabled: d.enabled, status, next_run_at: next, retry_count: 0, max_retries: d.maxRetries, retry_delay_sec: d.retryDelaySec, failure_action: d.failureAction, updated_at: now }, $inc: { revision: 1 } }, { returnDocument: "after" });
  if (!r) throw new HttpError(409, "The task changed meanwhile; refresh and try again");
  await audit(db, a, "edit", { id }); return taskDto(r);
}
/** Status-guarded controls; the worker's finish step only writes while it still holds the running lease, so Owner changes win. */
export async function controlTask(db: Db, a: Actor, id: string, body: unknown, now = new Date()) {
  const { action } = parse(z.object({ action: z.enum(["pause", "resume", "run_now", "cancel"]) }), body);
  const t = await getTask(db, a, id); const st = String(t["status"]);
  const fail = (m: string) => { throw new HttpError(409, m); };
  let filter: Document = { _id: t["_id"] }, set: Document = { updated_at: now };
  if (action === "pause") { if (!["pending", "running"].includes(st)) fail("Only pending tasks can be paused"); filter = { ...filter, status: { $in: ["pending", "running"] } }; set = { ...set, status: "paused", enabled: false }; }
  if (action === "resume") {
    if (!["paused", "failed"].includes(st)) fail("Only paused or failed tasks can be resumed");
    if (!a.isOwner) await enforceUserLimits(db, a, t["_id"] as ObjectId);
    const sched = t["schedule"]; let next = t["next_run_at"] instanceof Date && t["next_run_at"] > now ? t["next_run_at"] : firstRun(sched, now);
    if (!next && sched.mode !== "once") fail("This schedule has expired"); if (!next) next = now;
    filter = { ...filter, status: st }; set = { ...set, status: "pending", enabled: true, next_run_at: next, retry_count: 0 };
  }
  if (action === "run_now") { if (["running", "cancelled"].includes(st)) fail(st === "running" ? "The task is already running" : "Cancelled tasks cannot run"); if (!a.isOwner && st !== "pending") await enforceUserLimits(db, a, t["_id"] as ObjectId); filter = { ...filter, status: st }; set = { ...set, status: "pending", enabled: true, next_run_at: now, retry_count: 0 }; }
  if (action === "cancel") { if (["completed", "cancelled"].includes(st)) fail("This task has already finished"); filter = { ...filter, status: { $in: ["pending", "paused", "failed", "running"] } }; set = { ...set, status: "cancelled", enabled: false, next_run_at: null }; }
  const r = await db.collection(T).findOneAndUpdate(filter, { $set: set, $inc: { revision: 1 }, ...(action === "pause" || action === "cancel" ? { $unset: { lock_owner: "", lock_until: "" } } : {}) }, { returnDocument: "after" });
  if (!r) fail("The task changed meanwhile; refresh and try again");
  await db.collection(L).insertOne({ task_id: id, kind: "task", outcome: `owner_${action}`, actor_id: a.tgId, message: st === "running" && (action === "pause" || action === "cancel") ? "Stopped; an occurrence already handed to a delivery engine is controlled from that engine" : "", created_at: now });
  await audit(db, a, action, { id }); return taskDto(r!);
}
export async function duplicateTask(db: Db, a: Actor, id: string, now = new Date()) {
  const t = await getTask(db, a, id);
  if (!a.isOwner) await enforceUserLimits(db, a);
  const doc = { ...t, _id: new ObjectId(), name: `${String(t["name"])} (copy)`.slice(0, 80), idempotency_key: null, status: "paused", enabled: false, occurrence: 1, runs: 0, failures: 0, retry_count: 0, last_error: null, last_run_at: null, last_outcome: null, revision: 1, created_by: a.tgId, created_at: now, updated_at: now };
  delete (doc as Document)["lock_owner"]; delete (doc as Document)["lock_until"]; delete (doc as Document)["idempotency_key"];
  await db.collection(T).insertOne(doc); await audit(db, a, "duplicate", { id, copy: String(doc._id) }); return taskDto(doc);
}
export async function deleteTask(db: Db, a: Actor, id: string) {
  const t = await getTask(db, a, id);
  if (t["status"] === "running") throw new HttpError(409, "The task is running; pause it first");
  await db.collection(T).deleteOne({ _id: t["_id"], status: { $ne: "running" } }); await audit(db, a, "delete", { id }); return { deleted: id };
}
export async function listTasks(db: Db, a: Actor, q: Record<string, string>) {
  const f: Document = { ...scope(a) };
  if (q["status"] && q["status"] !== "all") f["status"] = q["status"].slice(0, 20);
  if (q["action"] && q["action"] !== "all") f["action"] = q["action"].slice(0, 20);
  const s = (q["q"] ?? "").trim().slice(0, 80);
  if (s) { const or: Document[] = [{ name: { $regex: esc(s), $options: "i" } }, { source_name: { $regex: esc(s), $options: "i" } }]; if (a.isOwner && /^\d{3,15}$/.test(s)) or.push({ user_id: Number(s) }); f["$or"] = or; }
  const rows = await db.collection(T).find(f).sort({ next_run_at: 1 }).limit(300).toArray();
  const all = await db.collection(T).find(scope(a)).toArray();
  const by = (st: string) => all.filter(t => t["status"] === st).length;
  const next = all.filter(t => t["status"] === "pending" && t["next_run_at"] instanceof Date).sort((x, y) => x["next_run_at"] - y["next_run_at"])[0];
  return { tasks: rows.map(taskDto), stats: { total: all.length, pending: by("pending"), running: by("running"), completed: by("completed"), failed: by("failed"), paused: by("paused"), cancelled: by("cancelled"), nextRunAt: iso(next?.["next_run_at"]), nextTaskName: next?.["name"] ?? null } };
}
export async function taskLogs(db: Db, a: Actor, taskId?: string) {
  if (taskId) await getTask(db, a, taskId); else ownerCheck(a);
  const f: Document = taskId ? { task_id: taskId } : { kind: { $ne: "rule_hit" } };
  const [logs, rts] = await Promise.all([db.collection(L).find(f).sort({ created_at: -1 }).limit(200).toArray(), taskId ? db.collection(RT).find({ task_id: taskId }).sort({ created_at: -1 }).limit(50).toArray() : Promise.resolve([])]);
  return { logs: logs.map(l => ({ taskId: l["task_id"], kind: l["kind"], occurrence: l["occurrence"] ?? null, outcome: l["outcome"], message: l["message"] ?? "", targetType: l["target_type"] ?? null, targetId: l["target_id"] ?? null, createdAt: iso(l["created_at"]) })),
    retries: rts.map(r => ({ occurrence: r["occurrence"], attempt: r["attempt"], error: r["error"], retryAt: iso(r["retry_at"]), createdAt: iso(r["created_at"]) })) };
}
/** Sources a schedule can point at: the user's own forwarding tasks; the Owner also gets broadcasts, notifications and published content. */
export async function taskSources(db: Db, a: Actor) {
  const fwd = await db.collection("forwarding_tasks").find({ ...(a.isOwner ? {} : { ownerTelegramId: a.tgId }), deletedAt: { $exists: false }, scheduledTaskId: { $exists: false } }).sort({ createdAt: -1 }).limit(200).toArray();
  const out: { action: string; id: string; name: string }[] = fwd.map(f => ({ action: f["messageType"] === "Custom message" ? "group_message" : "forward", id: String(f["_id"]), name: `${f["name"]}${a.isOwner ? ` · ${f["ownerTelegramId"]}` : ""}` }));
  for (const f of fwd) if (f["messageType"] === "Custom message") out.push({ action: "forward", id: String(f["_id"]), name: String(f["name"]) });
  if (a.isOwner) {
    const [b, n, c] = await Promise.all([db.collection("broadcasts").find({ schema_version: 1, scheduled_task_id: { $exists: false } }).sort({ created_at: -1 }).limit(100).toArray(), db.collection("notifications").find({ source: "owner" }).sort({ created_at: -1 }).limit(100).toArray(), db.collection("app_content").find({}).limit(200).toArray()]);
    b.forEach(x => out.push({ action: "broadcast", id: String(x["_id"]), name: String(x["title"]) }));
    n.forEach(x => out.push({ action: "notification", id: String(x["_id"]), name: String(x["title"]) }));
    c.forEach(x => out.push({ action: "content", id: String(x["content_id"]), name: String(x["item"]?.title || x["item"]?.name || x["content_id"]) }));
  }
  return out;
}

// ---------- automation rules (Owner only) ----------
const ruleDoc = (d: RuleInput, next: Date, now: Date) => ({ name: d.name, trigger: d.trigger, params: { days: d.days }, title: d.title, message: d.message, notification_type: d.notificationType, repeat_condition: d.repeatCondition, schedule: d.schedule, enabled: d.enabled,
  status: d.enabled ? "pending" : "paused", next_run_at: next, retry_count: 0, max_retries: d.maxRetries, retry_delay_sec: d.retryDelaySec, failure_action: d.failureAction, updated_at: now });
export async function listRules(db: Db, a: Actor) { ownerCheck(a); return (await db.collection(R).find({}).sort({ created_at: -1 }).toArray()).map(ruleDto); }
export async function saveRule(db: Db, a: Actor, body: unknown, id?: string, now = new Date()) {
  ownerCheck(a); const d = parse(ruleSchema, body); const next = firstRun(d.schedule, now);
  if (!next) throw new HttpError(400, "The start time has already passed and the rule does not repeat");
  if (id) {
    const r = await db.collection(R).findOneAndUpdate({ _id: oid(id, "Rule"), status: { $ne: "running" } }, { $set: ruleDoc(d, next, now), $inc: { revision: 1 } }, { returnDocument: "after" });
    if (!r) throw new HttpError(409, "Rule not found or running"); await audit(db, a, "rule_edit", { id }); return ruleDto(r);
  }
  const doc = { _id: new ObjectId(), ...ruleDoc(d, next, now), occurrence: 1, runs: 0, revision: 1, created_by: a.tgId, created_at: now };
  await db.collection(R).insertOne(doc); await audit(db, a, "rule_create", { id: String(doc._id) }); return ruleDto(doc);
}
export async function toggleRule(db: Db, a: Actor, id: string, enabled: boolean, now = new Date()) {
  ownerCheck(a); const r0 = await db.collection(R).findOne({ _id: oid(id, "Rule") }); if (!r0) throw new HttpError(404, "Rule not found");
  const next = enabled ? (r0["next_run_at"] instanceof Date && r0["next_run_at"] > now ? r0["next_run_at"] : firstRun(r0["schedule"], now)) : r0["next_run_at"];
  if (enabled && !next) throw new HttpError(409, "This rule's schedule has expired");
  const r = await db.collection(R).findOneAndUpdate({ _id: r0["_id"], status: { $in: ["pending", "paused", "failed", "completed"] } }, { $set: { enabled, status: enabled ? "pending" : "paused", next_run_at: next, updated_at: now }, $inc: { revision: 1 } }, { returnDocument: "after" });
  if (!r) throw new HttpError(409, "The rule is running; try again"); await audit(db, a, enabled ? "rule_enable" : "rule_disable", { id }); return ruleDto(r);
}
export async function deleteRule(db: Db, a: Actor, id: string) { ownerCheck(a); const r = await db.collection(R).deleteOne({ _id: oid(id, "Rule"), status: { $ne: "running" } }); if (!r.deletedCount) throw new HttpError(409, "Rule not found or running"); await audit(db, a, "rule_delete", { id }); return { deleted: id }; }
export { ownerCheck };
