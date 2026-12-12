import { loadSettings } from './app-config.server';
import type { Db, Document, Filter } from "mongodb";
import { oid } from "./crud.server";
import { HttpError } from "./http.server";
import { requireAuthorizedUser } from "./authorization.server";
import { groupBulk, groupCreate, groupImport, groupLimitInput, groupQuery, groupScope, ownerGroupPatch, userGroupPatch } from "./groups";
import { TelegramGroupError, verifyTelegramGroup } from "./group-telegram.server";
import { processExpiries } from "./billing.server";

type Actor = { tgId: number; isOwner: boolean };
function scope(actor: Actor, userId?: number): Filter<Document> {
  try { return groupScope(actor, userId); } catch { throw new HttpError(403, "Cannot access another user's groups"); }
}
const serialize = (doc: Document): Document & { _id: string } => ({ ...doc, _id: String(doc["_id"]) });
async function active(db: Db, actor: Actor) { if (!actor.isOwner) await requireAuthorizedUser(db, actor); }
async function detail(db: Db, actor: Actor, id: string) {
  await active(db, actor);
  const doc = await db.collection("groups").findOne({ _id: oid(id), user_id: { $exists: true }, ...scope(actor) });
  if (!doc) throw new HttpError(404, "Group not found");
  return doc;
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export async function listGroups(db: Db, actor: Actor, input: unknown) {
  await active(db, actor);
  const q = groupQuery.parse(input); const base = { user_id: { $exists: true }, ...scope(actor, q.user_id), ...(!actor.isOwner ? { user_removed: { $ne: true } } : {}) };
  const filter: Filter<Document> = { ...base };
  if (q.q) { const re = new RegExp(escapeRe(q.q), "i"); filter["$or"] = [{ group_name: re }, { username: re }, { telegram_chat_id: re }, ...(/^\d+$/.test(q.q) ? [{ user_id: Number(q.q) }] : [])]; }
  if (q.type !== "all") filter["group_type"] = q.type === "group" ? { $in: ["group", "supergroup"] } : "channel";
  if (q.status === "active") Object.assign(filter, { is_active: true, access_enabled: true, user_removed: { $ne: true } });
  if (q.status === "inactive") filter["$and"] = [{ $or: [{ is_active: false }, { access_enabled: false }, { user_removed: true }] }];
  const col = db.collection("groups");
  const [items, total, stats] = await Promise.all([
    col.find(filter).sort({ created_at: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).toArray(), col.countDocuments(filter),
    col.aggregate([{ $match: base }, { $group: { _id: null, total: { $sum: 1 }, groups: { $sum: { $cond: [{ $ne: ["$group_type", "channel"] }, 1, 0] } }, channels: { $sum: { $cond: [{ $eq: ["$group_type", "channel"] }, 1, 0] } }, members: { $sum: "$member_count" }, sources: { $sum: { $cond: ["$permissions.source", 1, 0] } }, active: { $sum: { $cond: [{ $and: ["$is_active", "$access_enabled"] }, 1, 0] } }, verified: { $sum: { $cond: [{ $eq: ["$connection_status", "verified"] }, 1, 0] } } } }]).toArray(),
  ]);
  const s = stats[0] ?? { total: 0, groups: 0, channels: 0, members: 0, sources: 0, active: 0, verified: 0 };
  return { items: items.map(serialize), total, page: q.page, limit: q.limit, pages: Math.ceil(total / q.limit), stats: { ...s, inactive: s["total"] - s["active"] } };
}
export async function getGroup(db: Db, actor: Actor, id: string) {
  const g = await detail(db, actor, id);
  const activity = await db.collection("activity_logs").find({ "meta.group_id": id }).sort({ createdAt: -1, _id: -1 }).limit(50).toArray();
  return { group: serialize(g), activity: activity.map(serialize) };
}

async function capFor(db: Db, userId: number) {
  await processExpiries(db, userId);
  const u = await db.collection("users").findOne({ telegram_id: userId });
  if (!u) throw new HttpError(404, "Assigned user not found");
  if (u["account_status"] !== "active") throw new HttpError(403, "Assigned user is not active");
  const plan = await db.collection("plans").findOne({ code: u["subscription_id"] ?? "free", active: true });
  const settings = await loadSettings(db);
  if (!settings.groupCreation || !settings.features.groups) throw new HttpError(403, "New groups are disabled by the Owner");
  const limit = u["forwarding_limits"]?.groups ?? plan?.["limits"]?.groups;
  if (!Number.isInteger(limit) || limit < 0) throw new HttpError(409, "Group limit is not configured for this user's plan");
  const globalLimit = settings.maxGroups;
  return Number.isInteger(globalLimit) && globalLimit >= 0 ? Math.min(limit, globalLimit) : limit;
}

export async function createGroups(db: Db, actor: Actor, input: unknown) {
  await active(db, actor);
  const rows = groupImport.parse(input).groups;
  const verified: Document[] = []; const caps = new Map<number, number>();
  for (const input of rows) {
    const row = groupCreate.parse(input); const userId = row.user_id ?? actor.tgId;
    scope(actor, userId);
    if (!actor.isOwner && row.permissions) throw new HttpError(403, "Only the Owner sets forwarding permissions");
    if (!caps.has(userId)) caps.set(userId, await capFor(db, userId));
    const info = await verifyTelegramGroup(row.telegram_chat_id, userId);
    const now = new Date();
    verified.push({ ...info, user_id: userId, group_name: row.group_name ?? info.group_name, is_active: row.is_active, access_enabled: true,
      permissions: actor.isOwner && row.permissions ? row.permissions : { forwarding: info.bot_permissions.can_send, source: info.bot_permissions.can_read, target: info.bot_permissions.can_send },
      priority: row.priority, delay_sec: row.delay_sec, created_at: now, updated_at: now, last_synced_at: now, last_error: null });
  }
  if (new Set(verified.map(d => `${d["user_id"]}:${d["telegram_chat_id"]}`)).size !== verified.length) throw new HttpError(409, "Duplicate chats in import");
  // The user-document write serializes concurrent group additions; the collection insert + cap check + audit are atomic.
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      for (const [userId, cap] of [...caps.entries()].sort((a, b) => a[0] - b[0])) {
        const locked = await db.collection("users").updateOne({ telegram_id: userId, account_status: "active" }, { $inc: { group_revision: 1 } }, { session });
        if (!locked.matchedCount) throw new HttpError(403, "Assigned user is no longer active");
        const count = await db.collection("groups").countDocuments({ user_id: userId, user_removed: { $ne: true } }, { session });
        const added = verified.filter(d => d["user_id"] === userId).length;
        if (count + added > cap) throw new HttpError(409, `Group limit reached (${cap}) for user ${userId}`);
      }
      // A user removing/re-adding a chat must never erase the Owner's restrictions.
      for (const d of verified) {
        const existing = await db.collection("groups").findOne({ user_id: d["user_id"], telegram_chat_id: d["telegram_chat_id"] }, { session });
        if (existing && !existing["user_removed"]) throw new HttpError(409, "This user already has this chat");
        if (existing) {
          const restore: Document = { ...d, access_enabled: existing["access_enabled"], permissions: existing["permissions"], priority: existing["priority"], delay_sec: existing["delay_sec"], created_at: existing["created_at"], user_removed: false };
          delete restore["_id"];
          await db.collection("groups").updateOne({ _id: existing["_id"] }, { $set: restore }, { session });
          Object.assign(d, restore, { _id: existing["_id"] });
        } else await db.collection("groups").insertOne(d, { session });
      }
      await db.collection("activity_logs").insertMany(verified.map(g => ({ telegramId: actor.tgId, action: "group_add", meta: { group_id: String(g["_id"]), target: g["user_id"], chat_id: g["telegram_chat_id"] }, createdAt: new Date() })), { session });
    });
  } finally { await session.endSession(); }
  return { inserted: verified.length, items: verified.map(serialize) };
}

export async function updateGroup(db: Db, actor: Actor, id: string, input: unknown) {
  const g = await detail(db, actor, id);
  const parsed = (actor.isOwner ? ownerGroupPatch : userGroupPatch).parse(input);
  if (!Object.keys(parsed).length) throw new HttpError(400, "Nothing to update");
  if (!actor.isOwner && !g["access_enabled"]) throw new HttpError(403, "Owner disabled access to this group");
  const patch: Document = { ...parsed, updated_at: new Date() };
  if ("permissions" in parsed && parsed.permissions) {
    delete patch["permissions"];
    for (const [key, value] of Object.entries(parsed.permissions)) patch[`permissions.${key}`] = value;
  }
  if (actor.isOwner && parsed.is_active !== undefined) { patch["access_enabled"] = parsed.is_active; if (parsed.is_active) patch["user_removed"] = false; }
  const filter = { _id: g["_id"], ...scope(actor), ...(!actor.isOwner ? { access_enabled: true } : {}) };
  const session = db.client.startSession(); let out: Document | null = null;
  try { await session.withTransaction(async () => {
    out = await db.collection("groups").findOneAndUpdate(filter, { $set: patch }, { returnDocument: "after", session });
    if (!out) throw new HttpError(409, "Group changed; refresh and try again");
    await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "group_update", meta: { group_id: id, target: g["user_id"], fields: Object.keys(parsed) }, createdAt: new Date() }, { session });
  }); } finally { await session.endSession(); }
  return serialize(out ?? g);
}

export async function deleteGroups(db: Db, actor: Actor, ids: string[]) {
  await active(db, actor);
  const parsed = groupBulk.parse({ action: "delete", ids }); const objectIds = parsed.ids.map(oid);
  const session = db.client.startSession(); let deleted = 0;
  try { await session.withTransaction(async () => {
    const docs = await db.collection("groups").find({ _id: { $in: objectIds }, user_id: { $exists: true }, ...scope(actor) }, { session }).toArray();
    if (docs.length !== new Set(ids).size) throw new HttpError(404, "One or more groups not found");
    deleted = actor.isOwner ? (await db.collection("groups").deleteMany({ _id: { $in: objectIds }, ...scope(actor) }, { session })).deletedCount
      : (await db.collection("groups").updateMany({ _id: { $in: objectIds }, ...scope(actor) }, { $set: { user_removed: true, is_active: false, updated_at: new Date() } }, { session })).modifiedCount;
    await db.collection("activity_logs").insertMany(docs.map(g => ({ telegramId: actor.tgId, action: "group_delete", meta: { group_id: String(g["_id"]), target: g["user_id"], chat_id: g["telegram_chat_id"] }, createdAt: new Date() })), { session });
  }); } finally { await session.endSession(); }
  return { deleted };
}

export async function syncGroup(db: Db, actor: Actor, id: string) {
  const g = await detail(db, actor, id); const now = new Date();
  if (g["retry_after"] && new Date(g["retry_after"]) > now) throw new HttpError(429, "Telegram FloodWait is still active");
  try {
    const info = await verifyTelegramGroup(String(g["telegram_chat_id"]), Number(g["user_id"]));
    const { group_name: telegramTitle, ...rest } = info;
    const out = await db.collection("groups").findOneAndUpdate({ _id: g["_id"], ...scope(actor) }, { $set: { ...rest, telegram_title: telegramTitle, last_error: null, last_synced_at: now, updated_at: now }, $unset: { retry_after: "" } }, { returnDocument: "after" });
    if (!out) throw new HttpError(404, "Group removed during sync");
    await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "group_sync", meta: { group_id: id, target: g["user_id"] }, createdAt: now });
    return serialize(out);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Verification failed";
    await db.collection("groups").updateOne({ _id: g["_id"], ...scope(actor) }, { $set: { connection_status: e instanceof TelegramGroupError ? e.connection : "disconnected", last_error: message, updated_at: now,
      ...(e instanceof TelegramGroupError && e.retryAfter ? { retry_after: new Date(now.getTime() + e.retryAfter * 1000) } : {}) } });
    await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "group_error", meta: { group_id: id, target: g["user_id"], error: message }, createdAt: now });
    throw e;
  }
}

export async function bulkGroups(db: Db, actor: Actor, input: unknown) {
  const b = groupBulk.parse(input);
  if (b.action === "delete") return deleteGroups(db, actor, b.ids);
  if (b.action === "sync" && b.ids.length > 10) throw new HttpError(400, "Sync at most 10 groups per request");
  // Authorize every record before any mutation, including bulk requests.
  for (const id of b.ids) await detail(db, actor, id);
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const id of b.ids) {
    try { if (b.action === "sync") await syncGroup(db, actor, id); else await updateGroup(db, actor, id, b.patch ?? {}); results.push({ id, ok: true }); }
    catch (e) { results.push({ id, ok: false, error: e instanceof Error ? e.message : "Failed" }); }
  }
  return { results, changed: results.filter(r => r.ok).length };
}

export async function setGroupLimit(db: Db, actor: Actor, input: unknown) {
  if (!actor.isOwner) throw new HttpError(403, "Owner only");
  const d = groupLimitInput.parse(input);
  const result = await db.collection("users").updateOne({ telegram_id: d.user_id }, { $set: { "forwarding_limits.groups": d.limit, updated_at: new Date() } });
  if (!result.matchedCount) throw new HttpError(404, "User not found");
  await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "group_limit", meta: { target: d.user_id, limit: d.limit }, createdAt: new Date() });
  return { updated: true };
}