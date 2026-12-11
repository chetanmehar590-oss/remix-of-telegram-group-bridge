// Step 15 security rules against an in-memory Mongo stand-in (mingo); never certifies live Atlas or Telegram.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Query } from "mingo";
import { ObjectId, type Db } from "mongodb";

const alerts: { event: string; userId: number; key: string }[] = [];
vi.mock("../../../worker/notification-core.mjs", () => ({ safeAutoNotify: vi.fn(async (_db: unknown, a: { event: string; userId: number; key: string }) => { if (!alerts.some(x => x.event === a.event && x.key === a.key)) alerts.push(a); return {}; }), queueSystemNotification: vi.fn(async () => ({})) }));
let db: Db;
vi.mock("./mongo.server", () => ({ withDb: (fn: (d: Db) => unknown) => fn(db), logActivity: async () => {} }));
vi.mock("./referrals.server", () => ({ attributeNewUser: async () => {} }));

const sec = await import("./security.server");
const { getSession, requireOwner } = await import("./http.server");
const { signSession } = await import("./telegram-auth");
const { mergeSecuritySettings, securitySettingsSchema, DEFAULT_SECURITY_SETTINGS, clientIp, describeDevice } = await import("./security");
const { Route: LoginRoute } = await import("../../routes/api/auth/telegram");

const OWNER = 1000000001, USER = 555, SECRET = "x".repeat(40), BOT = "123456:TEST_token";
process.env["OWNER_TELEGRAM_ID"] = String(OWNER); process.env["SESSION_SECRET"] = SECRET; process.env["TELEGRAM_BOT_TOKEN"] = BOT;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
function fakeDb(rows: Record<string, Row[]> = {}): Db {
  const match = (d: Row, f: Row) => new Query(f ?? {}).test(d);
  const apply = (d: Row, u: Row) => { Object.assign(d, u.$set ?? {}); for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number); };
  const seed = (f: Row) => Object.fromEntries(Object.entries(f).filter(([, v]) => v === null || typeof v !== "object" || v instanceof Date));
  return { command: async () => ({ ok: 1 }), collection(n: string) {
    rows[n] ??= []; const data = rows[n]!;
    return {
      findOne: async (f: Row = {}) => { const d = data.find(x => match(x, f)); return d ? { ...d } : null; },
      find(f: Row = {}) { let out = data.filter(x => match(x, f)); const c = { sort(o: Row) { const [k, v] = Object.entries(o)[0]!; out = [...out].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (v as number)); return c; }, limit(x: number) { out = out.slice(0, x); return c; }, toArray: async () => out.map(x => ({ ...x })) }; return c; },
      countDocuments: async (f: Row = {}) => data.filter(x => match(x, f)).length,
      insertOne: async (d: Row) => { if (d._id !== undefined && data.some(x => x._id === d._id)) throw Object.assign(new Error("dup"), { code: 11000 }); const r = { _id: new ObjectId(), ...d }; data.push(r); return { insertedId: r._id }; },
      updateOne: async (f: Row, u: Row, o: Row = {}) => { const d = data.find(x => match(x, f)); if (!d) { if (o.upsert) data.push({ _id: new ObjectId(), ...seed(f), ...u.$setOnInsert, ...u.$set }); return { matchedCount: 0 }; } apply(d, u); return { matchedCount: 1 }; },
      updateMany: async (f: Row, u: Row) => { const ds = data.filter(x => match(x, f)); ds.forEach(d => apply(d, u)); return { matchedCount: ds.length, modifiedCount: ds.length }; },
      findOneAndUpdate: async (f: Row, u: Row, o: Row = {}) => { let d = data.find(x => match(x, f)); let up = false; if (!d && o.upsert) { d = { ...seed(f), ...u.$setOnInsert }; data.push(d); up = true; } if (!d) return o.includeResultMetadata ? { value: null, lastErrorObject: {} } : null; apply(d, u); return o.includeResultMetadata ? { value: { ...d }, lastErrorObject: up ? { upserted: 1 } : {} } : { ...d }; },
    };
  } } as unknown as Db;
}
const UA = "Mozilla/5.0 (Linux; Android 14) Telegram-Android/11";
const req = (token: string, ua = UA, ip = "198.51.100.7") => new Request("https://app.test/api/me", { headers: { authorization: `Bearer ${token}`, "user-agent": ua, "x-forwarded-for": ip } });
async function session(tgId: number, sid = crypto.randomUUID(), opts: { minutes?: number } = {}) {
  const s = { ...DEFAULT_SECURITY_SETTINGS, sessionTimeoutMinutes: opts.minutes ?? 60 };
  await sec.createSession(db, { sid, tgId, isOwner: tgId === OWNER, ua: UA, ip: "198.51.100.7", initHash: `h-${sid}` }, s);
  return { sid, token: await signSession({ tgId, sid, exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET) };
}
const enc = new TextEncoder();
async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, data: string) { const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return crypto.subtle.sign("HMAC", k, enc.encode(data)); }
async function initData(user: object, token = BOT) {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: crypto.randomUUID(), user: JSON.stringify(user) });
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  p.set("hash", [...new Uint8Array(await hmac(await hmac(enc.encode("WebAppData"), token), dcs))].map(x => x.toString(16).padStart(2, "0")).join(""));
  return p.toString();
}
const login = (body: unknown, ip = "203.0.113.9") => (LoginRoute.options.server!.handlers as Record<string, (c: { request: Request }) => Promise<Response>>)["POST"]!({ request: new Request("https://app.test/api/auth/telegram", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "user-agent": UA, "x-forwarded-for": ip } }) });

beforeEach(() => { db = fakeDb({ users: [{ telegram_id: OWNER, account_status: "active" }, { telegram_id: USER, account_status: "active", username: "alice" }] }); alerts.length = 0; });

describe("security settings", () => {
  it("rejects values outside the hard limits", () => {
    expect(() => securitySettingsSchema.parse({ ...DEFAULT_SECURITY_SETTINGS, apiRateLimitPerMinute: 0 })).toThrow();
    expect(() => securitySettingsSchema.parse({ ...DEFAULT_SECURITY_SETTINGS, sessionTimeoutMinutes: 5 })).toThrow();
    expect(() => securitySettingsSchema.parse({ ...DEFAULT_SECURITY_SETTINGS, blockMinutes: 24 * 60 })).toThrow();
    expect(() => securitySettingsSchema.parse({ ...DEFAULT_SECURITY_SETTINGS, disableAuth: true })).toThrow();
  });
  it("falls back to safe defaults for a tampered stored record", () => {
    expect(mergeSecuritySettings({ maxLoginAttempts: 9999, apiRateLimitPerMinute: "off" })).toMatchObject({ maxLoginAttempts: 5, apiRateLimitPerMinute: 240 });
  });
  it("saving logs the change and alerts the Owner once", async () => {
    await sec.saveSecuritySettings(db, { tgId: OWNER }, { ...DEFAULT_SECURITY_SETTINGS, maxLoginAttempts: 4 });
    expect((await sec.loadSecuritySettings(db)).maxLoginAttempts).toBe(4);
    expect(alerts.filter(a => a.event === "security_changed")).toHaveLength(1);
  });
  it("reads client IP and device labels", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-forwarded-for": "<script>" }))).toBe("unknown");
    expect(describeDevice(UA)).toBe("Telegram · Android");
  });
});

describe("Owner authentication and sessions", () => {
  it("accepts a live session and recomputes Owner from the server-side ID", async () => {
    const { token } = await session(OWNER);
    const s = await requireOwner(req(token));
    expect(s.isOwner).toBe(true);
  });
  it("rejects a non-Owner on Owner routes even with a valid session", async () => {
    const { token } = await session(USER);
    await expect(requireOwner(req(token))).rejects.toMatchObject({ status: 403 });
  });
  it("rejects a forged token claiming the Owner ID", async () => {
    const { sid } = await session(USER);
    const forged = await signSession({ tgId: OWNER, sid, exp: Math.floor(Date.now() / 1000) + 3600 }, "wrong-secret-wrong-secret-wrong-secret");
    await expect(getSession(req(forged))).rejects.toThrow("Invalid session");
    const reSigned = await signSession({ tgId: OWNER, sid, exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
    await expect(getSession(req(reSigned))).rejects.toThrow("Session not found");
  });
  it("rejects a signed token without a stored session", async () => {
    const token = await signSession({ tgId: OWNER, sid: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
    await expect(getSession(req(token))).rejects.toThrow("Session not found");
  });
  it("rejects an expired server-side session", async () => {
    const { token, sid } = await session(OWNER);
    await db.collection("security_sessions").updateOne({ _id: sid as never }, { $set: { expires_at: new Date(Date.now() - 1000) } });
    await expect(getSession(req(token))).rejects.toThrow("Session expired");
  });
  it("revoked sessions stop working immediately and alert the Owner", async () => {
    const { token, sid } = await session(OWNER);
    await sec.revokeSession(db, { tgId: OWNER }, sid, "owner_revoked");
    await expect(getSession(req(token))).rejects.toThrow("revoked");
    expect(alerts.some(a => a.event === "security_session_revoked")).toBe(true);
  });
  it("revoke others keeps the current session", async () => {
    const a = await session(OWNER); const b = await session(OWNER); const c = await session(USER);
    const r = await sec.revokeSessions(db, { tgId: OWNER }, { exceptSid: a.sid, reason: "test" });
    expect(r.revoked).toBe(2);
    await expect(getSession(req(a.token))).resolves.toBeTruthy();
    await expect(getSession(req(b.token))).rejects.toThrow("revoked");
    await expect(getSession(req(c.token))).rejects.toThrow("revoked");
  });
  it("a stolen token used from another device is revoked as suspected hijacking", async () => {
    const { token } = await session(OWNER);
    await expect(getSession(req(token, "curl/8.0"))).rejects.toThrow("security");
    await expect(getSession(req(token))).rejects.toThrow("revoked");
    expect(alerts.some(a => a.event === "security_suspicious")).toBe(true);
  });
  it("rate limits API calls per session and alerts once", async () => {
    await sec.saveSecuritySettings(db, { tgId: OWNER }, { ...DEFAULT_SECURITY_SETTINGS, apiRateLimitPerMinute: 30 });
    const { token } = await session(USER);
    for (let i = 0; i < 30; i++) await getSession(req(token));
    await expect(getSession(req(token))).rejects.toMatchObject({ status: 429 });
    await expect(getSession(req(token))).rejects.toMatchObject({ status: 429 });
    expect(alerts.filter(a => a.event === "security_unusual_api")).toHaveLength(1);
  });
});

describe("login protection", () => {
  it("rejects invalid Telegram data and temporarily blocks the IP after the limit", async () => {
    for (let i = 0; i < 5; i++) expect((await login({ initData: await initData({ id: USER }, "999:other") })).status).toBe(401);
    expect(alerts.filter(a => a.event === "security_failed_logins")).toHaveLength(1);
    const ok = await login({ initData: await initData({ id: USER, username: "alice" }) });
    expect(ok.status).toBe(429);
    const block = await db.collection("login_attempts").findOne({ kind: "block" });
    expect(new Date(block!["until"]).getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 1000);
  });
  it("never locks out the verified Owner, and the Owner login is recorded and alerted", async () => {
    for (let i = 0; i < 6; i++) await login({ initData: "hash=bad&user=%7B%7D" });
    const r = await login({ initData: await initData({ id: OWNER, username: "owner" }) });
    expect(r.status).toBe(200);
    const body = await r.json() as { data: { token: string; isOwner: boolean } };
    expect(body.data.isOwner).toBe(true);
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=None; Max-Age=43200/);
    expect(alerts.some(a => a.event === "security_owner_login")).toBe(true);
    await expect(getSession(new Request("https://x/api", { headers: { authorization: `Bearer ${body.data.token}`, "user-agent": UA } }))).resolves.toMatchObject({ isOwner: true });
  });
  it("a fake Owner ID in initData without a valid signature is rejected", async () => {
    const good = await initData({ id: USER });
    const fake = good.replace(encodeURIComponent(`"id":${USER}`), encodeURIComponent(`"id":${OWNER}`));
    expect((await login({ initData: fake })).status).toBe(401);
  });
  it("initData of a logged-out session can't be replayed", async () => {
    const data = await initData({ id: USER, username: "alice" });
    const r = await login({ initData: data }); const { token } = (await r.json() as { data: { token: string } }).data;
    const s = await getSession(new Request("https://x/api", { headers: { authorization: `Bearer ${token}`, "user-agent": UA } }));
    await sec.revokeSession(db, { tgId: USER }, s!.sid, "logout");
    expect((await login({ initData: data })).status).toBe(401);
  });
});

describe("user security", () => {
  it("blocked users lose their sessions and can't sign in or use the API", async () => {
    const { token } = await session(USER);
    await sec.blockUser(db, { tgId: OWNER }, { userId: USER, reason: "spam links" });
    await expect(getSession(req(token))).rejects.toThrow("revoked");
    expect((await login({ initData: await initData({ id: USER }) })).status).toBe(403);
    expect(alerts.some(a => a.event === "security_user_blocked")).toBe(true);
    await sec.unblockUser(db, { tgId: OWNER }, USER);
    expect((await login({ initData: await initData({ id: USER }) })).status).toBe(200);
  });
  it("a temporary block lifts itself after it ends", async () => {
    await sec.blockUser(db, { tgId: OWNER }, { userId: USER, reason: "cool off", minutes: 5 });
    await expect(sec.assertUserAllowed(db, USER)).rejects.toMatchObject({ status: 403 });
    await expect(sec.assertUserAllowed(db, USER, new Date(Date.now() + 6 * 60_000))).resolves.toBeUndefined();
    expect((await db.collection("users").findOne({ telegram_id: USER }))!["account_status"]).toBe("active");
  });
  it("the Owner can't be blocked or disabled", async () => {
    await expect(sec.blockUser(db, { tgId: OWNER }, { userId: OWNER, reason: "oops" })).rejects.toMatchObject({ status: 400 });
    await expect(sec.disableUser(db, { tgId: OWNER }, { userId: OWNER, reason: "oops" })).rejects.toMatchObject({ status: 400 });
  });
  it("permanently disabled accounts can't be unblocked or sign in", async () => {
    await sec.disableUser(db, { tgId: OWNER }, { userId: USER, reason: "fraud" });
    await expect(sec.unblockUser(db, { tgId: OWNER }, USER)).rejects.toMatchObject({ status: 409 });
    expect((await login({ initData: await initData({ id: USER }) })).status).toBe(403);
  });
  it("search finds users by Telegram ID or username and escapes regex input", async () => {
    expect((await sec.searchUsers(db, String(USER)))[0]?.username).toBe("alice");
    expect((await sec.searchUsers(db, "@ali"))[0]?.telegram_id).toBe(USER);
    expect(await sec.searchUsers(db, ".*")).toHaveLength(0);
  });
});
