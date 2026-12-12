// MongoDB operations for Owner User Management. Every write is logged to activity_logs.
import type { Db, Document, Filter } from "mongodb";
import { HttpError } from "./http.server";
import { logActivity } from "./mongo.server";
import { effectiveLimits, effectiveStatus, INACTIVE_AFTER_DAYS, periodStarts, type ForwardingLimits, type UserAction } from "./users";
import { accountOptions, assignedAccounts, authorizationFor, authorizationHistory, authorizationMap, ensureAuthorization } from "./authorization.server";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function planLimitsMap(db: Db) {
  const plans = await db.collection("plans").find({}, { projection: { code: 1, limits: 1, name: 1 } }).toArray();
  return new Map(plans.map((p) => [String(p["code"]), p]));
}
function planLimits(p: Document | undefined): ForwardingLimits | null {
  const l = p?.["limits"]; if (!l) return null;
  return { daily: Number(l.dailyMessages ?? l.dailyForwards ?? l.daily ?? 0), groups: Number(l.groups ?? 0), speed: Number(l.speed ?? 1) || 1 };
}

export function toRow(u: Document, plans: Map<string, Document>, now = new Date()) {
  const plan = plans.get(String(u["subscription_id"] ?? "free"));
  const authorization = u["authorization"] as Document | undefined;
  return {
    role: u["is_owner"] === true ? "owner" : "user",
    authorization_status: u["is_owner"] === true ? "approved" : authorization?.["status"] ?? "pending",
    authorization_reason: authorization?.["reason"] ?? "",
    authorization_updated_at: authorization?.["updated_at"] ?? null,
    assigned_accounts: Number(u["assigned_accounts"] ?? 0),
    telegram_id: Number(u["telegram_id"]), username: u["username"] ?? null, first_name: u["first_name"] ?? null, last_name: u["last_name"] ?? null,
    profile_photo: u["profile_photo"] ?? null, account_status: u["account_status"] ?? "active", status: effectiveStatus(u as never, now),
    subscription_id: u["subscription_id"] ?? "free", subscription_name: plan?.["name"] ?? null, subscription_expires_at: u["subscription_expires_at"] ?? null,
    wallet_balance: Number(u["wallet_balance"] ?? 0), registration_date: u["registration_date"] ?? u["created_at"] ?? null, last_active: u["last_active"] ?? null,
    forwarding_limits: effectiveLimits(u as never, planLimits(plan)), limits_overridden: !!u["forwarding_limits"],
    forwarding_used: Number(u["forwarding_used"] ?? 0), connected_accounts: Number(u["connected_accounts"] ?? 0), joined_groups: Number(u["joined_groups"] ?? 0),
    referral_code: u["referral_code"] ?? null, referred_by: u["referred_by"] ?? null, created_at: u["created_at"] ?? null, updated_at: u["updated_at"] ?? null,
  };
}
export type UserRow = ReturnType<typeof toRow>;

export async function listUsers(db: Db, q: { page: number; limit: number; q?: string | undefined; status: string; plan?: string | undefined }) {
  const now = new Date(); const cutoff = new Date(now.getTime() - INACTIVE_AFTER_DAYS * 86400000);
  const filter: Filter<Document> = {};
  if (q.q) {
    const re = new RegExp(escapeRe(q.q.replace(/^@/, "")), "i");
    const or: Filter<Document>[] = [{ username: re }, { first_name: re }, { last_name: re }];
    if (/^\d{1,16}$/.test(q.q)) or.push({ telegram_id: Number(q.q) });
    filter["$or"] = or;
  }
  if (q.plan) filter["subscription_id"] = q.plan;
  if (q.status === "banned") filter["account_status"] = "banned";
  if (q.status === "active") Object.assign(filter, { account_status: "active", last_active: { $gte: cutoff } });
  if (q.status === "inactive") filter["$and"] = [{ $or: [{ account_status: "inactive" }, { account_status: "active", $or: [{ last_active: { $lt: cutoff } }, { last_active: null }] }] }];
  const col = db.collection("users"); const { today, month } = periodStarts(now);
  const [items, total, plans, all, banned, active, newToday, newMonth] = await Promise.all([
    col.find(filter).sort({ registration_date: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).toArray(),
    col.countDocuments(filter), planLimitsMap(db), col.countDocuments({}), col.countDocuments({ account_status: "banned" }),
    col.countDocuments({ account_status: "active", last_active: { $gte: cutoff } }),
    col.countDocuments({ registration_date: { $gte: today } }), col.countDocuments({ registration_date: { $gte: month } }),
  ]);
  const ids = items.map((u) => Number(u["telegram_id"]));
  const [walletRows, accountRows, assignedRows, authorizations] = await Promise.all([
    db.collection("wallets").find({ telegramId: { $in: ids } }).toArray(),
    db.collection('telegram_accounts').aggregate([{ $match: { user_id: { $in: ids }, connection_status: 'connected', removed_at: { $exists: false } } }, { $group: { _id: '$user_id', count: { $sum: 1 } } }]).toArray(),
    db.collection('telegram_accounts').aggregate([{ $match: { assigned_user_id: { $in: ids }, removed_at: { $exists: false } } }, { $group: { _id: '$assigned_user_id', count: { $sum: 1 } } }]).toArray(),
    authorizationMap(db, ids),
  ]);
  const wallets = new Map(walletRows.map((w) => [w["telegramId"], w["balance"]]));
  const accounts = new Map(accountRows.map(a => [a['_id'], a['count']]));
  const assigned = new Map(assignedRows.map(a => [a['_id'], a['count']]));
  const ownerId = Number(process.env["OWNER_TELEGRAM_ID"] ?? 0);
  return { items: items.map((u) => { const id = Number(u["telegram_id"]); return toRow({ ...u, is_owner: id === ownerId, authorization: authorizations.get(id), connected_accounts: accounts.get(id) ?? 0, assigned_accounts: assigned.get(id) ?? 0, wallet_balance: wallets.get(id) ?? u["wallet_balance"] ?? 0 }, plans, now); }), total, page: q.page, limit: q.limit, pages: Math.ceil(total / q.limit),
    stats: { total: all, active, inactive: all - active - banned, banned, newToday, newMonth } };
}

export async function getUserDetail(db: Db, telegramId: number) {
  const u = await db.collection("users").findOne({ telegram_id: telegramId });
  if (!u) throw new HttpError(404, "User not found");
  const find = (c: string, f: Filter<Document>) => db.collection(c).find(f).sort({ createdAt: -1, _id: -1 }).limit(50).toArray();
  const ownerId = Number(process.env["OWNER_TELEGRAM_ID"] ?? 0);
  const [plans, wallet, payments, withdrawals, transactions, forwarding, referrals, activity, accounts, groups, authorization, history, assigned, options] = await Promise.all([
    planLimitsMap(db), db.collection("wallets").findOne({ telegramId }),
    find("payments", { telegramId }), find("withdrawals", { telegramId }), find("transactions", { telegramId }),
    find("forwarding_tasks", { ownerTelegramId: telegramId }), find("referrals", { $or: [{ referrerTelegramId: telegramId }, { referredTelegramId: telegramId }] }),
    find("activity_logs", { $or: [{ telegramId }, { "meta.target": telegramId }] }),
    db.collection("telegram_accounts").countDocuments({ user_id: telegramId, connection_status: 'connected', removed_at: { $exists: false } }), db.collection("groups").countDocuments({ user_id: telegramId }),
    authorizationFor(db, telegramId), authorizationHistory(db, telegramId), assignedAccounts(db, telegramId), accountOptions(db, telegramId, ownerId),
  ]);
  const row = toRow({ ...u, is_owner: telegramId === ownerId, authorization, assigned_accounts: assigned.length, wallet_balance: wallet?.["balance"] ?? u["wallet_balance"] ?? 0, connected_accounts: accounts, joined_groups: groups }, plans);
  return { user: row, authorization, authorization_history: history, assigned_accounts: assigned, account_options: options, wallet: { balance: Number(wallet?.["balance"] ?? 0), held: Number(wallet?.["held"] ?? 0) }, payments, withdrawals, transactions, forwarding, referrals, activity };
}

export async function createUsers(db: Db, owner: number, users: { telegram_id: number; username?: string | undefined; first_name?: string | undefined; last_name?: string | undefined }[]) {
  const now = new Date();
  const docs = users.map((u) => ({ ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined)), telegram_id: u.telegram_id, account_status: "active", subscription_id: "free", wallet_balance: 0, registration_date: now, last_active: null,
    forwarding_used: 0, connected_accounts: 0, referral_code: `YF${u.telegram_id.toString(36).toUpperCase()}`, created_at: now, updated_at: now, botContactAllowed: false }));
  let inserted = 0;
  try { inserted = (await db.collection("users").insertMany(docs, { ordered: false })).insertedCount; }
  catch (e) { const r = (e as { insertedCount?: number; result?: { insertedCount?: number } }); inserted = r.insertedCount ?? r.result?.insertedCount ?? 0; if (!inserted && (e as { code?: number }).code !== 11000) throw e; }
  await db.collection("wallets").bulkWrite(users.map((u) => ({ updateOne: { filter: { telegramId: u.telegram_id }, update: { $setOnInsert: { telegramId: u.telegram_id, balance: 0, held: 0, createdAt: now } }, upsert: true } })));
  await Promise.all(users.map((u) => ensureAuthorization(db, u.telegram_id, now)));
  await logActivity(db, { telegramId: owner, action: "owner_user_create", meta: { count: inserted, requested: users.length } });
  return { inserted, skipped: users.length - inserted };
}

export async function applyUserAction(db: Db, owner: number, telegramId: number, a: UserAction) {
  if (telegramId === owner && (a.action === "ban" || a.action === "deactivate")) throw new HttpError(400, "The Owner account cannot be banned or deactivated");
  const now = new Date(); let set: Record<string, unknown> = {}; const unset: Record<string, ""> = {};
  switch (a.action) {
    case "edit": { const { action: _, ...rest } = a; set = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)); if (!Object.keys(set).length) throw new HttpError(400, "Nothing to update"); break; }
    case "ban": set = { account_status: "banned", banned_at: now, ban_reason: a.reason ?? null }; break;
    case "unban": case "activate": set = { account_status: "active" }; break;
    case "deactivate": set = { account_status: "inactive", deactivated_at: now }; break;
    case "plan": {
      if (a.subscription_id !== "free" && !(await db.collection("plans").findOne({ code: a.subscription_id })) && !["basic", "pro", "ultra"].includes(a.subscription_id)) throw new HttpError(400, "Unknown plan");
      set = { subscription_id: a.subscription_id, subscription_expires_at: a.expires_at };
      await db.collection("subscriptions").updateMany({ telegramId, status: "active" }, { $set: { status: "cancelled", endedAt: now } });
      await db.collection("subscriptions").insertOne({ telegramId, planCode: a.subscription_id, status: "active", startsAt: now, endsAt: a.expires_at, autoRenew: false, by: owner, createdAt: now });
      break;
    }
    case "limits": set = { forwarding_limits: a.forwarding_limits }; break;
    case "reset_limits": unset["forwarding_limits"] = ""; set = { forwarding_used: 0 }; break;
  }
  const res = await db.collection("users").findOneAndUpdate({ telegram_id: telegramId }, { $set: { ...set, updated_at: now }, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { returnDocument: "after" });
  if (!res) throw new HttpError(404, "User not found");
  await logActivity(db, { telegramId: owner, action: `owner_user_${a.action}`, meta: { target: telegramId, changes: { ...set, ...unset } } });
  return toRow(res, await planLimitsMap(db));
}

export async function deleteUser(db: Db, owner: number, telegramId: number) {
  if (telegramId === owner) throw new HttpError(400, "The Owner account cannot be deleted");
  const w = await db.collection("wallets").findOne({ telegramId });
  if (w && (Number(w["balance"]) > 0 || Number(w["held"]) > 0)) throw new HttpError(409, "Wallet still holds money; deduct or settle it first");
  const r = await db.collection("users").deleteOne({ telegram_id: telegramId });
  if (!r.deletedCount) throw new HttpError(404, "User not found");
  await db.collection("wallets").deleteOne({ telegramId, balance: 0, held: 0 });
  // A later registration of the same Telegram ID must start Pending, never inherit old access.
  await db.collection("user_authorizations").deleteOne({ user_id: telegramId });
  await db.collection("telegram_accounts").updateMany({ assigned_user_id: telegramId }, { $set: { assigned_user_id: null, updated_at: new Date() } });
  await logActivity(db, { telegramId: owner, action: "owner_user_delete", meta: { target: telegramId } });
  return { deleted: true };
}
