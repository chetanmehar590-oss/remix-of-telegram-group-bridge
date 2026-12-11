import { describe, expect, it } from "vitest";
import { referralCommission, referralMilestones, referralLink } from "./referrals-demo";
describe("Referral reference rules", () => {
  it("uses the supplied @AdsFarming_bot for referral links", () => {
    expect(referralLink("CHETAN123")).toBe("https://t.me/AdsFarming_bot?start=CHETAN123");
  });
  it("gives Level 1 a 12% commission", () => { expect(referralCommission(499, 1)).toBe(59.88); });
  it("gives Level 2 a 6% commission", () => { expect(referralCommission(499, 2)).toBe(29.94); });
  it("gives Level 3 a 2% commission", () => { expect(referralCommission(499, 3)).toBe(9.98); });
  it("awards ₹100 at 10 invites", () => { expect(referralMilestones.find((m) => m.invites === 10)?.bonus).toBe(100); });
  it("awards ₹600 at 50 invites", () => { expect(referralMilestones.find((m) => m.invites === 50)?.bonus).toBe(600); });
  it("awards ₹1,500 at 100 invites", () => { expect(referralMilestones.find((m) => m.invites === 100)?.bonus).toBe(1500); });
  it("awards ₹10,000 at 500 invites", () => { expect(referralMilestones.find((m) => m.invites === 500)?.bonus).toBe(10000); });
});