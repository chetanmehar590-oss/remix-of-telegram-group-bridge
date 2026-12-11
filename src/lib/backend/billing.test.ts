import { describe, expect, it } from "vitest";
import { planInput, starsFor, subscriptionPeriod, withdrawalQuote, isExpired, defaultWithdrawalRules } from "./billing";

const now = new Date("2026-12-01T00:00:00Z");
const pro = { code: "pro", price: 499, durationDays: 30 };
describe("subscriptions", () => {
  it("renew extends from the current end date", () => {
    const end = new Date("2026-12-10T00:00:00Z");
    expect(subscriptionPeriod("renew", { planCode: "pro", endsAt: end, price: 499 }, pro, now).endsAt.toISOString()).toBe("2027-01-09T00:00:00.000Z");
  });
  it("renew after expiry starts from now", () => {
    expect(subscriptionPeriod("renew", { planCode: "pro", endsAt: new Date("2026-11-01"), price: 499 }, pro, now).endsAt.toISOString()).toBe("2026-12-31T00:00:00.000Z");
  });
  it("upgrade needs a higher price", () => {
    expect(() => subscriptionPeriod("upgrade", { planCode: "ultra", endsAt: now, price: 999 }, pro, now)).toThrow("higher-priced");
  });
  it("cannot buy the plan already active", () => {
    expect(() => subscriptionPeriod("purchase", { planCode: "pro", endsAt: new Date("2027-01-01"), price: 499 }, pro, now)).toThrow("Renew");
  });
  it("detects expiry", () => { expect(isExpired(new Date("2026-11-30"), now)).toBe(true); expect(isExpired(new Date("2026-12-02"), now)).toBe(false); });
});
describe("withdrawals", () => {
  const rules = { ...defaultWithdrawalRules, enabled: true, min: 100, max: 5000, feeFixed: 10, feePercent: 2, methods: ["upi" as const] };
  it("applies fee and limits", () => {
    expect(withdrawalQuote(1000, "upi", rules)).toEqual({ amount: 1000, fee: 30, payout: 970 });
    expect(() => withdrawalQuote(50, "upi", rules)).toThrow("Minimum");
    expect(() => withdrawalQuote(6000, "upi", rules)).toThrow("Maximum");
    expect(() => withdrawalQuote(500, "ton", rules)).toThrow("method");
    expect(() => withdrawalQuote(500, "upi", { ...rules, enabled: false })).toThrow("off");
  });
});
describe("plans and stars", () => {
  it("rejects negative price and zero duration", () => {
    const base = { code: "pro", name: "Pro", price: 499, durationDays: 30, limits: { dailyMessages: 1, monthlyMessages: 1, accounts: 1, groups: 1, forwardingTasks: 1, scheduledTasks: 1 } };
    expect(planInput.safeParse(base).success).toBe(true);
    expect(planInput.safeParse({ ...base, price: -1 }).success).toBe(false);
    expect(planInput.safeParse({ ...base, durationDays: 0 }).success).toBe(false);
  });
  it("rounds stars up", () => { expect(starsFor(100, 1.5)).toBe(67); expect(starsFor(3, 1)).toBe(3); });
});
