import { describe, expect, it } from "vitest";
import { buildChain, defaultReferralSettings as d, depositRewards, parseStartCode, referralCodeFor, referralLink, referralSettingsSchema, signupReward, type Beneficiary } from "./referrals";

const b = (telegramId: number, level: 1 | 2 | 3, extra: Partial<Beneficiary> = {}): Beneficiary => ({ telegramId, level, active: true, plan: "pro", earnedLast30: 0, ...extra });
describe("referral links", () => {
  it("generates a unique code and link per Telegram ID", () => {
    expect(referralCodeFor(1000000001)).not.toBe(referralCodeFor(8366177401));
    expect(referralLink("AdsFarming_bot", referralCodeFor(35))).toBe("https://t.me/AdsFarming_bot?start=YFZ");
  });
  it("parses start params and /start messages, rejecting junk", () => {
    expect(parseStartCode("YFZ")).toBe("YFZ");
    expect(parseStartCode("/start ref_yfz")).toBe("YFZ");
    expect(parseStartCode("hello")).toBeNull();
    expect(parseStartCode("YF$$")).toBeNull();
  });
});
describe("attribution chain", () => {
  const up: Record<number, number> = { 2: 3, 3: 4, 4: 5 };
  it("builds three levels", () => expect(buildChain(1, 2, (id) => up[id])).toEqual([2, 3, 4]));
  it("blocks self-referral", () => expect(buildChain(7, 7, () => null)).toEqual([]));
  it("stops at cycles back to the new user", () => expect(buildChain(1, 2, (id) => (id === 2 ? 1 : null))).toEqual([2]));
});
describe("commissions", () => {
  it("pays level 1/2/3 at configured rates on a verified deposit", () => {
    const r = depositRewards(d, 1000, false, [b(2, 1), b(3, 2), b(4, 3)]);
    expect(r.map((x) => [x.telegramId, x.amount])).toEqual([[2, 120], [3, 60], [4, 20]]);
  });
  it("adds the first-deposit bonus only to level 1 and only on the first deposit", () => {
    expect(depositRewards(d, 1000, true, [b(2, 1), b(3, 2)]).filter((x) => x.type === "first_deposit")).toEqual([expect.objectContaining({ telegramId: 2, amount: 50 })]);
  });
  it("multi-level off pays only level 1", () => expect(depositRewards({ ...d, multiLevel: false }, 1000, false, [b(2, 1), b(3, 2)]).length).toBe(1));
  it("respects system off, minimum deposit, inactive referrers, plans and caps", () => {
    expect(depositRewards({ ...d, enabled: false }, 1000, true, [b(2, 1)])).toEqual([]);
    expect(depositRewards({ ...d, minDepositForReward: 500 }, 499, true, [b(2, 1)])).toEqual([]);
    expect(depositRewards(d, 1000, false, [b(2, 1, { active: false })])).toEqual([]);
    expect(depositRewards({ ...d, eligiblePlans: ["ultra"] }, 1000, false, [b(2, 1)])).toEqual([]);
    expect(depositRewards({ ...d, monthlyCapPerUser: 100 }, 1000, false, [b(2, 1, { earnedLast30: 30 })])[0]?.amount).toBe(70);
  });
  it("signup bonus follows settings", () => {
    expect(signupReward(d, { active: true, plan: "free", earnedLast30: 0 })).toBe(10);
    expect(signupReward({ ...d, rewardsEnabled: false }, { active: true, plan: "free", earnedLast30: 0 })).toBe(0);
  });
  it("rejects combined commission above 100%", () => {
    expect(() => referralSettingsSchema.parse({ ...d, rates: [60, 30, 20] })).toThrow();
  });
});
