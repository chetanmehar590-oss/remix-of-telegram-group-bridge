// MongoDB operations for Content & Templates. Owner-only writes; the Mini App reads only live published snapshots in app_content.
import { loadSettings } from "./app-config.server";
import { GridFSBucket, ObjectId, type Db, type ClientSession } from "mongodb";
import { HttpError } from "./http.server";
import { isOwnerId } from "./telegram-auth";
import { actionSchema, builtInCategories, contentCategorySchema, contentSchema, isLive, mediaRules, MAX_MEDIA_BYTES, placementKey, renderVariables, saveSchema, type ContentItem, type ContentRecord, type ContentVersion, type MediaType } from "./content";

type Doc = { _id: string; owner_id: number; draft: ContentItem; published: ContentItem | null; version: number; published_version: number | null; name_key: string; created_at: Date; updated_at: Date; published_at: Date | null };
const T = "content_templates", APP = "app_content", CAT = "content_categories", VER = "content_versions", BUCKET = "content_media";

const so = (s?: ClientSession) => (s ? { session: s } : {});
function ownerCheck(actor: number) { if (!isOwnerId(actor, process.env["OWNER_TELEGRAM_ID"])) throw new HttpError(403, "Owner only"); }
async function tx<R>(db: Db, fn: (session: ClientSession) => Promise<R>): Promise<R> {
  const session = db.client.startSession();
  try { let out!: R; await session.withTransaction(async () => { out = await fn(session); }); return out; } finally { await session.endSession(); }
}
const dto = (d: Doc): ContentRecord => ({ id: d._id, draft: { ...d.draft, id: d._id }, published: d.published ? { ...d.published, id: d._id } : null, version: d.version, publishedVersion: d.published_version, updatedAt: d.updated_at.toISOString(), publishedAt: d.published_at?.toISOString() ?? null });
const audit = (db: Db, actor: number, action: string, meta: Record<string, unknown>, session?: ClientSession) => db.collection("activity_logs").insertOne({ telegramId: actor, action: `content_${action}`, meta, createdAt: new Date() }, so(session));
const logVersion = (db: Db, actor: number, id: string, version: number, action: string, snapshot: ContentItem, session?: ClientSession) => db.collection(VER).insertOne({ content_id: id, version, action, snapshot, owner_id: actor, created_at: new Date() }, so(session));

async function validate(db: Db, input: unknown, selfId: string | null, session?: ClientSession): Promise<ContentItem> {
  const parsed = contentSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid content", parsed.error.issues);
  const item = { ...parsed.data, id: "" };
  if (!(builtInCategories as readonly string[]).includes(item.category) && !(await db.collection(CAT).findOne({ name_key: item.category.toLowerCase() }, so(session)))) throw new HttpError(400, "Unknown category");
  const dupe = await db.collection<Doc>(T).findOne({ name_key: item.name.toLowerCase(), ...(selfId ? { _id: { $ne: selfId } } : {}) }, so(session));
  if (dupe) throw new HttpError(409, "A template with this name already exists");
  if (placementKey(item)) {
    const taken = await db.collection<Doc>(T).findOne({ "draft.slot": item.slot, "draft.language": item.language, ...(selfId ? { _id: { $ne: selfId } } : {}) }, so(session));
    if (taken) throw new HttpError(409, "This placement already has a template for this language; edit that template instead");
  }
  if (item.media?.source === "upload" && !(await db.collection(`${BUCKET}.files`).findOne({ _id: new ObjectId(item.media.ref) }, so(session)))) throw new HttpError(400, "Uploaded media not found");
  return item;
}

export async function listContent(db: Db, actor: number, query: Record<string, string>) {
  ownerCheck(actor);
  const filter: Record<string, unknown> = {};
  const q = (query["q"] ?? "").trim().slice(0, 100);
  if (q) filter["name_key"] = { $regex: q.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") };
  if (query["kind"]) filter["draft.kind"] = query["kind"];
  if (query["category"] && query["category"] !== "All") filter["draft.category"] = query["category"];
  if (query["status"] === "Active") filter["draft.active"] = true;
  if (query["status"] === "Disabled") filter["draft.active"] = false;
  const [docs, all, categories] = await Promise.all([
    db.collection<Doc>(T).find(filter).sort({ "draft.order": 1, updated_at: -1 }).limit(500).toArray(),
    db.collection<Doc>(T).find({}, { projection: { draft: 1, published: 1 } }).limit(5000).toArray(),
    listCategories(db, actor),
  ]);
  const byKind: Record<string, number> = {};
  for (const d of all) byKind[d.draft.kind] = (byKind[d.draft.kind] ?? 0) + 1;
  return { records: docs.map(dto), categories, stats: { total: all.length, byKind, published: all.filter(d => d.published?.active).length, unpublished: all.filter(d => !d.published || JSON.stringify({ ...d.draft, id: "" }) !== JSON.stringify({ ...d.published, id: "" })).length } };
}

export async function getContentRecord(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  const d = await db.collection<Doc>(T).findOne({ _id: id });
  if (!d) throw new HttpError(404, "Content not found");
  return dto(d);
}

export async function createContent(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const { item: raw } = saveSchema.parse(body);
  const id = crypto.randomUUID();
  return tx(db, async session => {
    const item = await validate(db, raw, null, session);
    const now = new Date();
    const doc: Doc = { _id: id, owner_id: actor, draft: item, published: null, version: 1, published_version: null, name_key: item.name.toLowerCase(), created_at: now, updated_at: now, published_at: null };
    await db.collection<Doc>(T).insertOne(doc, so(session));
    await logVersion(db, actor, id, 1, "created", item, session);
    await audit(db, actor, "create", { content_id: id, name: item.name }, session);
    return dto(doc);
  });
}

async function guarded(db: Db, id: string, expected: number, session?: ClientSession) {
  const d = await db.collection<Doc>(T).findOne({ _id: id }, so(session));
  if (!d) throw new HttpError(404, "Content not found");
  if (d.version !== expected) throw new HttpError(409, "This content changed elsewhere; reload before saving");
  return d;
}

export async function updateContent(db: Db, actor: number, id: string, body: unknown) {
  ownerCheck(actor);
  const { item: raw, expectedVersion } = saveSchema.parse(body);
  if (!expectedVersion) throw new HttpError(400, "expectedVersion is required");
  return tx(db, async session => {
    await guarded(db, id, expectedVersion, session);
    const item = await validate(db, raw, id, session);
    const version = expectedVersion + 1, now = new Date();
    const r = await db.collection<Doc>(T).updateOne({ _id: id, version: expectedVersion }, { $set: { draft: item, name_key: item.name.toLowerCase(), version, updated_at: now } }, so(session));
    if (!r.matchedCount) throw new HttpError(409, "This content changed elsewhere; reload before saving");
    await logVersion(db, actor, id, version, "saved", item, session);
    await audit(db, actor, "update", { content_id: id, version }, session);
    return dto((await db.collection<Doc>(T).findOne({ _id: id }, so(session)))!);
  });
}

async function writeApp(db: Db, id: string, item: ContentItem | null, version: number, session?: ClientSession) {
  if (!item || !item.active) { await db.collection(APP).deleteOne({ content_id: id }, so(session)); return; }
  const pk = placementKey(item);
  if (pk) { const other = await db.collection(APP).findOne({ placement_key: pk, content_id: { $ne: id } }, so(session)); if (other) throw new HttpError(409, "Another published template already uses this placement and language"); }
  await db.collection(APP).updateOne({ content_id: id }, { $set: { content_id: id, item: { ...item, id }, slot: item.slot, language: item.language, order: item.order, start_at: item.startAt ? new Date(item.startAt) : null, expires_at: item.expiresAt ? new Date(item.expiresAt) : null, media_ref: item.media?.source === "upload" ? item.media.ref : null, version, ...(pk ? { placement_key: pk } : {}), updated_at: new Date() }, ...(pk ? {} : { $unset: { placement_key: "" } }) }, { upsert: true, ...so(session) });
}

export async function contentAction(db: Db, actor: number, id: string, body: unknown) {
  ownerCheck(actor);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Invalid action");
  const { action, expectedVersion, version: target } = parsed.data;
  if (action === "duplicate") {
    const src = await getContentRecord(db, actor, id);
    let name = `${src.draft.name.slice(0, 90)} Copy`;
    for (let n = 2; await db.collection<Doc>(T).findOne({ name_key: name.toLowerCase() }); n++) name = `${src.draft.name.slice(0, 86)} Copy ${n}`;
    return createContent(db, actor, { item: { ...src.draft, name, slot: placementKey(src.draft) ? "Library" : src.draft.slot } });
  }
  return tx(db, async session => {
    const d = await guarded(db, id, expectedVersion, session);
    const now = new Date(), version = expectedVersion + 1;
    let set: Partial<Doc> = { version, updated_at: now }, logged: ContentItem = d.draft;
    if (action === "publish") {
      const item = await validate(db, d.draft, id, session);
      await writeApp(db, id, item, version, session);
      set = { ...set, published: item, published_version: version, published_at: now };
    } else if (action === "unpublish") {
      if (!d.published) throw new HttpError(400, "Content is not published");
      await writeApp(db, id, null, version, session);
      set = { ...set, published: null, published_version: null };
    } else if (action === "enable" || action === "disable") {
      logged = { ...d.draft, active: action === "enable" }; set = { ...set, draft: logged };
    } else {
      const snap = await db.collection(VER).findOne({ content_id: id, version: target ?? 0 }, so(session));
      if (!snap) throw new HttpError(404, "Version not found");
      logged = await validate(db, snap["snapshot"], id, session); set = { ...set, draft: logged, name_key: logged.name.toLowerCase() };
    }
    await db.collection<Doc>(T).updateOne({ _id: id, version: expectedVersion }, { $set: set }, so(session));
    await logVersion(db, actor, id, version, action === "restore" ? `restored v${target}` : `${action}ed`.replace("eed", "ed"), logged, session);
    await audit(db, actor, action, { content_id: id, version }, session);
    return dto((await db.collection<Doc>(T).findOne({ _id: id }, so(session)))!);
  });
}

export async function deleteContent(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  return tx(db, async session => {
    const d = await db.collection<Doc>(T).findOne({ _id: id }, so(session));
    if (!d) throw new HttpError(404, "Content not found");
    await db.collection(APP).deleteOne({ content_id: id }, so(session));
    await db.collection<Doc>(T).deleteOne({ _id: id }, so(session));
    await logVersion(db, actor, id, d.version + 1, "deleted", d.draft, session);
    await audit(db, actor, "delete", { content_id: id, name: d.draft.name }, session);
    return { deleted: id };
  });
}

export async function contentVersions(db: Db, actor: number, id: string): Promise<ContentVersion[]> {
  ownerCheck(actor);
  const rows = await db.collection(VER).find({ content_id: id }).sort({ version: -1 }).limit(50).toArray();
  return rows.map(r => ({ version: r["version"], action: r["action"], snapshot: r["snapshot"], createdAt: (r["created_at"] as Date).toISOString() }));
}

export function previewContent(actor: number, body: unknown) {
  ownerCheck(actor);
  const parsed = contentSchema.safeParse((body as { item?: unknown })?.item);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid content", parsed.error.issues);
  return { item: parsed.data, rendered: { title: renderVariables(parsed.data.title, {}, true), text: renderVariables(parsed.data.text, {}, true) } };
}

export async function listCategories(db: Db, actor: number) {
  ownerCheck(actor);
  const custom = await db.collection(CAT).find({}).sort({ name_key: 1 }).toArray();
  return [...builtInCategories.map(name => ({ name, builtIn: true })), ...custom.map(c => ({ name: String(c["name"]), builtIn: false }))];
}
export async function createCategory(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const parsed = contentCategorySchema.safeParse((body as { name?: unknown })?.name);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid category");
  const key = parsed.data.toLowerCase();
  if ((builtInCategories as readonly string[]).some(c => c.toLowerCase() === key) || await db.collection(CAT).findOne({ name_key: key })) throw new HttpError(409, "Category already exists");
  await db.collection(CAT).insertOne({ name: parsed.data, name_key: key, owner_id: actor, created_at: new Date() });
  await audit(db, actor, "category_create", { name: parsed.data });
  return listCategories(db, actor);
}
export async function deleteCategory(db: Db, actor: number, name: string) {
  ownerCheck(actor);
  const key = name.toLowerCase();
  if (await db.collection<Doc>(T).findOne({ "draft.category": { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } })) throw new HttpError(409, "Category is used by templates; move them first");
  const r = await db.collection(CAT).deleteOne({ name_key: key });
  if (!r.deletedCount) throw new HttpError(404, "Category not found");
  await audit(db, actor, "category_delete", { name });
  return listCategories(db, actor);
}

/** Public read: only live published snapshots. Contains no user data. */
export async function publishedContent(db: Db, language: string) {
  const lang = /^[a-z]{2}(-[A-Z]{2})?$/.test(language) ? language : "en";
  const now = new Date();
  const rows = await db.collection(APP).find({ language: { $in: [...new Set([lang, "en"])] }, $and: [{ $or: [{ start_at: null }, { start_at: { $lte: now } }] }, { $or: [{ expires_at: null }, { expires_at: { $gt: now } }] }] }).sort({ order: 1 }).limit(500).toArray();
  const items = rows.map(r => r["item"] as ContentItem).filter(i => isLive(i, now.getTime()));
  // Prefer the requested language for single placements; fall back to English.
  return items.filter(i => i.language === lang || !items.some(o => o.language === lang && o.slot === i.slot && placementKey(o)));
}

export async function uploadContentMedia(db: Db, actor: number, request: Request) {
  ownerCheck(actor);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES + 1024 * 1024) throw new HttpError(413, "Maximum media size is 20 MB");
  const form = await request.formData(); const file = form.get("file"); const type = String(form.get("type") ?? "") as MediaType;
  if (!(type in mediaRules)) throw new HttpError(400, "Choose photo, video or document");
  if (!(file instanceof File) || !file.size || file.size > MAX_MEDIA_BYTES) throw new HttpError(400, "Choose a non-empty file no larger than 20 MB");
  { const app = await loadSettings(db); const maxMb = app.maxUploadMb; if (!(app.allowedMedia as readonly string[]).includes(type)) throw new HttpError(400, `${type} uploads are disabled in App Settings`); if (file.size > maxMb * 1024 * 1024) throw new HttpError(400, `Maximum upload size is ${maxMb} MB`); }
  const mime = file.type;
  if (!(mediaRules[type] as readonly string[]).includes(mime)) throw new HttpError(400, `Unsupported ${type} format`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sig = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  const ok = mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 : mime === "image/png" ? sig(1, 4) === "PNG" : mime === "image/webp" ? sig(0, 4) === "RIFF" && sig(8, 12) === "WEBP" : mime === "video/mp4" ? sig(4, 8) === "ftyp" : mime === "application/pdf" ? sig(0, 5) === "%PDF-" : mime === "application/zip" ? sig(0, 2) === "PK" : true;
  if (!ok) throw new HttpError(400, "File contents do not match its type");
  const name = file.name.replace(/[\x00-\x1f/\\]/g, "_").slice(0, 255) || "media";
  const stream = new GridFSBucket(db, { bucketName: BUCKET }).openUploadStream(name, { metadata: { owner_id: actor, mime, type } });
  try { await new Promise<void>((res, rej) => { stream.on("finish", res); stream.on("error", rej); stream.end(bytes); }); }
  catch { await stream.abort().catch(() => {}); throw new HttpError(503, "Media upload failed"); }
  await audit(db, actor, "media_upload", { media_id: String(stream.id), name });
  return { type, source: "upload" as const, ref: String(stream.id), name, mime, size: file.size, alt: name };
}

async function streamMedia(db: Db, id: string, filter: Record<string, unknown> = {}) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, "Media not found");
  const f = await db.collection(`${BUCKET}.files`).findOne({ _id: new ObjectId(id), ...filter });
  if (!f) throw new HttpError(404, "Media not found");
  const parts: Uint8Array[] = [];
  for await (const p of new GridFSBucket(db, { bucketName: BUCKET }).openDownloadStream(new ObjectId(id))) parts.push(new Uint8Array(p));
  const mime = String(f["metadata"]?.mime ?? "application/octet-stream");
  const inline = mime.startsWith("image/") || mime === "video/mp4";
  return new Response(new Blob(parts as BlobPart[], { type: mime }), { headers: { "content-type": mime, "cache-control": "private, max-age=60", "x-content-type-options": "nosniff", "content-disposition": `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(String(f["filename"]))}"`, "content-security-policy": "default-src 'none'; sandbox" } });
}
export async function ownerMedia(db: Db, actor: number, id: string) { ownerCheck(actor); return streamMedia(db, id); }
/** Public media only while a live published item references it. */
export async function publicMedia(db: Db, id: string) {
  const now = new Date();
  const ref = await db.collection(APP).findOne({ media_ref: id, $and: [{ $or: [{ start_at: null }, { start_at: { $lte: now } }] }, { $or: [{ expires_at: null }, { expires_at: { $gt: now } }] }] });
  if (!ref) throw new HttpError(404, "Media not found");
  return streamMedia(db, id);
}
