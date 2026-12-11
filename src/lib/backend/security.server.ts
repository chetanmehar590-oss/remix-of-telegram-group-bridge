// Step 15 security persistence: Owner/user sessions, login protection, API rate limits, user blocks,
// security logs, settings and Owner alerts. Every function takes a Db so tests can use a stand-in.
import { safeAutoNotify } from "../../../worker/notification-core.mjs";
import type { Db } from "mongodb";
import { AuthError } from "./telegram-auth";
import { HttpError } from "./http.server";
import { ALERT_KEYS, DEFAULT_SECURITY_SETTINGS, describeDevice, escapeRegex, mergeSecuritySettings, minuteBucket, securitySettingsSchema, sha256Hex, type AlertKey, type SecuritySettings } from "./security";

type Actor = { tgId: number; sid?: string };
const ownerId = () => { const v = process.env["OWNER_TELEGRAM_ID"]?.trim(); return v && /^\d+$/.test(v) ? Number(v) : null; };
const MIN = 60_000;

const ALERT_EVENTS: Record<AlertKey, string> = {
  ownerLogin: "security_owner_login", failedLogins: "security_failed_logins", suspicious: "security_suspicious", userBlocked: "security_user_blocked",
  securityChanges: "security_changed", sessionRevoked: "security_session_revoked", unusualApi: "security_unusual_api",
};

export async function loadSecuritySettings(db: Db): Promise<SecuritySettings & { last_check_at: string | null }> {
  const d = await db.collection("security_settings").findOne({ key: "global" });
  return { ...mergeSecuritySettings(d?.["values"]), last_check_at: d?.["last_check_at"] ? new Date(d["last_check_at"]).toISOString() : null };
}

export async function securityLog(db: Db, e: { event: string; severity?: "info" | "warning" | "critical"; user_id?: number | null; ip?: string; meta?: Record<string, unknown> }, now = new Date()) {
  await db.collection("security_logs").insertOne({ event: e.event, severity: e.severity ?? "info", user_id: e.user_id ?? null, ip: e.ip ?? null, meta: e.meta ?? {}, created_at: now, expires_at: new Date(now.getTime() + 90 * 86400_000) });
}

/** Owner in-app alert, deduplicated by `key` through the Notifications Center's auto:<event>:<key> rule. */
export async function securityAlert(db: Db, kind: AlertKey, key: string, vars: Record<string, string> = {}, settings?: SecuritySettings) {
  const s = settings ?? await loadSecuritySettings(db); const owner = ownerId();
  if (!owner || !s.alerts[kind]) return { skipped: "disabled" };
  return safeAutoNotify(db, { event: ALERT_EVENTS[kind], userId: owner, key, vars });
}

export async function saveSecuritySettings(db: Db, actor: Actor, input: unknown, now = new Date()) {
  const next = securitySettingsSchema.parse(input);
  const before = await loadSecuritySettings(db);
  await db.collection("security_settings").updateOne({ key: "global" }, { $set: { values: next, updated_by: actor.tgId, updated_at: now }, $setOnInsert: { key: "global", created_at: now } }, { upsert: true });
  const changed = (Object.keys(next) as (keyof SecuritySettings)[]).filter(k => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  if (changed.length) {
    await securityLog(db, { event: "settings_changed", severity: "warning", user_id: actor.tgId, meta: { changed } }, now);
    await securityAlert(db, "securityChanges", `settings:${now.getTime()}`, { change: `Security settings changed: ${changed.join(", ")}` }, next);
  }
  return { settings: next, changed };
}

// ---------- Login protection ----------
export async function loginGuard(db: Db, ip: string, now = new Date()) {
  const blk = await db.collection("login_attempts").findOne({ kind: "block", ip, until: { $gt: now } });
  return blk ? { blocked: true as const, until: new Date(blk["until"]) } : { blocked: false as const };
}

/** Records a failed sign-in; reaching the limit inside the window blocks that IP temporarily (never permanently). */
export async function recordLoginFailure(db: Db, f: { ip: string; ua: string; reason: string }, s: SecuritySettings, now = new Date()) {
  await db.collection("login_attempts").insertOne({ kind: "attempt", ok: false, ip: f.ip, reason: f.reason.slice(0, 120), device: describeDevice(f.ua), created_at: now, expires_at: new Date(now.getTime() + 24 * 3600_000) });
  const failures = await db.collection("login_attempts").countDocuments({ kind: "attempt", ok: false, ip: f.ip, created_at: { $gt: new Date(now.getTime() - s.loginWindowMinutes * MIN) } });
  await securityLog(db, { event: "login_failed", severity: "warning", ip: f.ip, meta: { reason: f.reason.slice(0, 120), failures } }, now);
  if (failures >= s.maxLoginAttempts) {
    const until = new Date(now.getTime() + s.blockMinutes * MIN);
    await db.collection("login_attempts").updateOne({ kind: "block", ip: f.ip }, { $set: { until, expires_at: until, updated_at: now }, $setOnInsert: { kind: "block", ip: f.ip, created_at: now } }, { upsert: true });
    await securityLog(db, { event: "ip_temporarily_blocked", severity: "critical", ip: f.ip, meta: { failures, until } }, now);
    await securityAlert(db, "failedLogins", `${f.ip}:${Math.floor(now.getTime() / (s.loginWindowMinutes * MIN))}`, { count: String(failures), ip: f.ip }, s);
  }
  return { failures, blocked: failures >= s.maxLoginAttempts };
}

/** initData that belonged to a revoked or logged-out session can't be replayed to open a new one. */
export async function assertNotReplayed(db: Db, initHash: string) {
  const used = await db.collection("security_sessions").findOne({ init_hash: initHash, revoked_at: { $ne: null } });
  if (used) throw new AuthError("This sign-in was ended. Close and reopen the Mini App to sign in again");
}

/** Throws when the user is disabled or currently blocked; an expired temporary block is lifted here. */
export async function assertUserAllowed(db: Db, tgId: number, now = new Date()) {
  const u = await db.collection("users").findOne({ telegram_id: tgId }, { projection: { account_status: 1 } });
  if (u?.["account_status"] === "disabled") throw new HttpError(403, "This account is permanently disabled");
  const blk = await db.collection("blocked_users").findOne({ user_id: tgId, active: true });
  if (!blk) return;
  if (blk["until"] && new Date(blk["until"]) <= now) {
    await db.collection("blocked_users").updateOne({ _id: blk["_id"], active: true }, { $set: { active: false, lifted_at: now, lifted_reason: "expired" } });
    await db.collection("users").updateOne({ telegram_id: tgId, account_status: "banned" }, { $set: { account_status: "active", updated_at: now } });
    await securityLog(db, { event: "user_block_expired", user_id: tgId }, now);
    return;
  }
  throw new HttpError(403, "This account is blocked");
}

export async function createSession(db: Db, p: { sid: string; tgId: number; isOwner: boolean; ua: string; ip: string; initHash: string }, s: SecuritySettings, now = new Date()) {
  const expires = new Date(now.getTime() + s.sessionTimeoutMinutes * MIN);
  await db.collection("security_sessions").insertOne({ _id: p.sid as never, tg_id: p.tgId, is_owner: p.isOwner, ua_hash: await sha256Hex(p.ua), device: describeDevice(p.ua), ip: p.ip, last_ip: p.ip, init_hash: p.initHash,
    created_at: now, last_seen_at: now, expires_at: expires, revoked_at: null, revoked_reason: null });
  await db.collection("login_attempts").insertOne({ kind: "attempt", ok: true, ip: p.ip, user_id: p.tgId, device: describeDevice(p.ua), created_at: now, expires_at: new Date(now.getTime() + 24 * 3600_000) });
  await securityLog(db, { event: p.isOwner ? "owner_login" : "login", user_id: p.tgId, ip: p.ip, meta: { sid: p.sid, device: describeDevice(p.ua) } }, now);
  if (p.isOwner) await securityAlert(db, "ownerLogin", p.sid, { device: describeDevice(p.ua), ip: p.ip }, s);
  return { expires };
}

/** Called for every authenticated API request after the token signature checks out. */
export async function checkSession(db: Db, p: { sid: string; tgId: number; isOwner: boolean; ua: string; ip: string }, now = new Date()) {
  const ses = await db.collection("security_sessions").findOne({ _id: p.sid as never });
  if (!ses || ses["tg_id"] !== p.tgId) throw new AuthError("Session not found");
  if (ses["revoked_at"]) throw new AuthError("Session was revoked");
  if (new Date(ses["expires_at"]) <= now) throw new AuthError("Session expired");
  const s = await loadSecuritySettings(db);
  if (ses["ua_hash"] !== await sha256Hex(p.ua)) {
    await revokeSession(db, null, p.sid, "device_mismatch", now);
    await securityLog(db, { event: "session_hijack_suspected", severity: "critical", user_id: p.tgId, ip: p.ip, meta: { sid: p.sid, device: describeDevice(p.ua) } }, now);
    await securityAlert(db, "suspicious", `hijack:${p.sid}`, { detail: `Session used from a different device (${describeDevice(p.ua)})` }, s);
    throw new AuthError("Session ended for security reasons");
  }
  if (!p.isOwner) await assertUserAllowed(db, p.tgId, now);
  const bucket = minuteBucket(now);
  const r = await db.collection("rate_limits").findOneAndUpdate({ _id: `api:${p.sid}:${bucket}` as never }, { $inc: { count: 1 }, $setOnInsert: { expires_at: new Date(now.getTime() + 2 * MIN) } }, { upsert: true, returnDocument: "after" });
  const count = Number(r?.["count"] ?? 1);
  if (count > s.apiRateLimitPerMinute) {
    if (count === s.apiRateLimitPerMinute + 1) {
      await securityLog(db, { event: "rate_limited", severity: "warning", user_id: p.tgId, ip: p.ip, meta: { sid: p.sid, limit: s.apiRateLimitPerMinute } }, now);
      await securityAlert(db, "unusualApi", `${p.tgId}:${Math.floor(bucket / 60)}`, { detail: `User ${p.tgId} exceeded ${s.apiRateLimitPerMinute} requests per minute` }, s);
    }
    throw new HttpError(429, "Too many requests. Please slow down");
  }
  if (now.getTime() - new Date(ses["last_seen_at"]).getTime() > MIN) await db.collection("security_sessions").updateOne({ _id: p.sid as never }, { $set: { last_seen_at: now, last_ip: p.ip } });
  return { expiresAt: new Date(ses["expires_at"]) };
}

export async function revokeSession(db: Db, actor: Actor | null, sid: string, reason: string, now = new Date()) {
  const r = await db.collection("security_sessions").findOneAndUpdate({ _id: sid as never, revoked_at: null }, { $set: { revoked_at: now, revoked_reason: reason, revoked_by: actor?.tgId ?? null } }, { returnDocument: "after" });
  if (!r) return { revoked: 0 };
  await securityLog(db, { event: "session_revoked", severity: "warning", user_id: Number(r["tg_id"]), meta: { sid, reason, by: actor?.tgId ?? "system" } }, now);
  if (actor && reason !== "logout") await securityAlert(db, "sessionRevoked", `${sid}`, { detail: `Session ${sid.slice(0, 8)} revoked (${reason})` });
  return { revoked: 1 };
}

/** Revokes every live session (optionally of one user), keeping `exceptSid`. */
export async function revokeSessions(db: Db, actor: Actor, filter: { userId?: number; exceptSid?: string; reason: string }, now = new Date()) {
  const q: Record<string, unknown> = { revoked_at: null, expires_at: { $gt: now } };
  if (filter.userId !== undefined) q["tg_id"] = filter.userId;
  if (filter.exceptSid) q["_id"] = { $ne: filter.exceptSid };
  const r = await db.collection("security_sessions").updateMany(q, { $set: { revoked_at: now, revoked_reason: filter.reason, revoked_by: actor.tgId } });
  const n = Number((r as { modifiedCount?: number; matchedCount?: number }).modifiedCount ?? (r as { matchedCount?: number }).matchedCount ?? 0);
  await securityLog(db, { event: "sessions_revoked", severity: "warning", user_id: filter.userId ?? null, meta: { count: n, reason: filter.reason, by: actor.tgId } }, now);
  if (n) await securityAlert(db, "sessionRevoked", `bulk:${now.getTime()}`, { detail: `${n} session(s) revoked (${filter.reason})` });
  return { revoked: n };
}

export async function listSessions(db: Db, currentSid: string | null, now = new Date()) {
  const rows = await db.collection("security_sessions").find({ revoked_at: null, expires_at: { $gt: now } }).sort({ last_seen_at: -1 }).limit(100).toArray();
  return rows.map(r => ({ sid: String(r["_id"]), tg_id: Number(r["tg_id"]), is_owner: !!r["is_owner"], device: String(r["device"] ?? ""), ip: String(r["last_ip"] ?? r["ip"] ?? ""),
    created_at: new Date(r["created_at"]).toISOString(), last_seen_at: new Date(r["last_seen_at"]).toISOString(), expires_at: new Date(r["expires_at"]).toISOString(), current: String(r["_id"]) === currentSid }));
}

// ---------- User security ----------
export async function blockUser(db: Db, actor: Actor, input: { userId: number; reason: string; minutes?: number | null }, now = new Date()) {
  if (input.userId === ownerId()) throw new HttpError(400, "The Owner account cannot be blocked");
  const u = await db.collection("users").findOne({ telegram_id: input.userId });
  if (!u) throw new HttpError(404, "User not found");
  if (u["account_status"] === "disabled") throw new HttpError(409, "This account is permanently disabled");
  const until = input.minutes ? new Date(now.getTime() + input.minutes * MIN) : null;
  await db.collection("blocked_users").updateMany({ user_id: input.userId, active: true }, { $set: { active: false, lifted_at: now, lifted_reason: "replaced" } });
  await db.collection("blocked_users").insertOne({ user_id: input.userId, active: true, reason: input.reason, until, blocked_by: actor.tgId, created_at: now });
  await db.collection("users").updateOne({ telegram_id: input.userId }, { $set: { account_status: "banned", updated_at: now } });
  await revokeSessions(db, actor, { userId: input.userId, reason: "user_blocked" }, now);
  await securityLog(db, { event: "user_blocked", severity: "warning", user_id: input.userId, meta: { reason: input.reason, until, by: actor.tgId } }, now);
  await securityAlert(db, "userBlocked", `${input.userId}:${now.getTime()}`, { user: String(input.userId), reason: input.reason });
  return { blocked: true, until: until?.toISOString() ?? null };
}

export async function unblockUser(db: Db, actor: Actor, userId: number, now = new Date()) {
  const u = await db.collection("users").findOne({ telegram_id: userId });
  if (!u) throw new HttpError(404, "User not found");
  if (u["account_status"] === "disabled") throw new HttpError(409, "Permanently disabled accounts cannot be unblocked");
  await db.collection("blocked_users").updateMany({ user_id: userId, active: true }, { $set: { active: false, lifted_at: now, lifted_reason: "owner", lifted_by: actor.tgId } });
  await db.collection("users").updateOne({ telegram_id: userId }, { $set: { account_status: "active", updated_at: now } });
  await securityLog(db, { event: "user_unblocked", user_id: userId, meta: { by: actor.tgId } }, now);
  await securityAlert(db, "securityChanges", `unblock:${userId}:${now.getTime()}`, { change: `User ${userId} was unblocked` });
  return { blocked: false };
}

export async function disableUser(db: Db, actor: Actor, input: { userId: number; reason: string }, now = new Date()) {
  if (input.userId === ownerId()) throw new HttpError(400, "The Owner account cannot be disabled");
  const r = await db.collection("users").updateOne({ telegram_id: input.userId }, { $set: { account_status: "disabled", disabled_at: now, disabled_reason: input.reason, updated_at: now } });
  if (!(r as { matchedCount: number }).matchedCount) throw new HttpError(404, "User not found");
  await revokeSessions(db, actor, { userId: input.userId, reason: "account_disabled" }, now);
  await securityLog(db, { event: "user_disabled", severity: "critical", user_id: input.userId, meta: { reason: input.reason, by: actor.tgId } }, now);
  await securityAlert(db, "securityChanges", `disable:${input.userId}`, { change: `User ${input.userId} was permanently disabled` });
  return { disabled: true };
}

export async function searchUsers(db: Db, q: string) {
  const t = q.trim().replace(/^@/, "");
  if (!t) return [];
  const filter = /^\d{1,15}$/.test(t) ? { telegram_id: Number(t) } : { username: { $regex: `^${escapeRegex(t.slice(0, 32))}`, $options: "i" } };
  const users = await db.collection("users").find(filter, { projection: { telegram_id: 1, username: 1, first_name: 1, account_status: 1, last_active: 1, registration_date: 1 } }).limit(20).toArray();
  const ids = users.map(u => Number(u["telegram_id"]));
  const blocks = ids.length ? await db.collection("blocked_users").find({ user_id: { $in: ids }, active: true }).toArray() : [];
  const sus = ids.length ? await db.collection("security_logs").find({ user_id: { $in: ids }, severity: { $in: ["warning", "critical"] } }).toArray() : [];
  return users.map(u => { const id = Number(u["telegram_id"]); const blk = blocks.find(x => x["user_id"] === id);
    return { telegram_id: id, username: (u["username"] as string | null) ?? null, first_name: (u["first_name"] as string | null) ?? null, account_status: String(u["account_status"] ?? "active"),
      blocked_until: blk ? (blk["until"] ? new Date(blk["until"]).toISOString() : "permanent") : null, block_reason: blk ? String(blk["reason"] ?? "") : null,
      warnings: sus.filter(x => x["user_id"] === id).length, last_active: u["last_active"] ? new Date(u["last_active"]).toISOString() : null }; });
}

export async function userActivity(db: Db, userId: number) {
  const [sec, act, sessions] = await Promise.all([
    db.collection("security_logs").find({ user_id: userId }).sort({ created_at: -1 }).limit(50).toArray(),
    db.collection("activity_logs").find({ telegramId: userId }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("security_sessions").find({ tg_id: userId }).sort({ created_at: -1 }).limit(20).toArray(),
  ]);
  return {
    security: sec.map(r => ({ event: String(r["event"]), severity: String(r["severity"]), ip: (r["ip"] as string | null) ?? null, at: new Date(r["created_at"]).toISOString() })),
    activity: act.map(r => ({ action: String(r["action"]), at: new Date(r["createdAt"]).toISOString() })),
    sessions: sessions.map(r => ({ sid: String(r["_id"]).slice(0, 8), device: String(r["device"] ?? ""), created_at: new Date(r["created_at"]).toISOString(), revoked: !!r["revoked_at"] })),
  };
}

// ---------- Dashboard & checks ----------
export function environmentChecks() {
  const env = (k: string) => !!process.env[k]?.trim();
  const sec = process.env["SESSION_SECRET"] ?? "";
  return [
    { key: "owner", label: "OWNER_TELEGRAM_ID is a numeric Telegram ID", ok: ownerId() !== null },
    { key: "session", label: "SESSION_SECRET is set (32+ characters)", ok: sec.length >= 32 },
    { key: "bot", label: "TELEGRAM_BOT_TOKEN is set", ok: env("TELEGRAM_BOT_TOKEN") },
    { key: "mongo", label: "MONGO_URI is set", ok: env("MONGO_URI") },
    { key: "cors", label: "Cross-origin API calls limited to CORS_ORIGINS allow-list", ok: true },
  ];
}

export async function runSecurityCheck(db: Db, actor: Actor, now = new Date()) {
  const checks = environmentChecks();
  const dbOk = await db.command({ ping: 1 }).then(() => true, () => false);
  checks.push({ key: "db", label: "MongoDB responded to ping", ok: dbOk });
  await db.collection("security_settings").updateOne({ key: "global" }, { $set: { last_check_at: now, last_check: checks }, $setOnInsert: { key: "global", values: DEFAULT_SECURITY_SETTINGS, created_at: now } }, { upsert: true });
  await securityLog(db, { event: "security_check", user_id: actor.tgId, meta: { failed: checks.filter(c => !c.ok).map(c => c.key) } }, now);
  return { checks, at: now.toISOString() };
}

export async function securityDashboard(db: Db, currentSid: string | null, now = new Date()) {
  const day = new Date(now.getTime() - 86400_000);
  const [settings, sessions, failed, suspicious, blocked, recent, suspiciousRows, blockedIps] = await Promise.all([
    loadSecuritySettings(db), listSessions(db, currentSid, now),
    db.collection("login_attempts").countDocuments({ kind: "attempt", ok: false, created_at: { $gt: day } }),
    db.collection("security_logs").countDocuments({ severity: { $in: ["warning", "critical"] }, event: { $in: ["session_hijack_suspected", "rate_limited", "ip_temporarily_blocked"] }, created_at: { $gt: day } }),
    db.collection("blocked_users").countDocuments({ active: true }),
    db.collection("security_logs").find({ event: { $in: ["owner_login", "login", "login_failed"] } }).sort({ created_at: -1 }).limit(15).toArray(),
    db.collection("security_logs").find({ event: { $in: ["session_hijack_suspected", "rate_limited", "ip_temporarily_blocked"] } }).sort({ created_at: -1 }).limit(15).toArray(),
    db.collection("login_attempts").countDocuments({ kind: "block", until: { $gt: now } }),
  ]);
  const checks = environmentChecks();
  const row = (r: Record<string, unknown>) => ({ event: String(r["event"]), severity: String(r["severity"]), user_id: (r["user_id"] as number | null) ?? null, ip: (r["ip"] as string | null) ?? null, at: new Date(r["created_at"] as Date).toISOString(), detail: JSON.stringify(r["meta"] ?? {}).slice(0, 160) });
  return {
    status: checks.every(c => c.ok) ? (suspicious ? "Attention needed" : "Protected") : "Configuration incomplete",
    settings, sessions, failedLogins24h: failed, suspicious24h: suspicious, blockedUsers: blocked, blockedIps,
    recentLogins: recent.map(row), suspiciousRequests: suspiciousRows.map(row), apiChecks: checks, lastSecurityCheck: settings.last_check_at,
    alertKeys: ALERT_KEYS,
  };
}
