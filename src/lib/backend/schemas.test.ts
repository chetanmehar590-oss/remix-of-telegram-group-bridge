import { describe, expect, it } from "vitest";
import { schemas, walletAdjust, withdrawalRequest } from "./schemas";
import { validatePatch, writableCollection } from "./crud.server";

describe("collection rules", () => {
  it("rejects non-https button links", () => {
    expect(() => schemas.templates.parse({ key: "welcome", title: "W", body: "Hi", buttons: [{ text: "Go", url: "http://x.com" }] })).toThrow();
  });
  it("partial update never resets fields to defaults", () => {
    expect(validatePatch("plans", { price: 599 })).toEqual({ price: 599 });
  });
  it("money collections cannot be edited directly", () => {
    expect(() => writableCollection("wallets")).toThrow();
    expect(() => writableCollection("transactions")).toThrow();
  });
  it("wallet amounts are validated", () => {
    expect(() => walletAdjust.parse({ telegramId: 1, amount: 0, reason: "x", idempotencyKey: "12345678" })).toThrow();
    expect(() => withdrawalRequest.parse({ amount: -5, method: "upi", destination: "a@b", idempotencyKey: "12345678" })).toThrow();
  });
});
