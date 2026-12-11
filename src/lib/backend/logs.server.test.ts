// Step 16 Logs & Reports against an in-memory Mongo stand-in (mingo); never certifies live Atlas.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Query, Aggregator } from "mingo";
import { ObjectId, type Db } from "mongodb";

let db: Db;
vi.mock("./mongo.server", () => ({ withDb: (fn: (d: Db) => unknown) => fn(db), logActivity: async () => {} }));
vi.mock("./security.server", () => ({ checkSession: async () => ({}) }));
const L = await import("./logs.server");
const { parseLogQuery, sanitize, toCsv } = await import("./logs");
const { purgeLogs } = await import("../../../worker/logs-retention.mjs");
const { signSession } = await import("./telegram-auth");
const { Route: ListRoute } = await import("../../routes/api/admin/logs/index");
const { Route: ExportRoute } = await import("../../routes/api/admin/logs/export");
const { Route: MeRoute } = await import("../../routes/api/me/activity");

const OWNER = 1000000001, A = 501, B = 502, SECRET = "s".repeat(40);
process.env["OWNER_TELEGRAM_ID"] = String(OWNER); process.env["SESSION_SECRET"] = SECRET;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const UNIQUE: Record<string, string[][]> = { system_error_logs: [["fingerprint", "minute"]], forwarding_logs: [["dedupe_key"]] };
function fakeDb(rows: Record<string, Row[]>): Db {
  const match = (d: Row, f: Row) => new Query(f ?? {}).test(d);
  const dup = (n: string, d: Row) => (UNIQUE[n] ?? []).some(ks => ks.every(k => d[k] != null) && rows[n]!.some(o => ks.every(k => String(o[k]) === String(d[k]))));
  return { collection(n: string) {
    rows[n] ??= []; const data = rows[n]!;
    return {
      findOne: async (f: Row = {}) => data.find(x => match(x, f)) ?? null,
      find(f: Row = {}) { let out = data.filter(x => match(x, f)); const c = { sort(o: Row) { const [k, v] = Object.entries(o)[0]!; out = [...out].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (v as number)); return c; }, skip(x: number) { out = out.slice(x); return c; }, limit(x: number) { out = out.slice(0, x); return c; }, toArray: async () => out }; return c; },
      countDocuments: async (f: Row = {}) => data.filter(x => match(x, f)).length,
      aggregate: (p: Row[]) => ({ toArray: async () => new Aggregator(p).run(data) }),
      insertOne: async (d: Row) => { if (dup(n, d)) throw Object.assign(new Error("dup"), { code: 11000 }); data.push({ _id: new ObjectId(), ...d }); return {}; },
      updateOne: async (f: Row, u: Row, o: Row = {}) => { let d = data.find(x => match(x, f)); if (!d) { if (!o.upsert) return { matchedCount: 0 }; d = { ...f, ...u.$setOnInsert }; data.push(d); } Object.assign(d, u.$set ?? {}); for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number); return { matchedCount: 1 }; },
      deleteMany: async (f: Row) => { const keep = data.filter(x => !match(x, f)); const n = data.length - keep.length; data.splice(0, data.length, ...keep); return { deletedCount: n }; },
    };
  } } as unknown as Db;
}
const day = (s: string) => new Date(`${s}T12:00:00Z`);
beforeEach(() => {
  const acts: Row[] = Array.from({ length: 30 }, (_, i) => ({ telegramId: i % 2 ? A : B, action: i % 3 ? "login" : "group_add", meta: { session: "abc", chat: "-100" }, createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 6), 10, i)) }));
  db = fakeDb({ users: [{ telegram_id: A, username: "alice" }, { telegram_id: B, username: "bob" }], activity_logs: acts,
    forwarding_logs: [{ ownerTelegramId: A, status: "sent", taskId: "t1", targetChatId: "-1002", sourceChatId: "-1001", sentMessageIds: [9], attempts: 1, createdAt: day("2026-12-02") }, { ownerTelegramId: A, status: "retry", floodWait: true, message: "FLOOD_WAIT_37", attempts: 2, createdAt: day("2026-12-03") }],
    forwarding_queue: [{ status: "sent" }, { status: "sent" }, { status: "failed" }, { status: "unknown" }, { status: "queued" }],
    broadcasts: [{ title: "Hi", status: "Completed", recipient_count: 10, delivered_count: 8, failed_count: 1, owner_id: OWNER, created_at: day("2026-12-01"), started_at: day("2026-12-01") }, { title: "X", status: "Cancelled", recipient_count: 4, delivered_count: 0, failed_count: 0, owner_id: OWNER, created_at: day("2026-12-02") }],
    scheduled_tasks: [{ status: "completed" }, { status: "failed" }, { status: "paused" }],
    transactions: [{ telegramId: A, type: "deposit", amount: 100, status: "success", reason: "=HYPERLINK(\"x\")", createdAt: day("2026-12-01") }],
  });
});

describe("queries, filters and pagination", () => {
  it("validates query parameters", () => {
    expect(parseLogQuery(new URLSearchParams("kind=forwarding&page=2&size=10&q="))).toMatchObject({ kind: "forwarding", page: 2, size: 10 });
    expect(() => parseLogQuery(new URLSearchParams("kind=users"))).toThrow();
    expect(() => parseLogQuery(new URLSearchParams("size=5000"))).toThrow();
  });
  it("paginates real records with totals", async () => {
    const p1 = await L.listLogs(db, parseLogQuery({ size: "10" })); const p3 = await L.listLogs(db, parseLogQuery({ size: "10", page: "3" }));
    expect([p1.total, p1.pages, p1.rows.length, p3.rows.length]).toEqual([30, 3, 10, 10]);
    expect(p1.rows[0]!["time"]! > p3.rows[9]!["time"]!).toBe(true);
    const asc = await L.listLogs(db, parseLogQuery({ size: "5", dir: "asc" }));
    expect(String(asc.rows[0]!["time"]) <= String(asc.rows[4]!["time"])).toBe(true);
  });
  it("searches by Telegram ID, username, type and date range", async () => {
    expect((await L.listLogs(db, parseLogQuery({ q: String(A), size: "100" }))).total).toBe(15);
    expect((await L.listLogs(db, parseLogQuery({ q: "@bob", size: "100" }))).total).toBe(15);
    expect((await L.listLogs(db, parseLogQuery({ q: "nobody", size: "100" }))).total).toBe(0);
    expect((await L.listLogs(db, parseLogQuery({ type: "group_add", size: "100" }))).total).toBe(10);
    expect((await L.listLogs(db, parseLogQuery({ from: "2026-12-01", to: "2026-12-01", size: "100" }))).total).toBe(5);
    await expect(L.listLogs(db, parseLogQuery({ from: "2026-12-05", to: "2026-12-01" }))).rejects.toMatchObject({ status: 400 });
  });
  it("filters forwarding by status and success/failure and shows FloodWait details", async () => {
    const ok = await L.listLogs(db, parseLogQuery({ kind: "forwarding", outcome: "success" }));
    expect(ok.rows).toHaveLength(1); expect(ok.rows[0]).toMatchObject({ source_chat: "-1001", target_chat: "-1002", sent_message_ids: "9", status: "sent" });
    const bad = await L.listLogs(db, parseLogQuery({ kind: "forwarding", outcome: "failure" }));
    expect(bad.rows[0]).toMatchObject({ flood_wait: true, attempts: 2 });
  });
  it("redacts credentials in log details", async () => {
    const r = await L.listLogs(db, parseLogQuery({ size: "5" }));
    expect(r.rows[0]!["details"]).toMatchObject({ session: "[redacted]", chat: "-100" });
    expect(sanitize({ nested: { botToken: "x", note: "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, uri: "mongodb+srv://u:p@h/db" })).toEqual({ nested: { botToken: "[redacted]", note: "[redacted]" }, uri: "[redacted]" });
  });
});

describe("dashboard summary", () => {
  it("counts only database records", async () => {
    const s = await L.logsSummary(db);
    expect(s).toMatchObject({ activities: 30, forwardingLogs: 2, successfulMessages: 2, failedMessages: 2, broadcasts: 2, scheduledTasks: 3 });
    expect(s.broadcastTotals).toEqual({ recipients: 14, delivered: 8, failed: 1, pending: 5, cancelled: 1, deliveryPercent: 57.1 });
    expect(s.scheduler).toMatchObject({ completed: 1, failed: 1, paused: 1 });
  });
  it("broadcast rows compute pending and delivery percent", async () => {
    const r = await L.listLogs(db, parseLogQuery({ kind: "broadcasts", dir: "asc" }));
    expect(r.rows[0]).toMatchObject({ recipients: 10, delivered: 8, failed: 1, pending: 1, delivery_percent: 80 });
  });
});

describe("CSV export", () => {
  it("escapes formulas and quotes and records the export", async () => {
    expect(toCsv(["a", "b"], [{ a: "=1+1", b: 'say "hi", ok' }])).toBe('a,b\n\'=1+1,"say ""hi"", ok"');
    const r = await L.exportLogs(db, OWNER, parseLogQuery({ kind: "transactions" }));
    expect(r.rows).toBe(1); expect(r.csv.split("\n")[1]).toContain("'=HYPERLINK");
    expect(await db.collection("report_exports").countDocuments({ kind: "transactions", owner_id: OWNER })).toBe(1);
  });
});

describe("authorization and privacy", () => {
  const call = async (route: { options: { server?: { handlers?: unknown } } }, url: string, tgId?: number) => {
    const headers: Record<string, string> = {};
    if (tgId) headers["authorization"] = `Bearer ${await signSession({ tgId, sid: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
    return (route.options.server!.handlers as Record<string, (c: { request: Request }) => Promise<Response>>)["GET"]!({ request: new Request(url, { headers }) });
  };
  it("Owner-only list and export reject users and anonymous callers", async () => {
    expect((await call(ListRoute, "https://x/api/admin/logs")).status).toBe(401);
    expect((await call(ListRoute, "https://x/api/admin/logs", A)).status).toBe(403);
    expect((await call(ExportRoute, "https://x/api/admin/logs/export?kind=security", A)).status).toBe(403);
    expect((await call(ListRoute, "https://x/api/admin/logs?kind=activity", OWNER)).status).toBe(200);
    const ex = await call(ExportRoute, "https://x/api/admin/logs/export?kind=activity", OWNER);
    expect(ex.headers.get("content-type")).toContain("text/csv");
  });
  it("users see only their own activity, without internal details", async () => {
    const r = await call(MeRoute, "https://x/api/me/activity", A);
    const body = await r.json() as { data: { total: number; rows: Record<string, unknown>[] } };
    expect(body.data.total).toBe(15); expect(body.data.rows.every(x => !("meta" in x) && !("telegramId" in x))).toBe(true);
  });
});

describe("error capture, worker dedupe and retention", () => {
  it("API errors are deduplicated per minute and sanitized", async () => {
    const now = new Date("2026-12-06T10:00:10Z");
    for (let i = 0; i < 3; i++) await L.recordApiError(db, { method: "GET", route: "/api/me/groups/65a1b2c3d4e5f6a7b8c9d0e1", status: 500, message: "boom mongodb://u:p@h" }, now);
    const rows = await db.collection("system_error_logs").find({}).toArray();
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ count: 3, route: "/api/me/groups/:id", message: "boom [redacted]" });
  });
  it("forwarding outcome logs are unique per job attempt (restart-safe)", async () => {
    const log = { taskId: "t", dedupe_key: "job:1:2:failed", createdAt: new Date() };
    await db.collection("forwarding_logs").insertOne(log);
    await expect(db.collection("forwarding_logs").insertOne({ ...log })).rejects.toMatchObject({ code: 11000 });
  });
  it("retention purges only entries older than the configured days and rejects unsafe values", async () => {
    await L.saveRetention(db, OWNER, { activity_logs: 7, forwarding_logs: 180, broadcast_logs: 180, task_execution_logs: 180, system_logs: 90 });
    await expect(L.saveRetention(db, OWNER, { activity_logs: 1, forwarding_logs: 180, broadcast_logs: 180, task_execution_logs: 180, system_logs: 90 })).rejects.toMatchObject({ status: 400 });
    const before = await db.collection("activity_logs").countDocuments({});
    const r = await purgeLogs(db, new Date("2026-12-10T00:00:00Z"));
    expect(r["activity_logs"]).toBe(before - await db.collection("activity_logs").countDocuments({}));
    expect(await db.collection("activity_logs").countDocuments({ createdAt: { $lt: new Date("2026-12-03T00:00:00Z") } })).toBe(0);
    expect(await db.collection("transactions").countDocuments({})).toBe(1);
  });
});
