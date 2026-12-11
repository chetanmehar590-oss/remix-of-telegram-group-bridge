import { describe, expect, it } from "vitest";
import { forwardingGroups, sourceGroups, groupCsv, parseGroupCsv, type ManagedGroup } from "./group-store";
const fixture: ManagedGroup = { id: "a".repeat(24), chatId: "-1001234567890", name: 'Unit, "fixture"', username: "", members: null, type: "Group", active: true,
  forwarding: true, source: true, autoJoin: false, forceJoin: false, priority: 2, delay: 15, userId: 123, connection: "verified", accessEnabled: true, canSend: true, canRead: true };
describe("real group browser adapter rules", () => {
  it("Owner-disabled groups cannot be forwarding targets", () => { expect(forwardingGroups([{ ...fixture, accessEnabled: false }])).toEqual([]); });
  it("inactive groups cannot be forwarding targets", () => { expect(forwardingGroups([{ ...fixture, active: false }])).toEqual([]); });
  it("forwarding permissions must be enabled", () => { expect(forwardingGroups([{ ...fixture, forwarding: false }])).toEqual([]); });
  it("unverified groups are never targets", () => { expect(forwardingGroups([{ ...fixture, connection: "disconnected" }])).toEqual([]); });
  it("read-only bots may supply sources but not targets", () => { const readOnly = { ...fixture, canSend: false }; expect(sourceGroups([readOnly])).toHaveLength(1); expect(forwardingGroups([readOnly])).toEqual([]); });
  it("Owner-blocked sources cannot be selected", () => { expect(sourceGroups([{ ...fixture, source: false }])).toEqual([]); });
  it("exports quoted names and imports only request fields, not fabricated connection evidence", () => {
    const rows = parseGroupCsv(groupCsv([fixture])); expect(rows[0]).toMatchObject({ telegram_chat_id: "-1001234567890", group_name: 'Unit, "fixture"', user_id: 123 });
    expect(rows[0]).not.toHaveProperty("connection_status"); expect(rows[0]).not.toHaveProperty("member_count");
  });
  it("user imports cannot choose another user's ID", () => { expect(parseGroupCsv(groupCsv([fixture]), false)[0]).not.toHaveProperty("user_id"); });
  it("rejects malformed CSV references rather than silently skipping rows", () => { expect(() => parseGroupCsv("telegram_chat_id,group_name\nhello,invalid")).toThrow(); });
});