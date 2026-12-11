import { describe, expect, it } from "vitest";
import { canUseProtected, effectiveLimits, effectiveStatus, userAction } from "./users";

const now = new Date("2026-12-01T12:00:00Z");
describe("user rules", () => {
  it("banned and deactivated users are blocked from protected operations", () => {
    expect(canUseProtected({ account_status: "banned" })).toEqual({ ok: false, reason: "banned" });
    expect(canUseProtected({ account_status: "inactive" })).toEqual({ ok: false, reason: "inactive" });
    expect(canUseProtected({ account_status: "active" })).toEqual({ ok: true });
  });
  it("users with no activity for over 7 days count as inactive", () => {
    expect(effectiveStatus({ account_status: "active", last_active: "2026-11-20T00:00:00Z" }, now)).toBe("inactive");
    expect(effectiveStatus({ account_status: "active", last_active: "2026-11-30T00:00:00Z" }, now)).toBe("active");
  });
  it("Owner limit overrides win over plan limits, and reset falls back to plan", () => {
    expect(effectiveLimits({ subscription_id: "pro", forwarding_limits: { daily: 20 } })).toEqual({ daily: 20, groups: 100000, speed: 10 });
    expect(effectiveLimits({ subscription_id: "pro" })).toEqual({ daily: 1000, groups: 100000, speed: 10 });
  });
  it("rejects unknown actions and invalid limits", () => {
    expect(() => userAction.parse({ action: "make_admin" })).toThrow();
    expect(() => userAction.parse({ action: "limits", forwarding_limits: { daily: -1, groups: 1, speed: 1 } })).toThrow();
  });
});
