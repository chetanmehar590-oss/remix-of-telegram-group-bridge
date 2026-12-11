import { afterEach, describe, expect, it, vi } from "vitest";
import { botCapabilities, chatReference, groupAvailable, groupCreate, groupScope, ownerGroupPatch, userGroupPatch } from "./groups";
import { verifyTelegramGroup } from "./group-telegram.server";
import { writableCollection } from "./crud.server";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("group access and validation", () => {
  it("accepts negative chat IDs and channel usernames", () => { expect(chatReference.parse("-1001234567890")).toBe("-1001234567890"); expect(chatReference.parse("@ChannelName")).toBe("@ChannelName"); });
  it("rejects private user chat IDs", () => { expect(() => chatReference.parse("123456789")).toThrow(); });
  it("rejects forged bot connection status and counts", () => { expect(() => groupCreate.parse({ telegram_chat_id: "-12345", connection_status: "verified", member_count: 100 })).toThrow(); });
  it("users cannot change Owner permissions", () => { expect(() => userGroupPatch.parse({ access_enabled: true })).toThrow(); expect(() => userGroupPatch.parse({ permissions: { forwarding: true } })).toThrow(); });
  it("Owner can set forwarding and availability", () => { expect(ownerGroupPatch.parse({ access_enabled: false, permissions: { forwarding: false } })).toEqual({ access_enabled: false, permissions: { forwarding: false } }); });
  it("users only access their own groups", () => { expect(groupScope({ tgId: 10, isOwner: false })).toEqual({ user_id: 10 }); expect(() => groupScope({ tgId: 10, isOwner: false }, 20)).toThrow(); });
  it("only Owner can list all users or filter ownership", () => { expect(groupScope({ tgId: 10, isOwner: true })).toEqual({}); expect(groupScope({ tgId: 10, isOwner: true }, 20)).toEqual({ user_id: 20 }); });
  it("generic CRUD cannot bypass Telegram verification", () => { expect(() => writableCollection("groups")).toThrow(); });
  it("Owner-disabled state takes precedence over a user's requested active state", () => { expect(groupAvailable({ is_active: true, access_enabled: false, connection_status: "verified", permissions: { forwarding: true, source: true, target: true } })).toBe(false); });
  it("a channel bot needs posting rights", () => { expect(botCapabilities("channel", { status: "administrator", can_post_messages: false }).can_send).toBe(false); expect(botCapabilities("channel", { status: "administrator", can_post_messages: true }).can_send).toBe(true); });
  it("non-admin group bots use actual Telegram send permissions", () => { expect(botCapabilities("supergroup", { status: "member" }, { can_send_messages: true })).toMatchObject({ member: true, administrator: false, can_send: true }); expect(botCapabilities("supergroup", { status: "member" }, { can_send_messages: false }).can_send).toBe(false); });
  it("removed or banned bots are disconnected", () => { expect(botCapabilities("group", { status: "left" }).member).toBe(false); expect(botCapabilities("group", { status: "kicked" }).can_send).toBe(false); });
});
// Provider responses below are isolated unit-test fixtures, never runtime data or evidence of a live connection.
describe("Telegram verification adapter", () => {
  const responses = (ownerStatus = "administrator", botStatus = "administrator", type = "supergroup") => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "unit-test-only");
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ok: true, result: { id: -1001234567890, title: "Unit fixture", type, username: "UnitFixture", permissions: { can_send_messages: true } } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { id: 99 } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { status: botStatus, can_post_messages: true } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { status: ownerStatus } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: 42 }));
    vi.stubGlobal("fetch", fetcher); return fetcher;
  };
  it("never claims access without configured Telegram credentials", async () => { vi.stubEnv("TELEGRAM_BOT_TOKEN", ""); await expect(verifyTelegramGroup("-12345", 10)).rejects.toThrow("not configured"); });
  it("retrieves the actual resolved identity, type and count", async () => { responses(); expect(await verifyTelegramGroup("@UnitFixture", 10)).toMatchObject({ telegram_chat_id: "-1001234567890", group_type: "supergroup", member_count: 42, connection_status: "verified" }); });
  it("retrieves channel information", async () => { responses("creator", "administrator", "channel"); expect((await verifyTelegramGroup("@UnitFixture", 10)).group_type).toBe("channel"); });
  it("requires the assigned user's verified Telegram administration", async () => { responses("member"); await expect(verifyTelegramGroup("-12345", 10)).rejects.toThrow("verified administrator"); });
  it("detects missing bot membership", async () => { responses("administrator", "left"); await expect(verifyTelegramGroup("-12345", 10)).rejects.toThrow("bot is not a member"); });
  it("represents unavailable counts as null", async () => { const f = responses(); f.mockReset();
    f.mockResolvedValueOnce(Response.json({ ok: true, result: { id: -12345, title: "Fixture", type: "group" } })).mockResolvedValueOnce(Response.json({ ok: true, result: { id: 99 } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { status: "administrator" } })).mockResolvedValueOnce(Response.json({ ok: true, result: { status: "creator" } }))
      .mockResolvedValueOnce(Response.json({ ok: false, error_code: 400, description: "Count unavailable" }, { status: 400 }));
    expect((await verifyTelegramGroup("-12345", 10)).member_count).toBeNull();
  });
  it("surfaces FloodWait without retrying or claiming connection", async () => { vi.stubEnv("TELEGRAM_BOT_TOKEN", "unit-test-only"); const f = vi.fn().mockResolvedValue(Response.json({ ok: false, error_code: 429, description: "Wait", parameters: { retry_after: 60 } }, { status: 429 })); vi.stubGlobal("fetch", f); await expect(verifyTelegramGroup("-12345", 10)).rejects.toMatchObject({ status: 429, retryAfter: 60 }); expect(f).toHaveBeenCalledTimes(1); });
});