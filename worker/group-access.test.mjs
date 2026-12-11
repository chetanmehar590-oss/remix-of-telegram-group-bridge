import { test } from "node:test";
import assert from "node:assert/strict";
import { groupFilter, permittedChat } from "./group-access.mjs";
test("targets are scoped to the task user and all Owner gates", () => {
  assert.deepEqual(groupFilter(123, "-1001234567890"), { user_id: 123, telegram_chat_id: "-1001234567890", is_active: true, access_enabled: true, user_removed: { $ne: true }, connection_status: "verified", "permissions.forwarding": true, "permissions.target": true, "bot_permissions.can_send": true });
});
test("sources require read and source permissions", () => { const f = groupFilter(123, "-1001234567890", true); assert.equal(f["permissions.source"], true); assert.equal(f["bot_permissions.can_read"], true); assert.equal(f["permissions.target"], undefined); });
test("banned users never invoke Telegram", async () => { const db = { collection: () => ({ findOne: async () => null }) }; let calls = 0; assert.equal(await permittedChat(db, async () => { calls++; }, 123, "-123"), null); assert.equal(calls, 0); });
test("a disabled group never invokes Telegram", async () => { const db = { collection: n => ({ findOne: async () => n === "users" ? { account_status: "active" } : null }) }; let calls = 0; assert.equal(await permittedChat(db, async () => { calls++; }, 123, "-123"), null); assert.equal(calls, 0); });