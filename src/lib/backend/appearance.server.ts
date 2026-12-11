// MongoDB operations for Appearance & Themes. Owner edits a draft; the Mini App only ever receives the published snapshot.
import { GridFSBucket, ObjectId, type ClientSession, type Db } from "mongodb";
import { HttpError } from "./http.server";
import { isOwnerId } from "./telegram-auth";
import { actionBodySchema, appearanceSchema, assetIdsOf, assetKinds, builtInThemes, checkAsset, defaultAppearance, draftBodySchema, themeBodySchema, themeNameSchema, type AdminAppearance, type Appearance, type AppearanceState, type AssetKind, type ThemeRecord, type ThemeVersion } from "./appearance";

const SETTINGS = "appearance_settings", THEMES = "themes", VERSIONS = "theme_versions", ASSETS = "branding_assets", BUCKET = "branding_files";
type SettingsDoc = { _id: string; draft: Appearance; published: Appearance | null; version: number; published_version: number; updated_at: Date; published_at: Date | null };
type ThemeDoc = { _id: string; key: string; name: string; settings: Appearance; version: number; owner_id: number; created_at: Date; updated_at: Date };
const so = (s?: ClientSession) => (s ? { session: s } : {});
function ownerCheck(actor: number) { if (!isOwnerId(actor, process.env["OWNER_TELEGRAM_ID"])) throw new HttpError(403, "Owner only"); }
async function tx<R>(db: Db, fn: (s: ClientSession) => Promise<R>): Promise<R> {
  const session = db.client.startSession();
  try { let out!: R; await session.withTransaction(async () => { out = await fn(session); }); return out; } finally { await session.endSession(); }
}
const audit = (db: Db, actor: number, action: string, meta: Record<string, unknown>, s?: ClientSession) => db.collection("activity_logs").insertOne({ telegramId: actor, action: `appearance_${action}`, meta, createdAt: new Date() }, so(s));

/** Parses settings and confirms every referenced image exists in branding_assets. */
async function validSettings(db: Db, input: unknown, s?: ClientSession): Promise<Appearance> {
  const parsed = appearanceSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, `${parsed.error.issues[0]?.path.join(".") ?? ""}: ${parsed.error.issues[0]?.message ?? "Invalid theme"}`, parsed.error.issues);
  for (const id of assetIdsOf(parsed.data)) if (!(await db.collection(ASSETS).findOne({ _id: id as unknown as ObjectId }, so(s)))) throw new HttpError(400, "A branding image was not found; upload it again");
  return parsed.data;
}
// Older stored snapshots gain new fields with "unchanged" defaults.
const upgrade = (a: unknown): Appearance => { const r = appearanceSchema.safeParse(a); return r.success ? r.data : defaultAppearance; };
const toState = (d: SettingsDoc | null): AppearanceState => d
  ? { draft: upgrade(d.draft), published: d.published ? upgrade(d.published) : null, version: d.version, publishedVersion: d.published_version, updatedAt: d.updated_at.toISOString(), publishedAt: d.published_at?.toISOString() ?? null }
  : { draft: defaultAppearance, published: null, version: 0, publishedVersion: 0, updatedAt: null, publishedAt: null };
const themeDto = (t: ThemeDoc): ThemeRecord => ({ id: t._id, name: t.name, builtIn: false, settings: upgrade(t.settings), version: t.version, updatedAt: t.updated_at.toISOString() });

async function writeDraft(db: Db, expected: number, draft: Appearance, s: ClientSession, extra: Partial<SettingsDoc> = {}) {
  const now = new Date();
  if (expected === 0) {
    if (await db.collection<SettingsDoc>(SETTINGS).findOne({ _id: "current" }, so(s))) throw new HttpError(409, "Appearance changed elsewhere; reload before saving");
    await db.collection<SettingsDoc>(SETTINGS).insertOne({ _id: "current", draft, published: null, version: 1, published_version: 0, updated_at: now, published_at: null, ...extra }, so(s));
  } else {
    const r = await db.collection<SettingsDoc>(SETTINGS).updateOne({ _id: "current", version: expected }, { $set: { draft, version: expected + 1, updated_at: now, ...extra } }, so(s));
    if (!r.matchedCount) throw new HttpError(409, "Appearance changed elsewhere; reload before saving");
  }
  return toState(await db.collection<SettingsDoc>(SETTINGS).findOne({ _id: "current" }, so(s)));
}

/** Public: only the published theme, so unfinished drafts never reach users. */
export async function publishedAppearance(db: Db) {
  const d = await db.collection<SettingsDoc>(SETTINGS).findOne({ _id: "current" }, { projection: { published: 1, published_version: 1, published_at: 1 } });
  return { theme: d?.published ? upgrade(d.published) : null, version: d?.published_version ?? 0, publishedAt: d?.published_at?.toISOString() ?? null };
}

export async function getAdminAppearance(db: Db, actor: number): Promise<AdminAppearance> {
  ownerCheck(actor);
  const [doc, themes, versions] = await Promise.all([
    db.collection<SettingsDoc>(SETTINGS).findOne({ _id: "current" }),
    db.collection<ThemeDoc>(THEMES).find({ owner_id: { $exists: true } }).sort({ updated_at: -1 }).limit(200).toArray(),
    db.collection(VERSIONS).find({}).sort({ version: -1 }).limit(30).toArray(),
  ]);
  return { ...toState(doc), themes: [...builtInThemes.map(t => ({ id: t.id, name: t.name, builtIn: true, settings: t.settings, version: 0, updatedAt: null })), ...themes.map(themeDto)],
    versions: versions.map(v => ({ version: Number(v["version"]), action: String(v["action"]), publishedAt: (v["created_at"] as Date).toISOString(), snapshot: upgrade(v["snapshot"]) } satisfies ThemeVersion)) };
}

export async function saveDraft(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const { settings, expectedVersion } = draftBodySchema.parse(body);
  return tx(db, async s => { const draft = await validSettings(db, settings, s); const out = await writeDraft(db, expectedVersion, draft, s); await audit(db, actor, "draft_saved", { version: out.version }, s); return out; });
}

export async function appearanceAction(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const a = actionBodySchema.parse(body);
  return tx(db, async s => {
    if (a.action === "reset") { const out = await writeDraft(db, a.expectedVersion, defaultAppearance, s); await audit(db, actor, "draft_reset", {}, s); return out; }
    const doc = await db.collection<SettingsDoc>(SETTINGS).findOne({ _id: "current" }, so(s));
    let snapshot: Appearance;
    if (a.action === "publish") { if (!doc || doc.version !== a.expectedVersion) throw new HttpError(409, "Appearance changed elsewhere; reload before publishing"); snapshot = await validSettings(db, doc.draft, s); }
    else { const v = await db.collection(VERSIONS).findOne({ version: a.version }, so(s)); if (!v) throw new HttpError(404, "Theme version not found"); snapshot = await validSettings(db, upgrade(v["snapshot"]), s); }
    const next = (doc?.published_version ?? 0) + 1; const now = new Date();
    await db.collection(VERSIONS).insertOne({ version: next, action: a.action === "publish" ? "published" : `restored v${a.version}`, snapshot, owner_id: actor, created_at: now }, so(s));
    const out = await writeDraft(db, a.expectedVersion, snapshot, s, { published: snapshot, published_version: next, published_at: now });
    await audit(db, actor, a.action === "publish" ? "published" : "restored", { version: next, ...(a.action === "restore" ? { from: a.version } : {}) }, s);
    return out;
  });
}

export async function previewAppearance(db: Db, actor: number, body: unknown) { ownerCheck(actor); return { settings: await validSettings(db, (body as { settings?: unknown } | null)?.settings) }; }

export async function createTheme(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const b = themeBodySchema.parse(body);
  return tx(db, async s => {
    const settings = await validSettings(db, b.settings, s); const key = `theme:${b.name.toLowerCase()}`;
    if (builtInThemes.some(t => t.name.toLowerCase() === b.name.toLowerCase()) || await db.collection(THEMES).findOne({ key }, so(s))) throw new HttpError(409, "A theme with this name already exists");
    const now = new Date(); const doc: ThemeDoc = { _id: crypto.randomUUID(), key, name: b.name, settings, version: 1, owner_id: actor, created_at: now, updated_at: now };
    await db.collection<ThemeDoc>(THEMES).insertOne(doc, so(s)); await audit(db, actor, "theme_created", { theme_id: doc._id, name: b.name }, s);
    return themeDto(doc);
  });
}

export async function updateTheme(db: Db, actor: number, id: string, body: unknown) {
  ownerCheck(actor);
  const b = themeBodySchema.parse(body);
  const ev = b.expectedVersion; if (!ev) throw new HttpError(400, "expectedVersion is required");
  return tx(db, async s => {
    const settings = await validSettings(db, b.settings, s); const key = `theme:${b.name.toLowerCase()}`;
    if (builtInThemes.some(t => t.name.toLowerCase() === b.name.toLowerCase()) || await db.collection(THEMES).findOne({ key, _id: { $ne: id } as never }, so(s))) throw new HttpError(409, "A theme with this name already exists");
    const r = await db.collection<ThemeDoc>(THEMES).updateOne({ _id: id, version: ev }, { $set: { key, name: b.name, settings, version: ev + 1, updated_at: new Date() } }, so(s));
    if (!r.matchedCount) throw new HttpError(id.startsWith("builtin-") ? 400 : 409, id.startsWith("builtin-") ? "Built-in themes cannot be edited; duplicate it first" : "Theme changed elsewhere or was deleted; reload");
    await audit(db, actor, "theme_updated", { theme_id: id }, s);
    return themeDto((await db.collection<ThemeDoc>(THEMES).findOne({ _id: id }, so(s)))!);
  });
}

export async function deleteTheme(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  if (id.startsWith("builtin-")) throw new HttpError(400, "Built-in themes cannot be deleted");
  const r = await db.collection<ThemeDoc>(THEMES).deleteOne({ _id: id, owner_id: { $exists: true } });
  if (!r.deletedCount) throw new HttpError(404, "Theme not found");
  await audit(db, actor, "theme_deleted", { theme_id: id });
  return { deleted: id };
}

async function findTheme(db: Db, id: string, s?: ClientSession) {
  const b = builtInThemes.find(t => t.id === id); if (b) return { name: b.name, settings: b.settings as Appearance };
  const t = await db.collection<ThemeDoc>(THEMES).findOne({ _id: id, owner_id: { $exists: true } }, so(s)); if (!t) throw new HttpError(404, "Theme not found");
  return { name: t.name, settings: upgrade(t.settings) };
}

export async function duplicateTheme(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  const t = await findTheme(db, id);
  for (let n = 1; n < 100; n++) {
    const name = `${t.name} Copy${n > 1 ? ` ${n}` : ""}`.slice(0, 60);
    if (!(await db.collection(THEMES).findOne({ key: `theme:${name.toLowerCase()}` }))) return createTheme(db, actor, { name, settings: t.settings });
  }
  throw new HttpError(409, "Too many copies of this theme");
}

/** Loads a saved theme into the draft. Users see it only after Publish. */
export async function applyThemeToDraft(db: Db, actor: number, id: string, body: unknown) {
  ownerCheck(actor);
  const { expectedVersion } = draftBodySchema.pick({ expectedVersion: true }).parse(body);
  return tx(db, async s => { const t = await findTheme(db, id, s); const settings = await validSettings(db, t.settings, s); const out = await writeDraft(db, expectedVersion, settings, s); await audit(db, actor, "theme_applied_to_draft", { theme_id: id }, s); return out; });
}

export async function uploadBrandingAsset(db: Db, actor: number, request: Request) {
  ownerCheck(actor);
  if (Number(request.headers.get("content-length") ?? 0) > 3 * 1024 * 1024) throw new HttpError(413, "Image must be 2 MB or smaller");
  const form = await request.formData(); const file = form.get("file"); const kind = String(form.get("kind") ?? "") as AssetKind;
  if (!(assetKinds as readonly string[]).includes(kind)) throw new HttpError(400, "Choose logo, icon, header logo or favicon");
  if (!(file instanceof File)) throw new HttpError(400, "Choose an image file");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = checkAsset(kind, file.type, bytes);
  if ("error" in info) throw new HttpError(400, info.error);
  const name = file.name.replace(/[\x00-\x1f/\\"]/g, "_").slice(0, 120) || "image";
  const stream = new GridFSBucket(db, { bucketName: BUCKET }).openUploadStream(name, { metadata: { owner_id: actor, mime: info.mime, kind } });
  try { await new Promise<void>((res, rej) => { stream.on("finish", () => res()); stream.on("error", rej); stream.end(bytes); }); }
  catch { await stream.abort().catch(() => {}); throw new HttpError(503, "Image upload failed"); }
  const id = String(stream.id);
  await db.collection(ASSETS).insertOne({ _id: id as unknown as ObjectId, kind, name, mime: info.mime, size: bytes.length, width: info.width, height: info.height, owner_id: actor, created_at: new Date() });
  await audit(db, actor, "asset_uploaded", { asset_id: id, kind });
  return { id, kind, name, mime: info.mime, size: bytes.length, width: info.width, height: info.height };
}

/** Public images only while the published theme uses them; the Owner may also view draft images. */
export async function brandingAsset(db: Db, id: string, isOwner: boolean) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, "Image not found");
  if (!isOwner) { const p = await publishedAppearance(db); if (!p.theme || !assetIdsOf(p.theme).includes(id)) throw new HttpError(404, "Image not found"); }
  const meta = await db.collection(ASSETS).findOne({ _id: id as unknown as ObjectId });
  if (!meta) throw new HttpError(404, "Image not found");
  const parts: Uint8Array[] = [];
  for await (const p of new GridFSBucket(db, { bucketName: BUCKET }).openDownloadStream(new ObjectId(id))) parts.push(new Uint8Array(p));
  const mime = String(meta["mime"]);
  return new Response(new Blob(parts as BlobPart[], { type: mime }), { headers: { "content-type": mime, "cache-control": isOwner ? "private, max-age=60" : "public, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
}
export { themeNameSchema };
