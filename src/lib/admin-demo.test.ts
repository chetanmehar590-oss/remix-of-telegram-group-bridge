import { describe, it, expect } from "vitest";
import { permissionNames, roleDraft, adjustBalance, demoUsers, resetLimits, isInactive } from "./admin-demo";
describe("Admin presentation rules", () => {
  it("Owner draft includes every permission", () => expect(roleDraft("Owner")).toEqual([...permissionNames]));
  it("other admin drafts have only delegated permissions", () => {
    expect(roleDraft("Support")).toEqual(["Support & Tickets", "View Activity Logs"]);
    expect(roleDraft("Support")).not.toContain("Payments & Wallets");
  });
  it("adds and deducts balance without allowing negative balance", () => {
    const user = demoUsers[0]; if (!user) throw new Error("Missing fixture");
    expect(adjustBalance(user, 50, false).balance).toBe(2500);
    expect(adjustBalance(user, 50, true).balance).toBe(2400);
    expect(() => adjustBalance(user, 2451, true)).toThrow();
  });
  it("reset limits restores the plan defaults", () => {
    const u = demoUsers[1]!; const r = resetLimits({ ...u, daily: 9, groups: 1, speed: 1 });
    expect([r.daily, r.groups, r.speed]).toEqual([300, 1000, 5]);
  });
  it("inactive means no activity for more than 7 days and not banned", () => {
    const u = demoUsers[0]!;
    expect(isInactive({ ...u, lastActive: "2026-11-20" }, "2026-12-01")).toBe(true);
    expect(isInactive({ ...u, lastActive: "2026-11-25" }, "2026-12-01")).toBe(false);
    expect(isInactive({ ...u, banned: true, lastActive: "2026-11-01" }, "2026-12-01")).toBe(false);
  });
});
