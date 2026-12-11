import { describe, expect, it } from "vitest";
import { defaultSettings, isMaintenanceActive, mergeSections, pickSection, publicChatFromLink, settingsSchema, blockedReason } from "../app-settings-store";
import { forwardingTaskDecision, registrationDecision } from "./app-config.server";

const task = { automatic: false, message: "", messageType: "Recent messages", media: false };
describe("Step 10 App Settings rules", () => {
  it("app name/description/support links persist per section and merge back", () => {
    const s = mergeSections({ general: { ...pickSection({ ...defaultSettings, name: "Ads Farming", description: "New", supportLink: "https://t.me/help_desk" }, "general") } });
    expect([s.name, s.description, s.supportLink]).toEqual(["Ads Farming", "New", "https://t.me/help_desk"]);
  });
  it("an invalid stored section falls back to defaults for that section only", () => {
    const s = mergeSections({ general: { name: "" }, limits: { maxGroups: 7 } });
    expect(s.name).toBe(defaultSettings.name); expect(s.maxGroups).toBe(7);
  });
  it("registration OFF refuses new users but not existing users or the Owner", () => {
    const off = { ...defaultSettings, registration: false };
    expect(registrationDecision(off, { isOwner: false, exists: false })).toMatch(/closed/);
    expect(registrationDecision(off, { isOwner: false, exists: true })).toBeNull();
    expect(registrationDecision(off, { isOwner: true, exists: false })).toBeNull();
  });
  it("Telegram login OFF refuses every non-Owner login", () => { expect(registrationDecision({ ...defaultSettings, telegramLogin: false }, { isOwner: false, exists: true })).toMatch(/disabled/); });
  it("require verified user needs a username for new users", () => { expect(registrationDecision({ ...defaultSettings, requireVerified: true }, { isOwner: false, exists: false, username: null })).toMatch(/username/); });
  it("force join requires public t.me links so the bot can verify membership", () => {
    expect(settingsSchema.safeParse({ ...defaultSettings, forceJoin: true, forceChannel: "https://t.me/+AbCdInvite" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...defaultSettings, forceJoin: true, forceChannel: "https://t.me/yonic_news" }).success).toBe(true);
    expect(publicChatFromLink("https://t.me/yonic_news")).toBe("@yonic_news");
  });
  it("maintenance respects the start/end window", () => {
    const s = { ...defaultSettings, maintenance: true, maintenanceStart: "2026-01-01T10:00:00.000Z", maintenanceEnd: "2026-01-01T12:00:00.000Z" };
    expect(isMaintenanceActive(s, Date.parse("2026-01-01T09:59:00Z"))).toBe(false);
    expect(isMaintenanceActive(s, Date.parse("2026-01-01T11:00:00Z"))).toBe(true);
    expect(isMaintenanceActive(s, Date.parse("2026-01-01T12:00:00Z"))).toBe(false);
    expect(blockedReason("/admin/app-settings", s, Date.parse("2026-01-01T11:00:00Z"))).toBeNull();
  });
  it("maintenance end must be after start", () => { expect(settingsSchema.safeParse({ ...defaultSettings, maintenanceStart: "2026-01-02T00:00:00Z", maintenanceEnd: "2026-01-01T00:00:00Z" }).success).toBe(false); });
  it("scheduler OFF blocks scheduled and automatic tasks", () => {
    const off = { ...defaultSettings, features: { ...defaultSettings.features, scheduler: false } };
    expect(forwardingTaskDecision(off, { ...task, runAt: new Date(Date.now() + 3600e3).toISOString() }, 0)).toMatch(/Scheduler/);
    expect(forwardingTaskDecision(off, { ...task, automatic: true }, 0)).toMatch(/Scheduler/);
    expect(forwardingTaskDecision(off, task, 0)).toBeNull();
  });
  it("maximum scheduled tasks blocks at the limit", () => {
    const runAt = new Date(Date.now() + 3600e3).toISOString();
    expect(forwardingTaskDecision({ ...defaultSettings, maxScheduledTasks: 2 }, { ...task, runAt }, 2)).toMatch(/Maximum/);
    expect(forwardingTaskDecision({ ...defaultSettings, maxScheduledTasks: 2 }, { ...task, runAt }, 1)).toBeNull();
  });
  it("message length and media rules apply", () => {
    expect(forwardingTaskDecision({ ...defaultSettings, maxMessageLength: 5 }, { ...task, messageType: "Custom message", message: "123456" }, 0)).toMatch(/longer/);
    expect(forwardingTaskDecision({ ...defaultSettings, allowedMedia: [] }, { ...task, media: true }, 0)).toMatch(/Media/);
  });
});
