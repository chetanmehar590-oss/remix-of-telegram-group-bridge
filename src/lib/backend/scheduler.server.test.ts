// Scheduler rules against an in-memory Mongo stand-in (mingo); never certifies live Atlas, Telegram or Koyeb behaviour.
import { describe, it, expect, beforeEach } from "vitest";
import { ObjectId, type Db } from "mongodb";
import { Query } from "mingo";
import * as sch from "./scheduler.server";
import { firstRun, nextOccurrence, localToDate, retryDelayMs } from "../../../worker/scheduler-core.mjs";
import { schedulerEngine } from "../../../worker/scheduler-engine.mjs";

const OWNER = 1000000001;
process.env["OWNER_TELEGRAM_ID"] = String(OWNER);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const UNIQUE: Record<string, string[][]> = { scheduled_tasks: [["created_by", "idempotency_key"]], forwarding_tasks: [["ownerTelegramId", "idempotencyKey"]], broadcasts: [["owner_id", "idempotency_key"]], notifications: [["dedupe_key"]], task_execution_logs: [["dedupe_key"]] };
let failInsert: string | null = null;
function fakeDb(rows: Record<string, Row[]>) {
  const match = (d: Row, f: Row) => new Query(f).test(d);
  const apply = (d: Row, u: Row) => { Object.assign(d, u.$set ?? {}); for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number); for (const k of Object.keys(u.$unset ?? {})) delete d[k]; };
  const dup = (n: string, d: Row) => (UNIQUE[n] ?? []).some(ks => ks.every(k => d[k] != null) && rows[n]!.some(o => ks.every(k => String(o[k]) === String(d[k]))));
  return { collection(n: string) {
    rows[n] ??= []; const data = rows[n]!;
    return {
      findOne: async (f: Row = {}) => { const d = data.find(x => match(x, f)); return d ? { ...d } : null; },
      find(f: Row = {}) { let out = data.filter(x => match(x, f)); const c = { sort(o: Row) { const [k, v] = Object.entries(o)[0]!; out.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (v as number)); return c; }, limit(x: number) { out = out.slice(0, x); return c; }, toArray: async () => out.map(x => ({ ...x })) }; return c; },
      countDocuments: async (f: Row = {}) => data.filter(x => match(x, f)).length,
      insertOne: async (d: Row) => { if (failInsert === n) throw new Error("network timeout"); if (dup(n, d)) throw Object.assign(new Error("dup"), { code: 11000 }); data.push({ _id: new ObjectId(), ...d }); return { acknowledged: true }; },
      updateOne: async (f: Row, u: Row, o: Row = {}) => { const d = data.find(x => match(x, f)); if (!d) { if (o.upsert) data.push({ ...f, ...u.$set }); return { matchedCount: 0, modifiedCount: 0 }; } apply(d, u); return { matchedCount: 1, modifiedCount: 1 }; },
      findOneAndUpdate: async (f: Row, u: Row, o: Row = {}) => { const c = data.filter(x => match(x, f)); if (o.sort) { const [k, v] = Object.entries(o.sort)[0]!; c.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (v as number)); } const d = c[0]; if (!d) return null; apply(d, u); return { ...d }; },
      deleteOne: async (f: Row) => { const i = data.findIndex(x => match(x, f)); if (i >= 0) data.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
    };
  } } as unknown as Db;
}
const U = 1001, U2 = 2002;
const owner: sch.Actor = { tgId: OWNER, isOwner: true }, user: sch.Actor = { tgId: U, isOwner: false }, other: sch.Actor = { tgId: U2, isOwner: false };
let rows: Record<string, Row[]>, db: Db, fwdId: ObjectId, otherFwd: ObjectId, bcId: ObjectId, clock: number;
beforeEach(() => {
  failInsert = null; clock = Date.parse("2026-12-10T04:00:00Z");
  fwdId = new ObjectId(); otherFwd = new ObjectId(); bcId = new ObjectId();
  rows = {
    users: [{ telegram_id: U, account_status: "active", subscription_id: "pro", registration_date: new Date("2026-12-09") }, { telegram_id: U2, account_status: "active", subscription_id: "free", registration_date: new Date("2026-01-01"), botContactAllowed: true, bot_contact_verified_at: new Date(), last_active: new Date() }],
    user_authorizations: [{ user_id: U, status: "approved" }, { user_id: U2, status: "approved" }],
    plans: [{ code: "pro", limits: { scheduledTasks: 2, forwardingTasks: 5 } }, { code: "free", limits: { scheduledTasks: 0, forwardingTasks: 1 } }],
    forwarding_tasks: [{ _id: fwdId, name: "Promo", ownerTelegramId: U, messageType: "Forward", sourceId: "s", targetIds: ["t"], sourceChatId: "-100", targetChatIds: ["-200"], accountIds: ["a"], status: "draft" }, { _id: otherFwd, name: "Other", ownerTelegramId: U2, messageType: "Custom message", status: "draft" }],
    broadcasts: [{ _id: bcId, schema_version: 1, owner_id: OWNER, title: "Offer", target_audience: "All Eligible Users", selected_user_ids: [], message_type: "Text", message_content: "Hi", status: "Draft" }],
  };
  db = fakeDb(rows);
});
const sched = (o: Row = {}) => ({ mode: "daily", startLocal: "2026-12-10T10:00", timezone: "Asia/Kolkata", expiresLocal: null, ...o });
const task = (o: Row = {}) => ({ name: "Daily promo", action: "forward", sourceId: String(fwdId), enabled: true, maxRetries: 2, retryDelaySec: 60, failureAction: "fail", schedule: sched(), ...o });
const now = () => new Date(clock);
const engine = () => schedulerEngine(db, { workerId: "w1", clock: () => clock });

describe("scheduling and timezones", () => {
  it("converts local time in the chosen timezone to UTC", () => {
    expect(localToDate("2026-12-10T10:00", "Asia/Kolkata").toISOString()).toBe("2026-12-10T04:30:00.000Z");
    expect(localToDate("2026-12-10T10:00", "America/New_York").toISOString()).toBe("2026-12-10T15:00:00.000Z");
    expect(() => localToDate("2026-03-08T02:30", "America/New_York")).toThrow();
  });
  it("daily/weekly/monthly/interval recurrences keep wall-clock time and respect expiry", () => {
    const s = sched(), first = firstRun(s, now())!;
    expect(nextOccurrence(s, first, first)!.toISOString()).toBe("2026-12-11T04:30:00.000Z");
    expect(nextOccurrence({ ...s, mode: "weekly" }, first, first)!.toISOString()).toBe("2026-12-17T04:30:00.000Z");
    expect(nextOccurrence({ ...s, mode: "monthly" }, first, first)!.toISOString()).toBe("2027-01-10T04:30:00.000Z");
    expect(nextOccurrence({ ...s, mode: "interval", intervalMinutes: 90 }, first, first)!.toISOString()).toBe("2026-12-10T06:00:00.000Z");
    expect(nextOccurrence({ ...s, expiresLocal: "2026-12-10T23:00" }, first, first)).toBeNull();
    const ny = { ...s, timezone: "America/New_York", startLocal: "2027-03-13T09:00" }, f2 = firstRun(ny, now())!;
    expect(nextOccurrence(ny, f2, f2)!.toISOString()).toBe("2027-03-14T13:00:00.000Z");
    expect(nextOccurrence({ ...s, mode: "once" }, first, first)).toBeNull();
  });
  it("past one-time starts are refused; past recurring starts move to the next occurrence", async () => {
    await expect(sch.createTask(db, owner, { task: task({ schedule: sched({ mode: "once", startLocal: "2026-12-09T10:00" }) }), idempotencyKey: "key-00001" }, now())).rejects.toThrow("already passed");
    const t = await sch.createTask(db, owner, { task: task({ schedule: sched({ startLocal: "2026-12-01T09:00" }) }), idempotencyKey: "key-00002" }, now());
    expect(t.nextRunAt).toBe("2026-12-11T03:30:00.000Z");
    expect(retryDelayMs(60, 1)).toBe(60000); expect(retryDelayMs(60, 3)).toBe(240000);
  });
});

describe("task management and authorization", () => {
  it("creates and edits tasks with validation and revision checks", async () => {
    const t = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    expect(t).toMatchObject({ status: "pending", userId: U, sourceName: "Promo", nextRunAt: "2026-12-10T04:30:00.000Z" });
    await expect(sch.createTask(db, owner, { task: task({ name: "x" }), idempotencyKey: "key-00002" })).rejects.toThrow();
    await expect(sch.createTask(db, owner, { task: task({ schedule: sched({ timezone: "Mars/Base" }) }), idempotencyKey: "key-00003" })).rejects.toThrow("timezone");
    const e = await sch.editTask(db, owner, t.id, { task: task({ name: "Weekly promo", schedule: sched({ mode: "weekly" }) }), revision: 1 }, now());
    expect(e).toMatchObject({ name: "Weekly promo", revision: 2 });
    await expect(sch.editTask(db, owner, t.id, { task: task(), revision: 1 }, now())).rejects.toThrow("changed");
  });
  it("same idempotency key returns the first task instead of a duplicate", async () => {
    const a = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    const b = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    expect(b.id).toBe(a.id); expect(rows["scheduled_tasks"]).toHaveLength(1);
  });
  it("users schedule only their own forwarding tasks and never see others' tasks", async () => {
    await expect(sch.createTask(db, user, { task: task({ sourceId: String(otherFwd) }), idempotencyKey: "key-00001" }, now())).rejects.toThrow("not found");
    await expect(sch.createTask(db, user, { task: task({ action: "broadcast", sourceId: String(bcId) }), idempotencyKey: "key-00002" }, now())).rejects.toThrow("Only forwarding");
    const mine = await sch.createTask(db, user, { task: task(), idempotencyKey: "key-00003" }, now());
    await expect(sch.controlTask(db, other, mine.id, { action: "pause" })).rejects.toThrow("Task not found");
    await expect(sch.deleteTask(db, other, mine.id)).rejects.toThrow("Task not found");
    expect((await sch.listTasks(db, other, {})).tasks).toHaveLength(0);
    expect((await sch.listTasks(db, owner, {})).tasks).toHaveLength(1);
    await expect(sch.listRules(db, user)).rejects.toThrow("Owner only");
    await expect(sch.taskLogs(db, user)).rejects.toThrow("Owner only");
    await expect(sch.saveRule(db, { tgId: U, isOwner: true }, {})).rejects.toThrow("Owner only");
  });
  it("enforces plan scheduled-task limits, the Owner's global max and the Scheduler switch", async () => {
    await sch.createTask(db, user, { task: task(), idempotencyKey: "key-00001" }, now());
    await sch.createTask(db, user, { task: task(), idempotencyKey: "key-00002" }, now());
    await expect(sch.createTask(db, user, { task: task(), idempotencyKey: "key-00003" }, now())).rejects.toThrow("plan's scheduled-task limit");
    rows["scheduled_tasks"]![0].status = "completed";
    rows["system_limits"] = [{ key: "global", values: { maxScheduledTasks: 1 } }];
    await expect(sch.createTask(db, user, { task: task(), idempotencyKey: "key-00004" }, now())).rejects.toThrow("Maximum scheduled tasks");
    rows["system_limits"] = []; rows["feature_flags"] = [{ key: "global", values: { features: { scheduler: false } } }];
    await expect(sch.createTask(db, user, { task: task(), idempotencyKey: "key-00005" }, now())).rejects.toThrow("disabled");
  });
  it("pause, resume, run now, cancel, duplicate and delete follow status guards", async () => {
    const t = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    expect((await sch.controlTask(db, owner, t.id, { action: "pause" }, now())).status).toBe("paused");
    await expect(sch.controlTask(db, owner, t.id, { action: "pause" })).rejects.toThrow("Only pending");
    expect((await sch.controlTask(db, owner, t.id, { action: "resume" }, now())).status).toBe("pending");
    const r = await sch.controlTask(db, owner, t.id, { action: "run_now" }, now());
    expect(r.nextRunAt).toBe(now().toISOString());
    const d = await sch.duplicateTask(db, owner, t.id, now());
    expect(d).toMatchObject({ status: "paused", name: "Daily promo (copy)", runs: 0 });
    expect((await sch.controlTask(db, owner, t.id, { action: "cancel" }, now())).status).toBe("cancelled");
    await expect(sch.controlTask(db, owner, t.id, { action: "resume" })).rejects.toThrow();
    await expect(sch.controlTask(db, owner, t.id, { action: "run_now" })).rejects.toThrow("Cancelled");
    rows["scheduled_tasks"]!.find(x => String(x._id) === d.id).status = "running";
    await expect(sch.deleteTask(db, owner, d.id)).rejects.toThrow("running");
    await sch.deleteTask(db, owner, t.id); expect(rows["scheduled_tasks"]).toHaveLength(1);
    expect(rows["activity_logs"]!.map(l => l.action)).toEqual(expect.arrayContaining(["scheduler_create", "scheduler_pause", "scheduler_cancel", "scheduler_delete"]));
  });
  it("dashboard counts statuses and the next execution", async () => {
    await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    const b = await sch.createTask(db, owner, { task: task({ name: "Later", schedule: sched({ startLocal: "2026-12-12T10:00" }) }), idempotencyKey: "key-00002" }, now());
    await sch.controlTask(db, owner, b.id, { action: "pause" }, now());
    const s = (await sch.listTasks(db, owner, {})).stats;
    expect(s).toMatchObject({ total: 2, pending: 1, paused: 1, nextTaskName: "Daily promo", nextRunAt: "2026-12-10T04:30:00.000Z" });
    expect((await sch.listTasks(db, owner, { q: "later" })).tasks).toHaveLength(1);
  });
});

describe("persistent worker", () => {
  it("hands a due forwarding run to the forwarding engine once and schedules the next run", async () => {
    const t = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    clock = Date.parse("2026-12-10T04:31:00Z"); await engine().tick();
    const jobs = rows["forwarding_tasks"]!.filter(f => f.scheduledTaskId === t.id);
    expect(jobs).toHaveLength(1); expect(jobs[0]).toMatchObject({ status: "queued", ownerTelegramId: U, idempotencyKey: `sched:task:${t.id}:1` });
    const after = rows["scheduled_tasks"]![0];
    expect(after).toMatchObject({ status: "pending", occurrence: 2, runs: 1 }); expect(after.next_run_at.toISOString()).toBe("2026-12-11T04:30:00.000Z");
    await engine().tick(); expect(rows["forwarding_tasks"]!.filter(f => f.scheduledTaskId === t.id)).toHaveLength(1);
    expect(rows["task_execution_logs"]!.some(l => l.outcome === "success" && l.target_type === "forward")).toBe(true);
  });
  it("one-time tasks complete; broadcasts and notifications reuse their engines", async () => {
    const n = new ObjectId(); rows["notifications"] = [{ _id: n, source: "owner", title: "Hello", message: "World", notification_type: "General", priority: "Normal", audience: "All Eligible Users", channel: "In-App" }];
    await sch.createTask(db, owner, { task: task({ action: "broadcast", sourceId: String(bcId), schedule: sched({ mode: "once" }) }), idempotencyKey: "key-00001" }, now());
    await sch.createTask(db, owner, { task: task({ action: "notification", sourceId: String(n), schedule: sched({ mode: "once" }) }), idempotencyKey: "key-00002" }, now());
    clock = Date.parse("2026-12-10T04:31:00Z"); await engine().tick();
    expect(rows["broadcasts"]!.filter(b => b.scheduled_task_id)).toHaveLength(1);
    expect(rows["broadcasts"]!.find(b => b.scheduled_task_id)).toMatchObject({ status: "Queued", owner_id: OWNER, recipient_count: 1, repeat: "None" });
    expect(rows["notifications"]!.find(x => x.source === "scheduler")).toMatchObject({ status: "Queued", title: "Hello" });
    expect(rows["scheduled_tasks"]!.every(x => x.status === "completed")).toBe(true);
  });
  it("recovers an expired lease after a restart without a duplicate hand-off", async () => {
    const t = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    clock = Date.parse("2026-12-10T04:31:00Z");
    // A previous worker created the job, then died before finishing the task update.
    rows["forwarding_tasks"]!.push({ _id: new ObjectId(), ownerTelegramId: U, idempotencyKey: `sched:task:${t.id}:1`, status: "queued", scheduledTaskId: t.id });
    Object.assign(rows["scheduled_tasks"]![0], { status: "running", lock_owner: "dead", lock_until: new Date(clock - 1000) });
    await engine().tick();
    expect(rows["forwarding_tasks"]!.filter(f => f.scheduledTaskId === t.id)).toHaveLength(1);
    expect(rows["scheduled_tasks"]![0]).toMatchObject({ status: "pending", occurrence: 2 });
    expect(rows["task_execution_logs"]!.some(l => l.outcome === "recovered")).toBe(true);
  });
  it("retries temporary failures with backoff, then applies failure handling", async () => {
    await sch.createTask(db, owner, { task: task({ maxRetries: 1, failureAction: "pause" }), idempotencyKey: "key-00001" }, now());
    clock = Date.parse("2026-12-10T04:31:00Z"); failInsert = "forwarding_tasks";
    await engine().tick();
    let t = rows["scheduled_tasks"]![0];
    expect(t).toMatchObject({ status: "pending", retry_count: 1, last_outcome: "retrying" }); expect(t.next_run_at.getTime()).toBe(clock + 60000);
    expect(rows["task_retries"]).toHaveLength(1);
    clock += 61000; await engine().tick(); t = rows["scheduled_tasks"]![0];
    expect(t.status).toBe("paused"); expect(t.last_error).toContain("network timeout");
  });
  it("permanent failures are not retried; skip moves to the next occurrence", async () => {
    await sch.createTask(db, owner, { task: task({ failureAction: "skip" }), idempotencyKey: "key-00001" }, now());
    rows["forwarding_tasks"]!.find(f => f._id.equals(fwdId)).deletedAt = new Date();
    clock = Date.parse("2026-12-10T04:31:00Z"); await engine().tick();
    const t = rows["scheduled_tasks"]![0];
    expect(t).toMatchObject({ status: "pending", occurrence: 2, last_outcome: "failed" }); expect(rows["task_retries"] ?? []).toHaveLength(0);
  });
  it("forwarding plan limits at run time block the hand-off and use failure handling once retries run out", async () => {
    await sch.createTask(db, owner, { task: task({ maxRetries: 0 }), idempotencyKey: "key-00001" }, now());
    rows["plans"]![0].limits.forwardingTasks = 0;
    clock = Date.parse("2026-12-10T04:31:00Z"); await engine().tick();
    expect(rows["scheduled_tasks"]![0]).toMatchObject({ status: "failed" }); expect(rows["forwarding_tasks"]!.filter(f => f.scheduledTaskId)).toHaveLength(0);
  });
  it("paused, cancelled or disabled tasks never run; maintenance stops runs", async () => {
    const t = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    await sch.controlTask(db, owner, t.id, { action: "pause" }, now());
    clock = Date.parse("2026-12-10T04:31:00Z"); await engine().tick();
    expect(rows["forwarding_tasks"]!.filter(f => f.scheduledTaskId)).toHaveLength(0);
    await sch.controlTask(db, owner, t.id, { action: "resume" }, new Date(clock - 120000));
    rows["scheduled_tasks"]![0].next_run_at = new Date(clock - 1000);
    rows["maintenance_settings"] = [{ key: "global", values: { maintenance: true } }];
    await engine().tick();
    expect(rows["forwarding_tasks"]!.filter(f => f.scheduledTaskId)).toHaveLength(0);
    expect(rows["scheduled_tasks"]![0].last_error).toContain("maintenance");
  });
  it("an Owner pause during a run wins over the worker's finish step", async () => {
    const t = await sch.createTask(db, owner, { task: task(), idempotencyKey: "key-00001" }, now());
    clock = Date.parse("2026-12-10T04:31:00Z");
    let paused = false;
    // Simulate the Owner pausing while the forwarding job is being created.
    const e = schedulerEngine({ collection: (n: string) => { const c = db.collection(n); if (n === "forwarding_tasks") return { ...c, insertOne: async (d: Row) => { await sch.controlTask(db, owner, t.id, { action: "pause" }, now()); paused = true; return c.insertOne(d); } }; return c; } } as unknown as Db, { workerId: "w1", clock: () => clock });
    await e.tick();
    expect(paused).toBe(true); expect(rows["scheduled_tasks"]![0].status).toBe("paused");
  });
});

describe("automation rules", () => {
  it("creates, toggles and runs a rule once per matching user", async () => {
    const r = await sch.saveRule(db, owner, { name: "Welcome", trigger: "new_user", days: 3, title: "Welcome!", message: "Glad you joined", notificationType: "General", repeatCondition: "once_per_user", enabled: true, maxRetries: 1, retryDelaySec: 60, failureAction: "fail", schedule: sched() }, undefined, now());
    expect(r.status).toBe("pending");
    expect((await sch.toggleRule(db, owner, r.id, false, now())).status).toBe("paused");
    await sch.toggleRule(db, owner, r.id, true, now());
    clock = Date.parse("2026-12-10T04:31:00Z"); await engine().tick();
    const n = rows["notifications"]!.filter(x => x.automation_rule_id === r.id);
    expect(n).toHaveLength(1); expect(n[0].selected_ids).toEqual([U]);
    rows["automation_rules"]![0].next_run_at = new Date(clock - 1); await engine().tick();
    expect(rows["notifications"]!.filter(x => x.automation_rule_id === r.id)).toHaveLength(1);
    await sch.deleteRule(db, owner, r.id); expect(rows["automation_rules"]).toHaveLength(0);
  });
});
