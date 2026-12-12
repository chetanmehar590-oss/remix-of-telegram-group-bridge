import { ObjectId, type Db, type Document } from "mongodb";
import { accountBlockReason, publicAccount } from "./accounts";
import { authorizationActionInput, accountAssignmentsInput, authorizationStatusText, type AuthorizationStatus } from "./authorization";
import { HttpError, requireActiveUser } from "./http.server";
import { logActivity } from "./mongo.server";
import { isOwnerId } from "./telegram-auth";

type Actor = { tgId: number };
const statuses = new Set<AuthorizationStatus>(["pending", "approved", "rejected", "revoked"]);
const isOwner = (id: number) => isOwnerId(id, process.env["OWNER_TELEGRAM_ID"]);

export function publicAuthorization(doc: Document | null | undefined, userId: number) {
  const value = doc?.["status"];
  const status: AuthorizationStatus = typeof value === "string" && statuses.has(value as AuthorizationStatus) ? value as AuthorizationStatus : "pending";
  return {
    user_id: userId,
    status: isOwner(userId) ? "approved" as const : status,
    role: isOwner(userId) ? "owner" as const : "user" as const,
    reason: typeof doc?.["reason"] === "string" ? doc["reason"] : "",
    decided_by: doc?.["decided_by"] == null ? null : Number(doc["decided_by"]),
    decided_at: doc?.["decided_at"] ?? null,
    created_at: doc?.["created_at"] ?? null,
    updated_at: doc?.["updated_at"] ?? null,
  };
}

export async function authorizationFor(db: Db, userId: number) {
  const doc = isOwner(userId) ? null : await db.collection("user_authorizations").findOne({ user_id: userId });
  return publicAuthorization(doc, userId);
}

/** Creates only a Pending record. The verified Owner is implicit and never receives a stored role. */
export async function ensureAuthorization(db: Db, userId: number, now = new Date()) {
  if (isOwner(userId)) return publicAuthorization(null, userId);
  const col = db.collection("user_authorizations");
  try {
    await col.updateOne(
      { user_id: userId },
      { $setOnInsert: { user_id: userId, status: "pending", reason: "", decided_by: null, decided_at: null, created_at: now, updated_at: now } },
      { upsert: true },
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const stored = await col.findOne({ user_id: userId });
  if (!stored) throw new HttpError(500, "Pending authorization could not be read back from MongoDB");
  return publicAuthorization(stored, userId);
}

export async function authorizationMap(db: Db, userIds: number[]) {
  const ids = [...new Set(userIds)];
  const rows = ids.length ? await db.collection("user_authorizations").find({ user_id: { $in: ids } }).toArray() : [];
  return new Map(rows.map((row) => [Number(row["user_id"]), publicAuthorization(row, Number(row["user_id"]))]));
}

/** Account/group/forwarding guard. A signed-in Pending user may still open their profile, but cannot use protected Telegram features. */
export async function requireAuthorizedUser(db: Db, actor: Actor) {
  const user = await requireActiveUser(db, actor);
  if (isOwner(actor.tgId)) return user;
  const authorization = await authorizationFor(db, actor.tgId);
  if (authorization.status !== "approved") throw new HttpError(403, authorizationStatusText[authorization.status], { code: "authorization", status: authorization.status });
  return user;
}

function assertOwner(actor: Actor) {
  if (!isOwner(actor.tgId)) throw new HttpError(403, "Only the verified Owner can manage authorization");
}

async function pauseProtectedWork(db: Db, userId: number, status: AuthorizationStatus, now: Date, session: import("mongodb").ClientSession) {
  const message = authorizationStatusText[status];
  await db.collection("forwarding_tasks").updateMany(
    { ownerTelegramId: userId, status: { $in: ["scheduled", "queued", "running"] } },
    { $set: { status: "paused", lastError: message, updatedAt: now } },
    { session },
  );
  // A pre-submit claim is safe to cancel. An in-flight submission stays uncertain and is fenced by beforeSubmit.
  await db.collection("forwarding_queue").updateMany(
    { ownerTelegramId: userId, status: { $in: ["queued", "retry", "claimed"] } },
    { $set: { status: "cancelled", lastError: message, updatedAt: now } },
    { session },
  );
  await db.collection("scheduled_tasks").updateMany(
    { user_id: userId, status: { $in: ["pending", "running"] } },
    { $set: { status: "paused", enabled: false, last_error: message, updated_at: now }, $unset: { lock_owner: "", lock_until: "" } },
    { session },
  );
}

export async function setAuthorization(db: Db, actor: Actor, userId: number, input: unknown) {
  assertOwner(actor);
  if (isOwner(userId)) throw new HttpError(400, "The verified Owner's authorization cannot be changed");
  const { action, reason } = authorizationActionInput.parse(input);
  const user = await db.collection("users").findOne({ telegram_id: userId });
  if (!user) throw new HttpError(404, "User not found");
  const current = await ensureAuthorization(db, userId);
  const next: AuthorizationStatus = action === "approve" ? "approved" : action === "reject" ? "rejected" : "revoked";
  if (current.status === next) return current;
  if (action === "reject" && current.status !== "pending") throw new HttpError(409, "Only a Pending user can be rejected; revoke an Approved user instead");
  if (action === "revoke" && current.status !== "approved") throw new HttpError(409, "Only an Approved user can be revoked");
  const now = new Date();
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const changed = await db.collection("user_authorizations").findOneAndUpdate(
        { user_id: userId, status: current.status },
        { $set: { status: next, reason: reason ?? "", decided_by: actor.tgId, decided_at: now, updated_at: now } },
        { returnDocument: "after", session },
      );
      if (!changed) throw new HttpError(409, "Authorization changed; refresh and retry");
      if (next === "rejected" || next === "revoked") await pauseProtectedWork(db, userId, next, now, session);
      await db.collection("activity_logs").insertOne({
        telegramId: actor.tgId,
        action: `authorization:${action}`,
        meta: { target: userId, previous: current.status, status: next, reason: reason ?? "" },
        createdAt: now,
      }, { session });
    });
  } finally {
    await session.endSession();
  }
  const stored = await db.collection("user_authorizations").findOne({ user_id: userId });
  if (!stored || stored["status"] !== next || Number(stored["decided_by"]) !== actor.tgId) throw new HttpError(500, "Authorization update could not be verified in MongoDB");
  return publicAuthorization(stored, userId);
}

export async function authorizationHistory(db: Db, userId: number) {
  const rows = await db.collection("activity_logs").find({ "meta.target": userId, action: /^authorization:/ }).sort({ createdAt: -1, _id: -1 }).limit(100).toArray();
  return rows.map((row) => ({
    id: String(row["_id"]),
    action: String(row["action"]),
    at: row["createdAt"] ?? null,
    actor_id: row["telegramId"] == null ? null : Number(row["telegramId"]),
    previous: row["meta"]?.["previous"] ?? null,
    status: row["meta"]?.["status"] ?? null,
    account_id: row["meta"]?.["accountId"] == null ? null : String(row["meta"]["accountId"]),
    reason: String(row["meta"]?.["reason"] ?? ""),
  }));
}

function accountOption(account: Document, userId: number, ownerId: number) {
  const grants = Array.isArray(account["authorized_user_ids"]) ? account["authorized_user_ids"].map(Number) : [];
  const assigned = account["assigned_user_id"] === userId && grants.includes(userId);
  const canAssign = account["user_id"] === ownerId || account["user_id"] === userId || grants.includes(userId);
  // Prospective eligibility is only explanatory; the actual task and Worker checks still require the saved assignment.
  const prospective = { ...account, user_id: userId, assigned_user_id: userId, authorized_user_ids: [...new Set([...grants, userId])] };
  return {
    ...publicAccount(account),
    assigned,
    can_assign: canAssign,
    assignment_reason: canAssign ? "" : "The verified Telegram account owner must authorize this user before the Owner can assign this account",
    forwarding_eligibility: accountBlockReason(prospective, userId, { requireFresh: false }) || "Eligible",
  };
}

export async function accountOptions(db: Db, userId: number, ownerId: number) {
  const rows = await db.collection("telegram_accounts").find({ removed_at: { $exists: false } }).sort({ created_at: -1, _id: -1 }).limit(1000).toArray();
  return rows.map((account) => accountOption(account, userId, ownerId));
}

export async function assignedAccounts(db: Db, userId: number) {
  const rows = await db.collection("telegram_accounts").find({ assigned_user_id: userId, authorized_user_ids: userId, removed_at: { $exists: false } }).sort({ created_at: -1, _id: -1 }).toArray();
  return rows.map((account) => ({ ...publicAccount(account), forwarding_eligibility: accountBlockReason(account, userId, { requireFresh: false }) || "Eligible" }));
}

/** Replace one user's assignments atomically; sessions and every unrelated account field remain untouched. */
export async function setAccountAssignments(db: Db, actor: Actor, userId: number, input: unknown) {
  assertOwner(actor);
  if (isOwner(userId)) throw new HttpError(400, "The Owner's own account catalogue is not managed as a user assignment");
  const { account_ids: ids } = accountAssignmentsInput.parse(input);
  await requireAuthorizedUser(db, { tgId: userId });
  const objectIds = ids.map((id) => new ObjectId(id));
  const selected = objectIds.length ? await db.collection("telegram_accounts").find({ _id: { $in: objectIds }, removed_at: { $exists: false } }).toArray() : [];
  if (selected.length !== ids.length) throw new HttpError(404, "One or more Telegram accounts were not found");
  for (const account of selected) {
    const grants = Array.isArray(account["authorized_user_ids"]) ? account["authorized_user_ids"].map(Number) : [];
    if (account["user_id"] !== actor.tgId && account["user_id"] !== userId && !grants.includes(userId)) {
      throw new HttpError(403, `The verified owner of ${String(account["label"] ?? "this Telegram account")} must authorize this user before assignment`);
    }
  }
  const previous = await db.collection("telegram_accounts").find({ assigned_user_id: userId, removed_at: { $exists: false } }).toArray();
  const wanted = new Set(ids.map((id) => id.toLowerCase()));
  const now = new Date();
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      for (const account of previous) {
        const id = String(account["_id"]);
        if (wanted.has(id.toLowerCase())) continue;
        await db.collection("telegram_accounts").updateOne({ _id: account["_id"], assigned_user_id: userId }, { $set: { assigned_user_id: null, updated_at: now } }, { session });
        await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "authorization:unassign_account", meta: { target: userId, accountId: id, previous: userId, status: "unassigned" }, createdAt: now }, { session });
      }
      for (const account of selected) {
        const id = String(account["_id"]);
        if (account["assigned_user_id"] === userId && Array.isArray(account["authorized_user_ids"]) && account["authorized_user_ids"].includes(userId)) continue;
        await db.collection("telegram_accounts").updateOne(
          { _id: account["_id"], removed_at: { $exists: false } },
          { $set: { assigned_user_id: userId, updated_at: now }, $addToSet: { authorized_user_ids: userId } },
          { session },
        );
        await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "authorization:assign_account", meta: { target: userId, accountId: id, previous: account["assigned_user_id"] ?? null, status: "assigned" }, createdAt: now }, { session });
      }
    });
  } finally {
    await session.endSession();
  }
  const readback = await assignedAccounts(db, userId);
  const actual = new Set(readback.map((account) => account.id.toLowerCase()));
  if (actual.size !== wanted.size || [...wanted].some((id) => !actual.has(id))) throw new HttpError(500, "Account assignments could not be verified in MongoDB");
  return { user_id: userId, account_ids: readback.map((account) => account.id), accounts: readback, verified: true };
}
