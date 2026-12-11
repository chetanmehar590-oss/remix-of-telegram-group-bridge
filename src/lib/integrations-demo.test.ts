import { describe, it, expect } from "vitest";
import { initialIntegrations, saveIntegration, saveWebhook } from "./integrations-demo";
const base = initialIntegrations[0]!;
describe("integrations config", () => {
  it("accepts https config and edits in place", () => {
    const l = saveIntegration(initialIntegrations, { ...base, dailyLimit: 50 });
    expect(l.find(i => i.id === "tg")!.dailyLimit).toBe(50);
    expect(l).toHaveLength(initialIntegrations.length);
  });
  it("rejects http URLs and pasted keys", () => {
    expect(() => saveIntegration([], { ...base, baseUrl: "http://x.com" })).toThrow();
    expect(() => saveIntegration([], { ...base, baseUrl: "https://x.com/?key=abc" })).toThrow();
    expect(() => saveWebhook([], { id: "w", name: "Pay", url: "https://x.com/bot123:ABC", event: "payment" })).toThrow();
  });
});
