import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Query } from "mingo";
import { ObjectId, type Db, type Document } from "mongodb";
import { accountBlockReason } from "./accounts";
import { assignedAccounts, ensureAuthorization, requireAuthorizedUser, setAccountAssignments, setAuthorization } from "./authorization.server";
import { indexSpecs } from "./mongo.server";

const OWNER = 1000000001;
const JENNIFER = 789;
const OTHER = 790;
const A = new ObjectId("a".repeat(24));
const B = new ObjectId("b".repeat(24));
const C = new ObjectId("c".repeat(24));

function fixture() {
  const rows: Record<string, Document[]> = {
    users: [
      { _id: new ObjectId(), telegram_id: OWNER, account_status: "active", first_name: "Owner" },
      { _id: new ObjectId(), telegram_id: JENNIFER, account_status: "active", first_name: "Jennifer", subscription_id: "free" },
      { _id: new ObjectId(), telegram_id: OTHER, account_status: "active", first_name: "Future User", subscription_id: "free" },
      { _id: new ObjectId(), telegram_id: 999, account_status: "active", first_name: "Account Owner" },
    ],
    user_authorizations: [],
    telegram_accounts: [
      { _id: A, user_id: OWNER, label: "Owner One", phone_masked: "+91•••01", connection_status: "connected", account_status: "active", enabled: true, forwarding_enabled: true, daily_limit: 50, assigned_user_id: null, authorized_user_ids: [], encrypted_session_reference: "session-A" },
      { _id: B, user_id: OWNER, label: "Owner Two", phone_masked: "+91•••02", connection_status: "connected", account_status: "active", enabled: true, forwarding_enabled: true, daily_limit: 50, assigned_user_id: null, authorized_user_ids: [], encrypted_session_reference: "session-B" },
      { _id: C, user_id: 999, label: "Other Owner", connection_status: "connected", account_status: "active", enabled: true, forwarding_enabled: true, daily_limit: 50, assigned_user_id: null, authorized_user_ids: [], encrypted_session_reference: "session-C" },
    ],
    forwarding_tasks: [{ ownerTelegramId: JENNIFER, status: "running" }],
    forwarding_queue: [{ ownerTelegramId: JENNIFER, status: "queued" }, { ownerTelegramId: JENNIFER, status: "sending" }],
    scheduled_tasks: [{ user_id: JENNIFER, status: "pending", enabled: true }],
    activity_logs: [],
  };
  const match = (row: Document, filter: Document) => new Query(filter).test(row);
  const apply = (row: Document, update: Document, inserting = false) => {
    if (inserting) Object.assign(row, update["$setOnInsert"] ?? {});
    for (const [key, value] of Object.entries(update["$set"] ?? {})) row[key] = value;
    for (const [key, value] of Object.entries(update["$addToSet"] ?? {})) {
      const list = Array.isArray(row[key]) ? row[key] : [];
      if (!list.includes(value)) row[key] = [...list, value];
    }
    for (const key of Object.keys(update["$unset"] ?? {})) delete row[key];
  };
  const db = { client: { startSession: () => ({ withTransaction: async <T,>(fn: () => Promise<T>) => fn(), endSession: async () => {} }) }, collection(name: string) {
    const col = rows[name] ??= [];
    return {
      findOne: async (filter: Document) => col.find(row => match(row, filter)) ?? null,
      find: (filter: Document) => {
        let selected = col.filter(row => match(row, filter));
        const chain = {
          sort: () => chain,
          skip: (n: number) => { selected = selected.slice(n); return chain; },
          limit: (n: number) => { selected = selected.slice(0, n); return chain; },
          toArray: async () => selected,
        };
        return chain;
      },
      updateOne: async (filter: Document, update: Document, options: Document = {}) => {
        let row = col.find(item => match(item, filter));
        if (!row && options["upsert"]) { row = { ...filter }; col.push(row); apply(row, update, true); return { matchedCount: 0, upsertedCount: 1 }; }
        if (row) apply(row, update);
        return { matchedCount: row ? 1 : 0 };
      },
      updateMany: async (filter: Document, update: Document) => { const selected = col.filter(row => match(row, filter)); selected.forEach(row => apply(row, update)); return { matchedCount: selected.length }; },
      findOneAndUpdate: async (filter: Document, update: Document) => { const row = col.find(item => match(item, filter)); if (row) apply(row, update); return row ?? null; },
      insertOne: async (doc: Document) => { col.push({ _id: new ObjectId(), ...doc }); return { acknowledged: true }; },
    };
  } } as unknown as Db;
  return { db, rows };
}

beforeEach(() => vi.stubEnv("OWNER_TELEGRAM_ID", String(OWNER)));
afterEach(() => vi.unstubAllEnvs());

describe("Owner-only reusable user authorization", () => {
  it("keeps the Owner implicit and makes every new normal user Pending exactly once", async () => {
    const { db, rows } = fixture();
    expect((await ensureAuthorization(db, JENNIFER)).status).toBe("pending");
    await ensureAuthorization(db, JENNIFER);
    expect(rows["user_authorizations"]).toHaveLength(1);
    expect(rows["user_authorizations"]?.[0]).toMatchObject({ user_id: JENNIFER, status: "pending" });
    expect((await ensureAuthorization(db, OWNER)).role).toBe("owner");
    expect(rows["user_authorizations"]).toHaveLength(1);
    expect(indexSpecs["user_authorizations"]?.[0]).toEqual({ key: { user_id: 1 }, unique: true });
    await expect(requireAuthorizedUser(db, { tgId: JENNIFER })).rejects.toMatchObject({ status: 403 });
    await expect(requireAuthorizedUser(db, { tgId: OWNER })).resolves.toMatchObject({ telegram_id: OWNER });
  });

  it("lets the Owner approve Jennifer and another normal user independently, never as admins", async () => {
    const { db, rows } = fixture();
    const jennifer = await setAuthorization(db, { tgId: OWNER }, JENNIFER, { action: "approve" });
    const other = await setAuthorization(db, { tgId: OWNER }, OTHER, { action: "approve" });
    expect(jennifer).toMatchObject({ status: "approved", role: "user" });
    expect(other).toMatchObject({ status: "approved", role: "user" });
    await expect(requireAuthorizedUser(db, { tgId: JENNIFER })).resolves.toMatchObject({ first_name: "Jennifer" });
    await expect(requireAuthorizedUser(db, { tgId: OTHER })).resolves.toMatchObject({ first_name: "Future User" });
    expect(rows["activity_logs"]?.filter(row => row["action"] === "authorization:approve")).toHaveLength(2);
    await expect(setAuthorization(db, { tgId: JENNIFER }, OTHER, { action: "revoke" })).rejects.toMatchObject({ status: 403 });
    await expect(setAuthorization(db, { tgId: OWNER }, OWNER, { action: "revoke" })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects Pending users and immediately fences revoked work without deleting sessions or uncertain sends", async () => {
    const { db, rows } = fixture();
    await setAuthorization(db, { tgId: OWNER }, JENNIFER, { action: "reject", reason: "Review needed" });
    await expect(requireAuthorizedUser(db, { tgId: JENNIFER })).rejects.toMatchObject({ status: 403 });
    await setAuthorization(db, { tgId: OWNER }, JENNIFER, { action: "approve" });
    await setAuthorization(db, { tgId: OWNER }, JENNIFER, { action: "revoke", reason: "Access closed" });
    await expect(requireAuthorizedUser(db, { tgId: JENNIFER })).rejects.toMatchObject({ status: 403 });
    expect(rows["forwarding_tasks"]?.[0]).toMatchObject({ status: "paused" });
    expect(rows["forwarding_queue"]?.[0]).toMatchObject({ status: "cancelled" });
    expect(rows["forwarding_queue"]?.[1]).toMatchObject({ status: "sending" });
    expect(rows["scheduled_tasks"]?.[0]).toMatchObject({ status: "paused", enabled: false });
    expect(rows["telegram_accounts"]?.[0]?.["encrypted_session_reference"]).toBe("session-A");
  });
});

describe("Owner Telegram account assignments", () => {
  it("requires approval, saves multiple assignments, reads them back, and preserves sessions", async () => {
    const { db, rows } = fixture();
    await expect(setAccountAssignments(db, { tgId: OWNER }, JENNIFER, { account_ids: [String(A)] })).rejects.toMatchObject({ status: 403 });
    await setAuthorization(db, { tgId: OWNER }, JENNIFER, { action: "approve" });
    const saved = await setAccountAssignments(db, { tgId: OWNER }, JENNIFER, { account_ids: [String(A), String(B)] });
    expect(saved.verified).toBe(true);
    expect(saved.account_ids.sort()).toEqual([String(A), String(B)].sort());
    expect(rows["telegram_accounts"]?.slice(0, 2).every(a => a["assigned_user_id"] === JENNIFER && a["authorized_user_ids"].includes(JENNIFER))).toBe(true);
    expect(rows["telegram_accounts"]?.[0]?.["encrypted_session_reference"]).toBe("session-A");
    expect(accountBlockReason(rows["telegram_accounts"]?.[0] ?? {}, JENNIFER, { requireFresh: false })).toBe("");
    expect(accountBlockReason(rows["telegram_accounts"]?.[0] ?? {}, OTHER, { requireFresh: false })).toMatch(/not authorized/);
    const reduced = await setAccountAssignments(db, { tgId: OWNER }, JENNIFER, { account_ids: [String(B)] });
    expect(reduced.account_ids).toEqual([String(B)]);
    expect(rows["telegram_accounts"]?.[0]?.["assigned_user_id"]).toBeNull();
    expect((await assignedAccounts(db, JENNIFER)).map(a => a.id)).toEqual([String(B)]);
    expect(JSON.stringify(saved)).not.toContain("session-A");
  });

  it("does not bypass another Telegram account owner's consent or accept duplicate IDs", async () => {
    const { db, rows } = fixture();
    await setAuthorization(db, { tgId: OWNER }, JENNIFER, { action: "approve" });
    await expect(setAccountAssignments(db, { tgId: OWNER }, JENNIFER, { account_ids: [String(C)] })).rejects.toMatchObject({ status: 403 });
    expect(rows["telegram_accounts"]?.[2]?.["assigned_user_id"]).toBeNull();
    await expect(setAccountAssignments(db, { tgId: OWNER }, JENNIFER, { account_ids: [String(A), String(A)] })).rejects.toThrow();
  });
});
