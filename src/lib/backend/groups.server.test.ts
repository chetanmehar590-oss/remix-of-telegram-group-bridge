import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "mongodb";
import { createGroups, deleteGroups, getGroup, listGroups, syncGroup, updateGroup } from "./groups.server";
import { verifyTelegramGroup } from "./group-telegram.server";

vi.mock("./billing.server", () => ({ processExpiries: vi.fn() }));
vi.mock("./group-telegram.server", async original => ({ ...await original<typeof import("./group-telegram.server")>(), verifyTelegramGroup: vi.fn() }));
const actor = { tgId: 123, isOwner: false }; const owner = { tgId: 1000000001, isOwner: true }; const id = "a".repeat(24);
const evidence = { telegram_chat_id: "-1001234567890", group_name: "Unit fixture", username: null, group_type: "supergroup" as const, member_count: 42,
  bot_permissions: { member: true, administrator: true, can_send: true, can_read: true }, connection_status: "verified" as const };
// Driver contract doubles are confined to this test file; these are not live MongoDB tests.
function database(options: { count?: number; cap?: number | null; group?: Record<string, unknown> | null } = {}) {
  const calls: { collection: string; operation: string; args: unknown[] }[] = [];
  const session = { withTransaction: async (fn: () => Promise<void>) => fn(), endSession: vi.fn() };
  const g = options.group === undefined ? { _id: id, user_id: 123, access_enabled: true, permissions: { forwarding: true, source: true, target: true }, telegram_chat_id: "-1001234567890" } : options.group;
  const db = { client: { startSession: () => session }, collection: (name: string) => {
    const track = (operation: string, args: unknown[]) => calls.push({ collection: name, operation, args });
    const chain = { sort: () => chain, skip: () => chain, limit: () => chain, toArray: async () => [] };
    return {
      findOne: vi.fn(async (...args: unknown[]) => { track("findOne", args);
        if (name === "user_authorizations") return { user_id: 123, status: "approved" };
        if (name === "users") return { telegram_id: 123, account_status: "active", subscription_id: "free" };
        if (name === "plans") return { limits: { groups: options.cap === undefined ? 10 : options.cap } };
        if (name === "groups") return g;
        return null;
      }),
      find: (...args: unknown[]) => { track("find", args); return { ...chain, toArray: async () => g ? [g] : [] }; },
      aggregate: (...args: unknown[]) => { track("aggregate", args); return { toArray: async () => [] }; },
      countDocuments: async (...args: unknown[]) => { track("countDocuments", args); return options.count ?? 0; },
      insertOne: async (...args: unknown[]) => { track("insertOne", args); Object.assign(args[0] as object, { _id: id }); return { acknowledged: true }; },
      insertMany: async (...args: unknown[]) => { track("insertMany", args); return { acknowledged: true }; },
      updateOne: async (...args: unknown[]) => { track("updateOne", args); return { matchedCount: 1, modifiedCount: 1 }; },
      updateMany: async (...args: unknown[]) => { track("updateMany", args); return { modifiedCount: 1 }; },
      deleteMany: async (...args: unknown[]) => { track("deleteMany", args); return { deletedCount: 1 }; },
      findOneAndUpdate: async (...args: unknown[]) => { track("findOneAndUpdate", args); return g; },
    };
  } } as unknown as Db;
  return { db, calls, session };
}
beforeEach(() => { vi.stubEnv("OWNER_TELEGRAM_ID", String(owner.tgId)); vi.mocked(verifyTelegramGroup).mockReset(); vi.mocked(verifyTelegramGroup).mockResolvedValue(evidence); });
describe("MongoDB group operation contracts", () => {
  it("adds a verified group with server-derived identity and ownership and an audit entry", async () => {
    const { db, calls, session } = database({ group: null }); const r = await createGroups(db, actor, { groups: [{ telegram_chat_id: "@UnitFixture" }] });
    expect(r.inserted).toBe(1); expect(r.items[0]).toMatchObject({ user_id: 123, telegram_chat_id: "-1001234567890", connection_status: "verified" });
    expect(calls.some(c => c.collection === "activity_logs" && c.operation === "insertMany")).toBe(true); expect(session.endSession).toHaveBeenCalled();
  });
  it("adds a channel using verified Telegram type", async () => { vi.mocked(verifyTelegramGroup).mockResolvedValue({ ...evidence, group_type: "channel" }); const { db } = database({ group: null }); expect((await createGroups(db, actor, { groups: [{ telegram_chat_id: "@UnitFixture" }] })).items[0]?.["group_type"]).toBe("channel"); });
  it("rejects creation for another user before invoking Telegram", async () => { const { db } = database({ group: null }); await expect(createGroups(db, actor, { groups: [{ telegram_chat_id: "-12345", user_id: 999 }] })).rejects.toMatchObject({ status: 403 }); expect(verifyTelegramGroup).not.toHaveBeenCalled(); });
  it("never writes an unverified import", async () => { vi.mocked(verifyTelegramGroup).mockResolvedValueOnce(evidence).mockRejectedValueOnce(new Error("Permission denied")); const { db, calls } = database({ group: null }); await expect(createGroups(db, actor, { groups: [{ telegram_chat_id: "-12345" }, { telegram_chat_id: "-12346" }] })).rejects.toThrow("Permission denied"); expect(calls.filter(c => c.collection === "groups" && c.operation.startsWith("insert"))).toHaveLength(0); });
  it("enforces the configured Free plan 10-group limit inside the transaction", async () => { const { db, calls } = database({ group: null, count: 10, cap: 10 }); await expect(createGroups(db, actor, { groups: [{ telegram_chat_id: "-12345" }] })).rejects.toThrow("Group limit reached (10)"); expect(calls.some(c => c.operation === "countDocuments" && c.collection === "groups")).toBe(true); expect(calls.filter(c => c.collection === "groups" && c.operation === "insertOne")).toEqual([]); });
  it("does not invent a plan cap when MongoDB has no configured limit", async () => { const { db } = database({ cap: null }); await expect(createGroups(db, actor, { groups: [{ telegram_chat_id: "-12345" }] })).rejects.toThrow("not configured"); });
  it("user detail queries contain the authenticated user's scope", async () => { const { db, calls } = database({ group: null }); await expect(getGroup(db, actor, id)).rejects.toMatchObject({ status: 404 }); expect(calls.find(c => c.collection === "groups" && c.operation === "findOne")?.args[0]).toMatchObject({ user_id: 123 }); });
  it("Owner listing can filter Telegram User ID without restricting to the Owner", async () => { const { db, calls } = database(); await listGroups(db, owner, { user_id: 999, q: "Channel", type: "channel" }); expect(calls.find(c => c.collection === "groups" && c.operation === "find")?.args[0]).toMatchObject({ user_id: 999, group_type: "channel" }); });
  it("Owner disables group access and active state together", async () => { const { db, calls } = database(); await updateGroup(db, owner, id, { is_active: false }); const write = calls.find(c => c.operation === "findOneAndUpdate"); expect(write?.args[1]).toMatchObject({ $set: { is_active: false, access_enabled: false } }); });
  it("users cannot enable an Owner-disabled group", async () => { const { db } = database({ group: { _id: id, user_id: 123, access_enabled: false } }); await expect(updateGroup(db, actor, id, { is_active: true })).rejects.toMatchObject({ status: 403 }); });
  it("user removal preserves Owner permissions in an archived record", async () => { const { db, calls } = database(); await deleteGroups(db, actor, [id]); expect(calls.find(c => c.operation === "updateMany")?.args[1]).toMatchObject({ $set: { user_removed: true, is_active: false } }); expect(calls.some(c => c.operation === "deleteMany")).toBe(false); });
  it("re-adding a removed group preserves disabled Owner access", async () => { const { db } = database({ group: { _id: id, user_id: 123, user_removed: true, access_enabled: false, permissions: { forwarding: false, source: false, target: false }, priority: 5, delay_sec: 30, created_at: new Date() } }); const r = await createGroups(db, actor, { groups: [{ telegram_chat_id: "-12345" }] }); expect(r.items[0]).toMatchObject({ access_enabled: false, permissions: { forwarding: false } }); });
  it("Owner deletion executes scoped MongoDB deletion", async () => { const { db, calls } = database(); expect(await deleteGroups(db, owner, [id])).toEqual({ deleted: 1 }); expect(calls.some(c => c.operation === "deleteMany")).toBe(true); });
  it("failed sync stores a connection error and never enables access", async () => { vi.mocked(verifyTelegramGroup).mockRejectedValue(new Error("Telegram unavailable")); const { db, calls } = database(); await expect(syncGroup(db, actor, id)).rejects.toThrow("Telegram unavailable"); expect(calls.find(c => c.collection === "groups" && c.operation === "updateOne")?.args[1]).toMatchObject({ $set: { connection_status: "disconnected", last_error: "Telegram unavailable" } }); });
});