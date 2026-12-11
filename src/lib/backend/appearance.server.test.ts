import { describe, it, expect, vi, beforeEach } from "vitest";
import { type Db } from "mongodb";
import { Query } from "mingo";
import { defaultAppearance, lightAppearance } from "./appearance";
import { appearanceAction, applyThemeToDraft, brandingAsset, createTheme, deleteTheme, duplicateTheme, getAdminAppearance, publishedAppearance, saveDraft, updateTheme } from "./appearance.server";
import { readOnlyCollections } from "./schemas";
import { indexSpecs } from "./mongo.server";
const owner = 1000000001;
function fixture() {
  const rows: Record<string, Record<string, any>[]> = {};
  const match = (d: any, f: any) => new Query(f).test(d);
  const db = { client: { startSession: () => ({ withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: vi.fn() }) }, collection(name: string) { const data = rows[name] ?? (rows[name] = []); return {
    findOne: async (f: any = {}) => data.find(d => match(d, f)) ?? null,
    find(f: any = {}) { const found = data.filter(d => match(d, f)); const c = { sort: () => c, limit: () => c, toArray: async () => found }; return c; },
    insertOne: async (d: any) => { if (data.some(x => (d._id !== undefined && x["_id"] === d._id) || (name === "themes" && x["key"] === d.key) || (name === "theme_versions" && x["version"] === d.version))) throw Object.assign(new Error("dup"), { code: 11000 }); data.push(structuredClone(d)); return { insertedId: d._id }; },
    updateOne: async (f: any, u: any) => { const doc = data.find(d => match(d, f)); if (!doc) return { matchedCount: 0 }; Object.assign(doc, structuredClone(u.$set ?? {})); return { matchedCount: 1 }; },
    deleteOne: async (f: any) => { const i = data.findIndex(d => match(d, f)); if (i < 0) return { deletedCount: 0 }; data.splice(i, 1); return { deletedCount: 1 }; },
  }; } } as unknown as Db;
  return { db, rows };
}
beforeEach(() => { vi.stubEnv("OWNER_TELEGRAM_ID", String(owner)); });
describe("Appearance MongoDB contracts", () => {
  it("rejects non-Owner actors", async () => {
    const { db } = fixture();
    await expect(getAdminAppearance(db, 1)).rejects.toMatchObject({ status: 403 });
    await expect(saveDraft(db, 1, { settings: defaultAppearance, expectedVersion: 0 })).rejects.toMatchObject({ status: 403 });
    await expect(appearanceAction(db, 1, { action: "publish", expectedVersion: 1 })).rejects.toMatchObject({ status: 403 });
    await expect(createTheme(db, 1, { name: "X", settings: defaultAppearance })).rejects.toMatchObject({ status: 403 });
  });
  it("keeps primary/secondary color drafts away from users until Publish", async () => {
    const { db, rows } = fixture();
    const s = await saveDraft(db, owner, { settings: { ...defaultAppearance, primary: "#123456", secondary: "#654321", mode: "Custom" }, expectedVersion: 0 });
    expect(s.version).toBe(1);
    expect((await publishedAppearance(db)).theme).toBeNull();
    const p = await appearanceAction(db, owner, { action: "publish", expectedVersion: 1 });
    expect(p.publishedVersion).toBe(1);
    const live = await publishedAppearance(db);
    expect(live.theme?.primary).toBe("#123456"); expect(live.theme?.secondary).toBe("#654321");
    await saveDraft(db, owner, { settings: { ...defaultAppearance, primary: "#000000" }, expectedVersion: p.version });
    expect((await publishedAppearance(db)).theme?.primary).toBe("#123456");
    expect(rows["theme_versions"]?.length).toBe(1);
    expect(rows["activity_logs"]?.map(l => l["action"])).toEqual(["appearance_draft_saved", "appearance_published", "appearance_draft_saved"]);
  });
  it("rejects stale saves and invalid values", async () => {
    const { db } = fixture();
    await saveDraft(db, owner, { settings: defaultAppearance, expectedVersion: 0 });
    await expect(saveDraft(db, owner, { settings: defaultAppearance, expectedVersion: 0 })).rejects.toMatchObject({ status: 409 });
    await expect(saveDraft(db, owner, { settings: { ...defaultAppearance, primary: "red;x" }, expectedVersion: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(saveDraft(db, owner, { settings: { ...defaultAppearance, logo: "a".repeat(24) }, expectedVersion: 1 })).rejects.toMatchObject({ status: 400 });
  });
  it("publishes dark, light and custom themes with fonts, buttons and cards", async () => {
    const { db } = fixture();
    let v = (await applyThemeToDraft(db, owner, "builtin-light", { expectedVersion: 0 })).version;
    v = (await appearanceAction(db, owner, { action: "publish", expectedVersion: v })).version;
    expect((await publishedAppearance(db)).theme).toMatchObject({ mode: "Light", dark: false, background: lightAppearance.background });
    const custom = { ...defaultAppearance, mode: "Custom" as const, font: "Georgia" as const, fontSize: 16, button: "Outline" as const, buttonRadius: 20, cards: "Solid" as const, radius: 4, shadowStyle: "Strong" as const };
    v = (await saveDraft(db, owner, { settings: custom, expectedVersion: v })).version;
    v = (await appearanceAction(db, owner, { action: "publish", expectedVersion: v })).version;
    expect((await publishedAppearance(db)).theme).toMatchObject({ font: "Georgia", fontSize: 16, button: "Outline", buttonRadius: 20, cards: "Solid", radius: 4 });
    v = (await applyThemeToDraft(db, owner, "builtin-dark", { expectedVersion: v })).version;
    await appearanceAction(db, owner, { action: "publish", expectedVersion: v });
    expect((await publishedAppearance(db)).theme).toEqual(defaultAppearance);
  });
  it("restores a previous version as a new published version and resets drafts", async () => {
    const { db } = fixture();
    let v = (await saveDraft(db, owner, { settings: { ...defaultAppearance, primary: "#111111" }, expectedVersion: 0 })).version;
    v = (await appearanceAction(db, owner, { action: "publish", expectedVersion: v })).version;
    v = (await saveDraft(db, owner, { settings: { ...defaultAppearance, primary: "#222222" }, expectedVersion: v })).version;
    v = (await appearanceAction(db, owner, { action: "publish", expectedVersion: v })).version;
    const r = await appearanceAction(db, owner, { action: "restore", version: 1, expectedVersion: v });
    expect(r.publishedVersion).toBe(3); expect(r.published?.primary).toBe("#111111");
    const reset = await appearanceAction(db, owner, { action: "reset", expectedVersion: r.version });
    expect(reset.draft).toEqual(defaultAppearance); expect(reset.published?.primary).toBe("#111111");
    expect((await getAdminAppearance(db, owner)).versions.map(x => x.action)).toEqual(["published", "published", "restored v1"]);
  });
  it("creates, edits, duplicates and deletes custom themes; built-ins are protected", async () => {
    const { db } = fixture();
    const t = await createTheme(db, owner, { name: "Ocean", settings: { ...defaultAppearance, primary: "#0055ff" } });
    await expect(createTheme(db, owner, { name: "ocean", settings: defaultAppearance })).rejects.toMatchObject({ status: 409 });
    await expect(createTheme(db, owner, { name: "Light", settings: defaultAppearance })).rejects.toMatchObject({ status: 409 });
    const u = await updateTheme(db, owner, t.id, { name: "Ocean Blue", settings: { ...defaultAppearance, primary: "#0044ee" }, expectedVersion: 1 });
    expect(u).toMatchObject({ name: "Ocean Blue", version: 2 });
    await expect(updateTheme(db, owner, t.id, { name: "Ocean Blue", settings: defaultAppearance, expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
    expect((await duplicateTheme(db, owner, t.id)).name).toBe("Ocean Blue Copy");
    expect((await duplicateTheme(db, owner, "builtin-dark")).name).toBe("Dark Copy");
    await expect(deleteTheme(db, owner, "builtin-dark")).rejects.toMatchObject({ status: 400 });
    await deleteTheme(db, owner, t.id);
    expect((await getAdminAppearance(db, owner)).themes.map(x => x.name)).toEqual(["Dark", "Light", "Ocean Blue Copy", "Dark Copy"]);
  });
  it("serves branding images publicly only when the published theme uses them", async () => {
    const { db, rows } = fixture(); const id = "b".repeat(24);
    rows["branding_assets"] = [{ _id: id, kind: "logo", mime: "image/png" }];
    await expect(brandingAsset(db, id, false)).rejects.toMatchObject({ status: 404 });
    const v = (await saveDraft(db, owner, { settings: { ...defaultAppearance, logo: id }, expectedVersion: 0 })).version;
    await expect(brandingAsset(db, id, false)).rejects.toMatchObject({ status: 404 });
    await appearanceAction(db, owner, { action: "publish", expectedVersion: v });
    expect((await publishedAppearance(db)).theme?.logo).toBe(id);
  });
  it("declares indexed, generic-CRUD-protected collections", () => {
    for (const c of ["appearance_settings", "themes", "theme_versions", "branding_assets"]) { expect(readOnlyCollections).toContain(c); expect(indexSpecs[c]?.length).toBeGreaterThan(0); }
  });
});
