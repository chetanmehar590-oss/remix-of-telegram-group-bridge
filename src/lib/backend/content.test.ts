import { describe, expect, it } from "vitest";
import { blankContent, contentSchema, contentMediaSchema, isLive, parseRich, placementKey, renderVariables } from "./content";
const msg = { ...blankContent(), name: "Welcome", slot: "Welcome" as const, text: "Hi {{user_name}}" };
describe("Content validation", () => {
  it.each(["javascript:alert(1)", "http://example.com", "https://user:pw@example.com"])("rejects unsafe button URL %s", url => { expect(contentSchema.safeParse({ ...msg, buttons: [{ text: "Open", url }] }).success).toBe(false); });
  it("rejects unsafe links inside text", () => { expect(contentSchema.safeParse({ ...msg, text: "[x](http://evil.test)" }).success).toBe(false); });
  it("requires text on a message template", () => { expect(contentSchema.safeParse({ ...msg, text: " " }).success).toBe(false); });
  it("rejects unknown variables", () => { expect(contentSchema.safeParse({ ...msg, text: "{{secret}}" }).success).toBe(false); });
  it("rejects a label placement for a message", () => { expect(contentSchema.safeParse({ ...msg, slot: "Forward Button" }).success).toBe(false); });
  it("requires expiry after start", () => { expect(contentSchema.safeParse({ ...msg, startAt: "2026-12-05T00:00:00.000Z", expiresAt: "2026-12-04T00:00:00.000Z" }).success).toBe(false); });
  it("accepts page placements for banners with media", () => { expect(contentSchema.safeParse({ ...blankContent("Banners & Media"), name: "Promo", slot: "Payment Page", media: { type: "photo", source: "upload", ref: "a".repeat(24), name: "p.png", mime: "image/png", size: 10, alt: "Promo" } }).success).toBe(true); });
  it("rejects uploaded media with the wrong format and non-HTTPS links", () => {
    expect(contentMediaSchema.safeParse({ type: "video", source: "upload", ref: "a".repeat(24), name: "v", mime: "image/png", size: 1, alt: "v" }).success).toBe(false);
    expect(contentMediaSchema.safeParse({ type: "document", source: "url", ref: "http://x.test/a.pdf", name: "a", mime: "application/pdf", size: 0, alt: "a" }).success).toBe(false);
  });
});
describe("Rendering", () => {
  it("uses samples only in Owner preview and blanks unknown values in the Mini App", () => {
    expect(renderVariables("Hi {{user_name}} {{plan_name}}", { user_name: "Rahul" }, true)).toBe("Hi Rahul Pro");
    expect(renderVariables("Hi {{user_name}} {{plan_name}}", { user_name: "Rahul" })).toBe("Hi Rahul ");
  });
  it("parses bold, italic and safe links without HTML", () => {
    expect(parseRich("**B** __I__ [L](https://t.me/x) <b>")).toEqual([{ text: "B", bold: true }, { text: " " }, { text: "I", italic: true }, { text: " " }, { text: "L", href: "https://t.me/x" }, { text: " <b>" }]);
  });
  it("live window respects enable, start and expiry", () => {
    const now = Date.parse("2026-12-03T10:00:00Z");
    expect(isLive({ active: true, startAt: null, expiresAt: null }, now)).toBe(true);
    expect(isLive({ active: false, startAt: null, expiresAt: null }, now)).toBe(false);
    expect(isLive({ active: true, startAt: "2026-12-04T00:00:00Z", expiresAt: null }, now)).toBe(false);
    expect(isLive({ active: true, startAt: null, expiresAt: "2026-12-03T09:00:00Z" }, now)).toBe(false);
  });
  it("only single placements get a unique key per language", () => { expect(placementKey({ slot: "Welcome", language: "hi" })).toBe("Welcome:hi"); expect(placementKey({ slot: "Dashboard", language: "en" })).toBeNull(); });
});
