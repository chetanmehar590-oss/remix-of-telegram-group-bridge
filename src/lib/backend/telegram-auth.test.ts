import { describe, expect, it } from "vitest";
import { isOwnerId, signSession, verifyInitData, verifySession } from "./telegram-auth";

const enc = new TextEncoder();
async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
async function makeInitData(token: string, user: object, authDate: number) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: "AAE", user: JSON.stringify(user) });
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const hash = [...new Uint8Array(await hmac(await hmac(enc.encode("WebAppData"), token), dcs))].map((x) => x.toString(16).padStart(2, "0")).join("");
  p.set("hash", hash);
  return p.toString();
}
const TOKEN = "123456:TEST_token";
const now = 1_800_000_000;

describe("Telegram initData", () => {
  it("accepts correctly signed data", async () => {
    const r = await verifyInitData(await makeInitData(TOKEN, { id: 42, username: "a" }, now), TOKEN, 86400, now);
    expect(r.user.id).toBe(42);
  });
  it("rejects a forged user id", async () => {
    const data = (await makeInitData(TOKEN, { id: 42 }, now)).replace(encodeURIComponent('"id":42'), encodeURIComponent('"id":1000000001'));
    await expect(verifyInitData(data, TOKEN, 86400, now)).rejects.toThrow("signature");
  });
  it("rejects data signed with another bot token", async () => {
    await expect(verifyInitData(await makeInitData("999:other", { id: 42 }, now), TOKEN, 86400, now)).rejects.toThrow();
  });
  it("rejects future-dated signed identity", async () => {
    await expect(verifyInitData(await makeInitData(TOKEN, { id: 42 }, now + 60), TOKEN, 86400, now)).rejects.toThrow("expired");
  });
  it("rejects duplicate identity fields", async () => {
    const data = await makeInitData(TOKEN, { id: 42 }, now);
    await expect(verifyInitData(data + '&user=' + encodeURIComponent('{"id":43}'), TOKEN, 86400, now)).rejects.toThrow("duplicate");
  });
  it("rejects nonpositive identity", async () => {
    await expect(verifyInitData(await makeInitData(TOKEN, { id: 0 }, now), TOKEN, 86400, now)).rejects.toThrow("invalid");
  });
  it("rejects expired data", async () => {
    await expect(verifyInitData(await makeInitData(TOKEN, { id: 42 }, now - 90000), TOKEN, 86400, now)).rejects.toThrow("expired");
  });
});

describe("sessions and owner", () => {
  it("round-trips and rejects tampering or expiry", async () => {
    const t = await signSession({ tgId: 5, sid: "s", exp: now + 60 }, "secret");
    expect((await verifySession(t, "secret", now)).tgId).toBe(5);
    await expect(verifySession(t, "other", now)).rejects.toThrow();
    await expect(verifySession(t, "secret", now + 61)).rejects.toThrow("expired");
  });
  it("only the configured owner id is owner", () => {
    expect(isOwnerId(1000000001, "1000000001")).toBe(true);
    expect(isOwnerId(1, "1000000001")).toBe(false);
    expect(isOwnerId(1, undefined)).toBe(false);
  });
});
