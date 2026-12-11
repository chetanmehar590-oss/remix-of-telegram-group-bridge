import { beforeEach, describe, expect, it, vi } from "vitest";
import { forwardingGroups, getManagedGroups } from "./group-store";
const fixtures = vi.hoisted(() => ({ groups: Array.from({ length: 4 }, (_, i) => ({ id: `unit-${i}`, chatId: `-100123456${i}`, name: `Unit fixture ${i}`, username: "", members: null, type: "Group" as const,
 active: true, forwarding: true, source: true, autoJoin: false, forceJoin: false, priority: i + 1, delay: 5, accessEnabled: true, connection: "verified", canSend: true, canRead: true })) }));
vi.mock("./group-store", async importOriginal => ({ ...await importOriginal<typeof import("./group-store")>(), getManagedGroups: () => fixtures.groups }));
function resetGroupStore() { fixtures.groups.forEach(g => { g.active = true; g.forwarding = true; g.source = true; }); }
function patchManagedGroups(ids: string[], patch: { active?: boolean; forwarding?: boolean }) { fixtures.groups.forEach(g => { if (ids.includes(g.id)) { Object.assign(g, patch); if (patch.forwarding === false) g.source = false; } }); }
import { resetForwardingDemo, getForwardingDemo, createDemoTask, controlDemoTask, saveForwardingSettings, validateTask, nextAllowedAt, transitionTask, type TaskDraft } from "./forwarding-demo";

beforeEach(() => { resetGroupStore(); resetForwardingDemo(); });
function draft(): TaskDraft {
  const groups = forwardingGroups(getManagedGroups()); const source = groups.find(g => g.source);
  const target = groups.find(g => g.id !== source?.id);
  if (!source || !target) throw new Error("Missing sample groups");
  return { name: "Test Forward", sourceId: source.id, targetIds: [target.id], messageType: "Recent messages", message: "", messageLimit: 100, delay: 5, accountLimit: 2, automatic: false, media: true };
}
describe("Forwarding control preview", () => {
  it("creates queued tasks without recording sends", () => { const task = createDemoTask(draft()); expect(task.status).toBe("Queued"); expect(task.processed).toBe(0); expect(task.progress).toBe(0); });
  it("supports resume pause stop and prohibits restarting stopped work", () => { const task = createDemoTask(draft()); controlDemoTask(task.id, "Resume"); expect(getForwardingDemo().tasks.find(t => t.id === task.id)?.status).toBe("Running"); controlDemoTask(task.id, "Pause"); expect(getForwardingDemo().tasks.find(t => t.id === task.id)?.status).toBe("Paused"); controlDemoTask(task.id, "Stop"); expect(getForwardingDemo().tasks.find(t => t.id === task.id)?.status).toBe("Stopped"); expect(() => controlDemoTask(task.id, "Resume")).toThrow(); });
  it("rejects owner-disabled targets at creation and resume", () => { const data = draft(); const task = createDemoTask(data); patchManagedGroups(data.targetIds, { active: false }); expect(() => createDemoTask(data)).toThrow("Target unavailable"); expect(() => controlDemoTask(task.id, "Resume")).toThrow("Target unavailable"); });
  it("rejects blocked forwarding sources", () => { const data = draft(); patchManagedGroups([data.sourceId], { forwarding: false }); expect(() => createDemoTask(data)).toThrow("forwarding source"); });
  it("enforces owner message limits", () => { expect(() => validateTask({ ...draft(), messageLimit: 101 }, getManagedGroups(), { ...getForwardingDemo().settings, messageLimit: 100 })).toThrow("Message limit is 100"); });
  it("enforces owner group limits", () => { const data = draft(); data.targetIds = forwardingGroups(getManagedGroups()).filter(g => g.id !== data.sourceId).slice(0, 2).map(g => g.id); expect(() => validateTask(data, getManagedGroups(), { ...getForwardingDemo().settings, groupLimit: 1 })).toThrow("Group limit is 1"); });
  it("enforces owner account limits", () => { expect(() => validateTask({ ...draft(), accountLimit: 3 }, getManagedGroups(), { ...getForwardingDemo().settings, accountLimit: 2 })).toThrow("Account limit is 2"); });
  it("rejects duplicate targets and self-forwarding", () => { const data = draft(); expect(() => createDemoTask({ ...data, targetIds: [...data.targetIds, ...data.targetIds] })).toThrow(); expect(() => createDemoTask({ ...data, targetIds: [data.sourceId] })).toThrow("identical to source"); });
  it("enforces global media OFF", () => { saveForwardingSettings({ ...getForwardingDemo().settings, media: false }); expect(() => createDemoTask(draft())).toThrow("Media forwarding is disabled"); });
  it("enforces Auto Forward OFF", () => { expect(() => createDemoTask({ ...draft(), automatic: true })).toThrow("Auto Forward is disabled"); });
  it("pauses automatic work when owner disables Auto Forward", () => { saveForwardingSettings({ ...getForwardingDemo().settings, autoForward: true }); const task = createDemoTask({ ...draft(), automatic: true }); controlDemoTask(task.id, "Resume"); saveForwardingSettings({ ...getForwardingDemo().settings, autoForward: false }); expect(getForwardingDemo().tasks.find(t => t.id === task.id)?.status).toBe("Paused"); });
  it("requires a custom message when selected", () => { expect(() => createDemoTask({ ...draft(), messageType: "Custom message" })).toThrow("Enter a custom message"); });
  it("retains the configured delay floor", () => { expect(() => createDemoTask({ ...draft(), delay: 1 })).toThrow("Minimum delay is 5"); });
});
describe("Telegram API and FloodWait timing", () => {
  it("cannot send before the provider FloodWait ends even at maximum requested speed", () => { expect(nextAllowedAt(1000, 0, 30, 100, 1, 61000)).toBe(61000); });
  it("caps requested speed at the provider supplied API interval", () => { expect(nextAllowedAt(1000, 1000, 30, 3000, 1, 0)).toBe(4000); });
  it("honors the longer group delay", () => { expect(nextAllowedAt(1000, 1000, 30, 3000, 5, 0)).toBe(6000); });
  it("prevents resuming an active FloodWait", () => { const task = { ...createDemoTask(draft()), status: "FloodWait" as const, retryAt: 61000 }; expect(() => transitionTask(task, "Resume", 1000, getForwardingDemo().settings)).toThrow("FloodWait active"); expect(transitionTask(task, "Resume", 61000, getForwardingDemo().settings).status).toBe("Running"); });
  it("bounds error retries", () => { const task = { ...createDemoTask(draft()), status: "Failed" as const, retries: 3 }; expect(() => transitionTask(task, "Retry", 1000, getForwardingDemo().settings)).toThrow("Retry limit reached"); });
});