// Notification rules: targeting, preferences, dedupe, schedules, recurring runs and Owner controls.
// Uses an in-memory Mongo stand-in (mingo); this never certifies live Atlas or Telegram behaviour.
import { describe, it, expect, beforeEach } from "vitest";
import { ObjectId, type Db } from "mongodb";
import { Query, Aggregator } from "mingo";
import { audienceFilter, autoNotify, nextRun, prefsAllow, mergeSettings, toInstant, queueSystemNotification } from "../../../worker/notification-core.mjs";
import { notificationEngine } from "../../../worker/notification-engine.mjs";
import { notificationAction, savePrefs, getPrefs } from "./notifications.server";

const OWNER = 1000000001;
process.env["OWNER_TELEGRAM_ID"] = String(OWNER);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const UNIQUE: Record<string, string[][]> = { notifications: [["dedupe_key"]], notification_recipients: [["notification_id", "occurrence", "user_id"], ["dedupe_key"]], notification_queue: [["recipient_id"]] };

function apply(d: Row, u: Row) {
  Object.assign(d, u.$set ?? {});
  for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number);
  for (const k of Object.keys(u.$unset ?? {})) delete d[k];
}
function fakeDb(rows: Record<string, Row[]>, afterRead?: (name: string) => void) {
  const match = (d: Row, f: Row) => new Query(f).test(d);
  const dup = (name: string, d: Row) => (UNIQUE[name] ?? []).some(keys => keys.every(k => d[k] != null) && rows[name]!.some(o => keys.every(k => String(o[k]) === String(d[k]))));
  const db = { client: { startSession: () => ({ withTransaction: async (fn: () => unknown) => fn(), endSession: async () => {} }) }, collection(name: string) {
    rows[name] ??= []; const data = rows[name]!;
    return {
      findOne: async (f: Row = {}) => { const d = data.find(x => match(x, f)); return d ? { ...d } : null; },
      find(f: Row = {}) { let out = data.filter(x => match(x, f)); const c = { sort(o: Row) { const [k, v] = Object.entries(o)[0]!; out.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (v as number)); return c; }, limit(n: number) { out = out.slice(0, n); return c; }, toArray: async () => { afterRead?.(name); return out.map(x => ({ ...x })); } }; return c; },
      countDocuments: async (f: Row = {}) => data.filter(x => match(x, f)).length,
      distinct: async (k: string, f: Row = {}) => [...new Set(data.filter(x => match(x, f)).map(x => x[k]))],
      aggregate: (p: Row[]) => ({ toArray: async () => new Aggregator(p).run(data) }),
      insertOne: async (d: Row) => { if (dup(name, d)) throw Object.assign(new Error("dup"), { code: 11000 }); data.push({ ...d, _id: d._id ?? new ObjectId() }); return { acknowledged: true }; },
      updateOne: async (f: Row, u: Row, o: Row = {}) => { let d = data.find(x => match(x, f)); if (!d && o.upsert) { d = { ...f, ...u.$setOnInsert }; data.push(d); return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }; } if (!d) return { matchedCount: 0, modifiedCount: 0 }; apply(d, u); return { matchedCount: 1, modifiedCount: 1 }; },
      updateMany: async (f: Row, u: Row) => { const ds = data.filter(x => match(x, f)); ds.forEach(d => apply(d, u)); return { matchedCount: ds.length, modifiedCount: ds.length }; },
      findOneAndUpdate: async (f: Row, u: Row, o: Row = {}) => { let c = data.filter(x => match(x, f)); if (o.sort) { const [k, v] = Object.entries(o.sort)[0]!; c.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (v as number)); } const d = c[0]; if (!d) return null; apply(d, u); return { ...d }; },
      bulkWrite: async (ops: Row[]) => { for (const op of ops) { const { filter, update } = op.updateOne; if (!data.some(x => match(x, filter))) data.push({ _id: new ObjectId(), ...update.$setOnInsert }); } },
      deleteOne: async (f: Row) => { const i = data.findIndex(x => match(x, f)); if (i >= 0) data.splice(i, 1); },
    };
  } };
  return db as unknown as Db;
}
const t0 = new Date("2026-12-02T08:00:00Z");
const user = (id: number, extra: Row = {}): Row => ({ _id: new ObjectId(), telegram_id: id, first_name: `U${id}`, account_status: "active", last_active: t0, registration_date: new Date("2026-01-01"), subscription_id: "free", botContactAllowed: true, bot_contact_verified_at: t0, botBlocked: false, ...extra });
const test = (f: Row, d: Row) => new Query(f).test(d);

describe("audience targeting", () => {
  it("never targets banned users, even when selected", () => {
    const f = audienceFilter({ audience: "Selected Users", selected_ids: [5] }, t0);
    expect(test(f, user(5))).toBe(true);
    expect(test(f, user(5, { account_status: "banned" }))).toBe(false);
    expect(test(f, user(6))).toBe(false);
  });
  it("plan audiences match only their plan; Premium also covers Ultra", () => {
    expect(test(audienceFilter({ audience: "Pro Plan Users" }, t0), user(1, { subscription_id: "pro" }))).toBe(true);
    expect(test(audienceFilter({ audience: "Pro Plan Users" }, t0), user(1, { subscription_id: "basic" }))).toBe(false);
    expect(test(audienceFilter({ audience: "Premium Plan Users" }, t0), user(1, { subscription_id: "ultra" }))).toBe(true);
  });
  it("active means seen in the last 7 days; inactive is the opposite", () => {
    const old = user(1, { last_active: new Date("2026-11-01") });
    expect(test(audienceFilter({ audience: "Active Users" }, t0), user(1))).toBe(true);
    expect(test(audienceFilter({ audience: "Active Users" }, t0), old)).toBe(false);
    expect(test(audienceFilter({ audience: "Inactive Users" }, t0), old)).toBe(true);
    expect(test(audienceFilter({ audience: "Inactive Users" }, t0), user(1))).toBe(false);
  });
  it("new users joined within 7 days; expired audience uses real expired ids only", () => {
    expect(test(audienceFilter({ audience: "New Users" }, t0), user(1, { registration_date: t0 }))).toBe(true);
    expect(test(audienceFilter({ audience: "New Users" }, t0), user(1))).toBe(false);
    expect(test(audienceFilter({ audience: "Expired Subscription Users" }, t0, [7]), user(7))).toBe(true);
    expect(test(audienceFilter({ audience: "Expired Subscription Users" }, t0, []), user(7))).toBe(false);
  });
});

describe("user preferences", () => {
  const s = mergeSettings({});
  it("a muted type is blocked, but Important and Maintenance always arrive in-app", () => {
    const u = { notification_prefs: { types: { Referral: false, Important: false, Maintenance: false } } };
    expect(prefsAllow(u, "Referral", "inapp", s)).toBe(false);
    expect(prefsAllow(u, "Important", "inapp", s)).toBe(true);
    expect(prefsAllow(u, "Maintenance", "inapp", s)).toBe(true);
  });
  it("turning off Telegram blocks Telegram copies only", () => {
    const u = { notification_prefs: { telegram: false } };
    expect(prefsAllow(u, "General", "telegram", s)).toBe(false);
    expect(prefsAllow(u, "General", "inapp", s)).toBe(true);
  });
  it("when the Owner disables user preferences, choices are ignored", () => {
    expect(prefsAllow({ notification_prefs: { types: { Referral: false } } }, "Referral", "inapp", mergeSettings({ allowUserPreferences: false }))).toBe(true);
  });
  it("saving rejects unknown fields and reads back what was saved", async () => {
    const db = fakeDb({ users: [user(9)] });
    await expect(savePrefs(db, 9, { telegram: true, types: {}, admin: true })).rejects.toThrow();
    await savePrefs(db, 9, { telegram: false, types: { Payment: false } });
    expect(await getPrefs(db, 9)).toEqual({ telegram: false, types: { Payment: false } });
  });
});

describe("duplicate prevention", () => {
  it("the same automatic event occurrence creates one notification", async () => {
    const rows: Record<string, Row[]> = { users: [user(3)] }; const db = fakeDb(rows);
    expect(await autoNotify(db, { event: "payment_success", userId: 3, key: "pay-1", vars: { amount: "$5" }, now: t0 })).toHaveProperty("created");
    expect(await autoNotify(db, { event: "payment_success", userId: 3, key: "pay-1", vars: { amount: "$5" }, now: t0 })).toEqual({ skipped: "duplicate" });
    expect(rows["notification_recipients"]).toHaveLength(1);
    expect(rows["notification_recipients"]![0]!.message).toBe("Your payment of $5 was verified and added to your wallet.");
  });
  it("a different occurrence key creates a new one", async () => {
    const rows: Record<string, Row[]> = { users: [user(3)] }; const db = fakeDb(rows);
    await autoNotify(db, { event: "payment_success", userId: 3, key: "pay-1", now: t0 });
    await autoNotify(db, { event: "payment_success", userId: 3, key: "pay-2", now: t0 });
    expect(rows["notification_recipients"]).toHaveLength(2);
  });
  it("disabled events, muted types and banned users get nothing", async () => {
    const rows: Record<string, Row[]> = { users: [user(3, { notification_prefs: { types: { Referral: false } } }), user(4, { account_status: "banned" })], notification_settings: [{ key: "global", values: { events: { welcome: false } } }] };
    const db = fakeDb(rows);
    expect(await autoNotify(db, { event: "welcome", userId: 3, key: "w" })).toEqual({ skipped: "disabled" });
    expect(await autoNotify(db, { event: "referral_reward", userId: 3, key: "r" })).toEqual({ skipped: "preferences" });
    expect(await autoNotify(db, { event: "payment_success", userId: 4, key: "p" })).toEqual({ skipped: "user" });
    expect(rows["notification_recipients"] ?? []).toHaveLength(0);
  });
  it("a maintenance announcement is queued once per key", async () => {
    const rows: Record<string, Row[]> = {}; const db = fakeDb(rows);
    await queueSystemNotification(db, { event: "maintenance_started", key: "m1", vars: { message: "Back soon" }, now: t0, runAt: t0 });
    expect(await queueSystemNotification(db, { event: "maintenance_started", key: "m1", now: t0, runAt: t0 })).toEqual({ skipped: "duplicate" });
    expect(rows["notifications"]).toHaveLength(1);
  });
});

describe("schedules and repeats", () => {
  it("a local time converts using the chosen timezone", () => {
    expect(toInstant("2026-12-05T09:30", "Asia/Kolkata")).toBe("2026-12-05T04:00:00Z");
  });
  it("a time that does not exist (clock change gap) is rejected", () => {
    expect(() => toInstant("2026-03-08T02:30", "America/New_York")).toThrow();
  });
  it("no repeat means no next run", () => { expect(nextRun("2026-12-02T08:00:00Z", "UTC", "None", t0.getTime())).toBeNull(); });
  it("daily, weekly and monthly move forward by one period", () => {
    const now = Date.parse("2026-12-02T08:00:00Z");
    expect(nextRun("2026-12-02T08:00:00Z", "UTC", "Daily", now)).toBe("2026-12-03T08:00:00Z");
    expect(nextRun("2026-12-02T08:00:00Z", "UTC", "Weekly", now)).toBe("2026-12-09T08:00:00Z");
    expect(nextRun("2026-12-02T08:00:00Z", "UTC", "Monthly", now)).toBe("2027-01-02T08:00:00Z");
  });
  it("missed runs are skipped instead of sent in a burst", () => {
    expect(nextRun("2026-11-25T08:00:00Z", "UTC", "Daily", Date.parse("2026-12-02T09:00:00Z"))).toBe("2026-12-03T08:00:00Z");
  });
  it("daily repeats keep the same local time across a clock change", () => {
    expect(nextRun("2026-03-07T14:00:00Z", "America/New_York", "Daily", Date.parse("2026-03-07T14:00:00Z"))).toBe("2026-03-08T13:00:00Z");
  });
});

describe("worker delivery", () => {
  let rows: Record<string, Row[]>, time: number, sends: number;
  const id = new ObjectId();
  const engine = (resp: Row | null = { ok: true, result: { message_id: 1 } }) => notificationEngine(fakeDb(rows), { workerId: "w", clock: () => time, send: async () => { sends++; if (!resp) throw new Error("timeout"); return resp; } });
  beforeEach(() => {
    time = t0.getTime(); sends = 0;
    rows = { users: [user(1), user(2, { notification_prefs: { types: { Feature: false } } }), user(3, { account_status: "banned" })],
      notifications: [{ _id: id, title: "New", message: "Hi", notification_type: "Feature", priority: "Normal", audience: "All Eligible Users", selected_ids: [], channel: "In-App", repeat: "None", timezone: "UTC", status: "Queued", next_run_at: t0, occurrence: 1, cursor: 0, revision: 1 }] };
  });
  it("delivers to eligible users only, skipping muted and banned ones", async () => {
    await engine().expand();
    expect(rows["notification_recipients"]!.map(r => r.user_id)).toEqual([1]);
    expect(rows["notifications"]![0]!.status).toBe("Sent");
  });
  it("running the same occurrence twice never duplicates rows", async () => {
    rows["notifications"]![0]!.repeat = "None"; const e = engine();
    await e.expand(); rows["notifications"]![0]!.status = "Queued"; rows["notifications"]![0]!.cursor = 0; await e.expand();
    expect(rows["notification_recipients"]).toHaveLength(1);
  });
  it("a recurring notification is rescheduled for the next period with a new occurrence", async () => {
    rows["notifications"]![0]!.repeat = "Daily"; await engine().expand();
    const n = rows["notifications"]![0]!;
    expect(n.status).toBe("Scheduled"); expect(n.occurrence).toBe(2); expect(n.next_run_at.toISOString()).toBe("2026-12-03T08:00:00.000Z");
  });
  it("a paused, scheduled-later or disabled-type notification is not delivered", async () => {
    rows["notifications"]![0]!.status = "Paused"; await engine().expand();
    rows["notifications"]![0]!.status = "Scheduled"; rows["notifications"]![0]!.next_run_at = new Date(time + 3600000); await engine().expand();
    expect(rows["notification_recipients"] ?? []).toHaveLength(0);
    rows["notifications"]![0]!.next_run_at = t0; rows["notification_settings"] = [{ key: "global", values: { types: { Feature: false } } }];
    await engine().expand();
    expect(rows["notification_recipients"] ?? []).toHaveLength(0); expect(rows["notifications"]![0]!.status).toBe("Paused");
  });
  it("Telegram copies count as sent only with a Telegram message id; timeouts become unknown, never resent", async () => {
    rows["notifications"]![0]!.channel = "Both"; rows["notifications"]![0]!.notification_type = "General";
    const e = engine(null); await e.expand(); await e.sendOne();
    const q = rows["notification_queue"]!;
    expect(sends).toBe(1); expect(q.some(j => j.status === "sent")).toBe(false);
    const unknown = q.filter(j => j.status === "unknown"); expect(unknown).toHaveLength(1);
    time += 5000; await e.sendOne(); time += 5000; await e.sendOne();
    expect(sends).toBe(q.length); expect(unknown[0]!.attempts).toBe(1); expect(unknown[0]!.status).toBe("unknown");
  });
  it("expands the next full batch on the next tick without waiting for lease expiry", async () => {
    rows['users'] = Array.from({length: 501}, (_, i) => user(i+1));
    const e = engine(); await e.expand();
    expect(rows['notification_recipients']).toHaveLength(500);
    expect(rows['notifications']![0]!.status).toBe('Queued');
    await e.expand(); expect(rows['notification_recipients']).toHaveLength(501);
    expect(rows['notifications']![0]!.status).toBe('Sent');
  });
  it("a paused parent blocks a previously claimed Telegram copy", async () => {
    rows['notifications']![0]!.channel = 'Both'; rows['notifications']![0]!.notification_type = 'General';
    const e = engine(); await e.expand(); rows['notifications']![0]!.status='Paused'; await e.sendOne();
    expect(sends).toBe(0); expect(rows['notification_queue']![0]!.status).toBe('pending');
  });
  it("cancellation between audience lookup and expansion commits no recipients", async () => {
    const db = fakeDb(rows, name => { if(name==='users') rows['notifications']![0]!.status='Cancelled'; });
    const e = notificationEngine(db,{workerId:'w',clock:()=>time,send:async()=>{sends++;return {ok:true,result:{message_id:1}};}});
    await e.expand();expect(rows['notification_recipients']??[]).toHaveLength(0);expect(rows['notifications']![0]!.status).toBe('Cancelled');
  });
  it("a cancelled parent cancels unsent copies instead of sending", async () => {
    rows['notifications']![0]!.channel = 'Both'; rows['notifications']![0]!.notification_type = 'General';
    const e = engine();await e.expand();rows['notifications']![0]!.status='Cancelled';await e.sendOne();
    expect(sends).toBe(0);expect(rows['notification_queue']!.filter(j=>j.status==='cancelled')).toHaveLength(1);
  });
  it("late acknowledgement cannot overwrite an interrupted unknown send", async () => {
    rows['notifications']![0]!.channel = 'Both'; rows['notifications']![0]!.notification_type = 'General';
    let affected: Row;
    const e = notificationEngine(fakeDb(rows), {workerId:'w',clock:()=>time,send:async()=>{
      const j=rows['notification_queue']!.find(j=>j.status==='sending')!; affected=j; j.status='unknown'; delete j.lease_owner;
      rows['notification_recipients']!.find(r=>String(r._id)===j.recipient_id)!.telegram_status='unknown';
      return {ok:true,result:{message_id:99}};
    }});
    await e.expand();await e.sendOne();expect(affected).toBeDefined(); expect(affected.status).toBe('unknown');
    expect(rows['notification_recipients']!.find(r=>String(r._id)===affected.recipient_id)!.telegram_status).toBe('unknown');
  });
  it("paused queue jobs are not sent", async () => {
    rows["notifications"]![0]!.channel = "Both"; rows["notifications"]![0]!.notification_type = "General";
    const e = engine(); await e.expand(); rows["notification_queue"]!.forEach(j => (j.paused = true)); time += 5000; await e.sendOne();
    expect(sends).toBe(0);
  });
});

describe("Owner controls: pause, resume, cancel, retry", () => {
  let rows: Record<string, Row[]>, db: Db; const id = new ObjectId(), sid = String(id);
  const base = (status: string, extra: Row = {}) => ({ _id: id, title: "T", message: "M", notification_type: "General", priority: "Normal", audience: "All Eligible Users", channel: "Both", repeat: "None", timezone: "UTC", status, revision: 1, next_run_at: new Date(Date.now() + 86400000), occurrence: 1, cursor: 0, created_at: new Date(), updated_at: new Date(), ...extra });
  const act = (action: string, revision = rows["notifications"]![0]!.revision) => notificationAction(db, OWNER, sid, { action, revision });
  beforeEach(() => { rows = { notifications: [base("Scheduled")], notification_queue: [{ _id: new ObjectId(), recipient_id: String(new ObjectId()), notification_id: sid, status: "pending", attempts: 0 }], notification_recipients: [] }; db = fakeDb(rows); });
  it("only the Owner can control notifications", async () => { await expect(notificationAction(db, 123, sid, { action: "pause", revision: 1 })).rejects.toThrow("Owner only"); });
  it("pause stops the notification and holds its queued Telegram copies", async () => {
    expect((await act("pause")).status).toBe("Paused"); expect(rows["notification_queue"]![0]!.paused).toBe(true);
  });
  it("resume returns a future schedule to Scheduled and releases the queue", async () => {
    await act("pause"); expect((await act("resume")).status).toBe("Scheduled"); expect(rows["notification_queue"]![0]!.paused).toBeUndefined();
  });
  it("resume after the scheduled time queues it now", async () => {
    rows["notifications"] = [base("Paused", { next_run_at: new Date(Date.now() - 1000) })]; db = fakeDb(rows);
    expect((await act("resume")).status).toBe("Queued");
  });
  it("cancel stops it and cancels unsent Telegram copies; cancelled cannot resume or retry", async () => {
    expect((await act("cancel")).status).toBe("Cancelled"); expect(rows["notification_queue"]![0]!.status).toBe("cancelled");
    await expect(act("resume")).rejects.toThrow(/Cannot resume/); await expect(act("retry")).rejects.toThrow(/cannot be retried/);
  });
  it("a stale revision is refused so two tabs cannot overwrite each other", async () => { await expect(act("pause", 99)).rejects.toThrow(/changed; reload/); });
  it("retry requeues only failed Telegram copies and resets their attempts", async () => {
    const rid = new ObjectId();
    rows["notifications"] = [base("Sent")]; rows["notification_recipients"] = [{ _id: rid, telegram_status: "failed" }];
    rows["notification_queue"] = [{ _id: new ObjectId(), recipient_id: String(rid), notification_id: sid, status: "failed", attempts: 3, error: "x" }, { _id: new ObjectId(), recipient_id: "s", notification_id: sid, status: "sent", attempts: 1 }];
    db = fakeDb(rows); await act("retry");
    expect(rows["notification_queue"]!.map(j => j.status)).toEqual(["retry", "sent"]);
    expect(rows["notification_queue"]![0]!.attempts).toBe(0); expect(rows["notification_recipients"]![0]!.telegram_status).toBe("pending");
  });
  it("retry with nothing failed is refused", async () => { await expect(act("retry")).rejects.toThrow(/No failed/); });
});
