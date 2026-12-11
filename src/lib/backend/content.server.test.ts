import { describe, it, expect, vi, beforeEach } from "vitest";
import { ObjectId, type Db } from "mongodb";
import { Query } from "mingo";
import { blankContent } from "./content";
import { contentAction, contentVersions, createCategory, createContent, deleteCategory, deleteContent, listContent, previewContent, publishedContent, updateContent } from "./content.server";
import { readOnlyCollections } from "./schemas";
import { indexSpecs } from "./mongo.server";
const owner = 1000000001;
function fixture() {
  const rows: Record<string, Record<string, any>[]> = {};
  const match = (d: any, f: any) => new Query(f).test(d);
  const apply = (d: any, u: any) => { Object.assign(d, u.$set ?? {}); for (const k of Object.keys(u.$unset ?? {})) delete d[k]; };
  const db = { client: { startSession: () => ({ withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: vi.fn() }) }, collection(name: string) { const data = rows[name] ?? (rows[name] = []); return {
    findOne: async (f: any = {}) => data.find(d => match(d, f)) ?? null,
    find(f: any = {}) { const found = data.filter(d => match(d, f)); const c = { sort: () => c, limit: () => c, toArray: async () => found }; return c; },
    insertOne: async (d: any) => { if (name === "content_templates" && data.some(x => x["name_key"] === d.name_key)) throw Object.assign(new Error("dup"), { code: 11000 }); const doc = { _id: d._id ?? new ObjectId(), ...d }; data.push(doc); return { insertedId: doc._id }; },
    updateOne: async (f: any, u: any, o: any = {}) => { let doc = data.find(d => match(d, f)); if (!doc && o.upsert) { doc = { _id: new ObjectId() }; data.push(doc); } if (!doc) return { matchedCount: 0 }; apply(doc, u); return { matchedCount: 1 }; },
    deleteOne: async (f: any) => { const i = data.findIndex(d => match(d, f)); if (i < 0) return { deletedCount: 0 }; data.splice(i, 1); return { deletedCount: 1 }; },
  }; } } as unknown as Db;
  return { db, rows };
}
const welcome = { ...blankContent(), name: "Welcome", slot: "Welcome" as const, category: "Welcome", text: "👋 Hi {{user_name}} **bold**" };
beforeEach(() => { vi.stubEnv("OWNER_TELEGRAM_ID", String(owner)); });
describe("Content MongoDB contracts", () => {
  it("rejects non-Owner actors on every write", async () => {
    const { db } = fixture();
    await expect(createContent(db, 123, { item: welcome })).rejects.toMatchObject({ status: 403 });
    await expect(listContent(db, 123, {})).rejects.toMatchObject({ status: 403 });
    expect(() => previewContent(123, { item: welcome })).toThrow("Owner only");
  });
  it("creates a draft that the Mini App cannot see until published", async () => {
    const { db, rows } = fixture();
    const r = await createContent(db, owner, { item: welcome });
    expect(r.version).toBe(1); expect(r.published).toBeNull();
    expect(await publishedContent(db, "en")).toEqual([]);
    const p = await contentAction(db, owner, r.id, { action: "publish", expectedVersion: 1 });
    expect(p.publishedVersion).toBe(2);
    expect((await publishedContent(db, "en"))[0]?.text).toBe(welcome.text);
    expect(rows["content_versions"]?.map(v => v["action"])).toEqual(["created", "published"]);
    expect(rows["activity_logs"]?.length).toBe(2);
  });
  it("edits stay draft-only until republished and stale versions are refused", async () => {
    const { db } = fixture();
    const r = await createContent(db, owner, { item: welcome });
    await contentAction(db, owner, r.id, { action: "publish", expectedVersion: 1 });
    await updateContent(db, owner, r.id, { item: { ...welcome, text: "Updated" }, expectedVersion: 2 });
    expect((await publishedContent(db, "en"))[0]?.text).toBe(welcome.text);
    await expect(updateContent(db, owner, r.id, { item: welcome, expectedVersion: 2 })).rejects.toMatchObject({ status: 409 });
    await contentAction(db, owner, r.id, { action: "publish", expectedVersion: 3 });
    expect((await publishedContent(db, "en"))[0]?.text).toBe("Updated");
  });
  it("duplicates into an unpublished library copy and blocks duplicate names and placements", async () => {
    const { db } = fixture();
    const r = await createContent(db, owner, { item: welcome });
    const copy = await contentAction(db, owner, r.id, { action: "duplicate", expectedVersion: 1 });
    expect(copy.draft.name).toBe("Welcome Copy"); expect(copy.draft.slot).toBe("Library"); expect(copy.published).toBeNull();
    await expect(createContent(db, owner, { item: { ...welcome, name: "welcome" } })).rejects.toMatchObject({ status: 409 });
    await expect(createContent(db, owner, { item: { ...welcome, name: "Another" } })).rejects.toMatchObject({ status: 409 });
    expect((await createContent(db, owner, { item: { ...welcome, name: "Hindi", language: "hi" } })).draft.language).toBe("hi");
  });
  it("disabling then publishing removes it; delete removes Mini App content but keeps history", async () => {
    const { db } = fixture();
    const r = await createContent(db, owner, { item: welcome });
    await contentAction(db, owner, r.id, { action: "publish", expectedVersion: 1 });
    await contentAction(db, owner, r.id, { action: "disable", expectedVersion: 2 });
    expect(await publishedContent(db, "en")).toHaveLength(1);
    await contentAction(db, owner, r.id, { action: "publish", expectedVersion: 3 });
    expect(await publishedContent(db, "en")).toHaveLength(0);
    await contentAction(db, owner, r.id, { action: "enable", expectedVersion: 4 });
    await contentAction(db, owner, r.id, { action: "publish", expectedVersion: 5 });
    await deleteContent(db, owner, r.id);
    expect(await publishedContent(db, "en")).toHaveLength(0);
    expect((await contentVersions(db, owner, r.id)).map(v => v.action)).toContain("deleted");
  });
  it("restores an earlier version as a new draft", async () => {
    const { db } = fixture();
    const r = await createContent(db, owner, { item: welcome });
    await updateContent(db, owner, r.id, { item: { ...welcome, text: "Second" }, expectedVersion: 1 });
    const back = await contentAction(db, owner, r.id, { action: "restore", expectedVersion: 2, version: 1 });
    expect(back.draft.text).toBe(welcome.text); expect(back.version).toBe(3);
  });
  it("hides scheduled and expired content from the Mini App", async () => {
    const { db } = fixture();
    const future = await createContent(db, owner, { item: { ...blankContent(), name: "Soon", slot: "Dashboard", text: "Soon", startAt: new Date(Date.now() + 864e5).toISOString() } });
    const past = await createContent(db, owner, { item: { ...blankContent(), name: "Old", slot: "Dashboard", text: "Old", expiresAt: new Date(Date.now() - 1000).toISOString() } });
    await contentAction(db, owner, future.id, { action: "publish", expectedVersion: 1 });
    await contentAction(db, owner, past.id, { action: "publish", expectedVersion: 1 });
    expect(await publishedContent(db, "en")).toEqual([]);
  });
  it("requires uploaded media to exist and custom categories to be created first", async () => {
    const { db } = fixture();
    await expect(createContent(db, owner, { item: { ...blankContent("Banners & Media"), name: "B", media: { type: "photo", source: "upload", ref: "a".repeat(24), name: "p", mime: "image/png", size: 1, alt: "p" } } })).rejects.toThrow("Uploaded media not found");
    await expect(createContent(db, owner, { item: { ...welcome, name: "X", slot: "Library", category: "Diwali" } })).rejects.toThrow("Unknown category");
    await createCategory(db, owner, { name: "Diwali" });
    await createContent(db, owner, { item: { ...welcome, name: "X", slot: "Library", category: "Diwali" } });
    await expect(deleteCategory(db, owner, "Diwali")).rejects.toMatchObject({ status: 409 });
  });
  it("keeps content collections out of generic CRUD and indexed", () => {
    for (const c of ["content_templates", "app_content", "content_categories", "content_versions"]) { expect(readOnlyCollections).toContain(c); expect(indexSpecs[c]?.length).toBeGreaterThan(0); }
  });
});
