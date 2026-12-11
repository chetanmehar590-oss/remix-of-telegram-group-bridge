import { describe, it, expect } from "vitest";
import { planInput } from "./billing";
import { DEFAULT_PLANS } from "./billing.server";
describe("default plans", () => {
  it("match the Owner's chosen prices and account limits", () => {
    const m = Object.fromEntries(DEFAULT_PLANS.map((p) => [p.code, p]));
    expect([m["free"]!.price, m["basic"]!.price, m["pro"]!.price, m["ultra"]!.price]).toEqual([0, 199, 499, 999]);
    expect([m["free"]!.limits.accounts, m["basic"]!.limits.accounts, m["pro"]!.limits.accounts]).toEqual([1, 5, 50]);
    expect(m["ultra"]!.limits.accounts).toBe(100000000);
    for (const p of DEFAULT_PLANS) expect(planInput.safeParse(p).success).toBe(true);
  });
});
