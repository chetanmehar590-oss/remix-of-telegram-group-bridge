// MongoDB operations for Support & Help Desk. User identity always comes from the verified session, never the request body.
import { randomUUID } from "node:crypto";
import { GridFSBucket, ObjectId, type Db, type Document } from "mongodb";
import { HttpError } from "./http.server";
import { isOwnerId } from "./telegram-auth";
import { autoNotify } from "../../../worker/notification-core.mjs";
import {
  ACTIVE_STATUSES, DEFAULT_CATEGORIES, MAX_FILES_PER_MESSAGE, STATUS_LABEL, TICKET_PRIORITIES, TICKET_STATUSES, avgResponseMinutes, categoryKey, categorySchema, createTicketSchema, faqSchema,
  formatTicketId, mergeSupportSettings, messageSchema, noteSchema, ownerUpdateSchema, sniffFile, supportSettingsSchema, ticketIdPattern, type SupportSettings, type TicketStatus,
} from "./support";

const T = "support_tickets", M = "support_messages", C = "support_categories", F = "support_faqs", S = "support_settings", A = "support_activity_logs", BUCKET = "support_files";
type Row = Document;
type Actor = { tgId: number; username?: string | null };
type Upload = { name: string; type: string; bytes: Uint8Array };

function ownerCheck(actor: number) { if (!isOwnerId(actor, process.env["OWNER_TELEGRAM_ID"])) throw new HttpError(403, "Owner only"); }
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const checkTicketId = (id: string) => { if (!ticketIdPattern.test(id)) throw new HttpError(404, "Ticket not found"); return id; };
async function log(db: Db, ticket_id: string | null, actor: number, actor_type: "user" | "owner" | "system", action: string, meta: Record<string, unknown> = {}) {
  const now = new Date();
  await db.collection(A).insertOne({ ticket_id, actor_id: actor, actor_type, action, meta, created_at: now });
  if (actor_type === "owner") await db.collection("activity_logs").insertOne({ telegramId: actor, action: `support_${action}`, meta: { ticket_id, ...meta }, createdAt: now });
}
/** Notifications only after the event is stored; the key makes repeats no-ops. Failures never undo the support action. */
async function notify(db: Db, event: string, userId: number, key: string, vars: Record<string, string>) {
  try { await autoNotify(db, { event, userId, key, vars }); } catch (e) { console.error("support notify failed", event, e); }
}

// ---------- settings & categories ----------
export async function loadSupportSettings(db: Db): Promise<SupportSettings> {
  const d = await db.collection(S).findOne({ key: "global" });
  return mergeSupportSettings(d?.["values"]);
}
export async function saveSupportSettings(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const v = supportSettingsSchema.parse(body);
  const now = new Date();
  await db.collection(S).updateOne({ key: "global" }, { $set: { values: v, updated_by: actor, updated_at: now }, $setOnInsert: { key: "global", created_at: now } }, { upsert: true });
  await log(db, null, actor, "owner", "settings_updated");
  return v;
}
export async function ensureDefaultCategories(db: Db) {
  if (await db.collection(S).findOne({ key: "categories_seeded" })) return;
  const now = new Date();
  for (const [i, name] of DEFAULT_CATEGORIES.entries()) {
    await db.collection(C).updateOne({ key: categoryKey(name) }, { $setOnInsert: { key: categoryKey(name), kind: "ticket", name, enabled: true, order: i, created_at: now, updated_at: now } }, { upsert: true });
  }
  await db.collection(S).updateOne({ key: "categories_seeded" }, { $setOnInsert: { key: "categories_seeded", created_at: now } }, { upsert: true });
}
export async function enabledCategories(db: Db) {
  await ensureDefaultCategories(db);
  const rows = await db.collection(C).find({ enabled: true, kind: { $ne: "faq" } }).sort({ order: 1 }).toArray();
  return rows.map(r => ({ key: String(r["key"]), name: String(r["name"]) }));
}
const catOut = (r: Row) => ({ key: String(r["key"]), kind: (r["kind"] ?? "ticket") as string, name: String(r["name"]), enabled: !!r["enabled"], order: Number(r["order"] ?? 0) });
export async function ownerCategories(db: Db, actor: number) {
  ownerCheck(actor); await ensureDefaultCategories(db);
  return (await db.collection(C).find({}).sort({ order: 1 }).toArray()).map(catOut);
}
export async function saveCategory(db: Db, actor: number, body: unknown, key?: string) {
  ownerCheck(actor);
  const kind = (body as { kind?: string } | null)?.kind === "faq" ? "faq" : "ticket";
  const d = categorySchema.parse(body); const now = new Date();
  if (key) {
    const r = await db.collection(C).findOneAndUpdate({ key }, { $set: { name: d.name, enabled: d.enabled, order: d.order, updated_at: now } }, { returnDocument: "after" });
    if (!r) throw new HttpError(404, "Category not found");
    if (r["kind"] !== "faq") await db.collection(T).updateMany({ category: key }, { $set: { category_name: d.name } });
    await log(db, null, actor, "owner", "category_updated", { key, ...d });
    return catOut(r);
  }
  const k = (kind === "faq" ? "faq-" : "") + categoryKey(d.name);
  if (!k || k === "faq-") throw new HttpError(400, "Use letters or numbers in the name");
  const doc = { key: k, kind, name: d.name, enabled: d.enabled, order: d.order, created_at: now, updated_at: now };
  try { await db.collection(C).insertOne(doc); } catch (e) { if ((e as { code?: number }).code === 11000) throw new HttpError(409, "A category with this name already exists"); throw e; }
  await log(db, null, actor, "owner", "category_created", { key: k, kind });
  return catOut(doc);
}

// ---------- shapes ----------
const userTicket = (t: Row) => ({
  ticket_id: t["ticket_id"], subject: t["subject"], category: t["category"], category_name: t["category_name"], priority: t["priority"], status: t["status"],
  created_at: t["created_at"], updated_at: t["updated_at"], resolved_at: t["resolved_at"] ?? null, closed_at: t["closed_at"] ?? null, last_message_at: t["last_message_at"] ?? null,
});
const ownerTicket = (t: Row) => ({ ...userTicket(t), user_id: t["user_id"], telegram_id: t["telegram_id"], username: t["username"] ?? null, first_response_at: t["first_response_at"] ?? null });
const attachmentsOut = (a: unknown) => (Array.isArray(a) ? a : []).map((x: Row) => ({ file_id: String(x["file_id"]), name: String(x["name"]), mime: String(x["mime"]), size: Number(x["size"]) }));
const userMessage = (m: Row) => ({ message_id: m["message_id"], ticket_id: m["ticket_id"], sender_type: m["sender_type"], message: m["message"], attachments: attachmentsOut(m["attachments"]), created_at: m["created_at"] });
const ownerMessage = (m: Row) => ({ ...userMessage(m), sender_id: m["sender_id"], internal: !!m["internal"] });

// ---------- attachments ----------
export async function readUploads(request: Request, s: SupportSettings): Promise<{ fields: Record<string, string>; files: Upload[] }> {
  const max = Math.round(s.maxAttachmentMb * 1024 * 1024);
  if (Number(request.headers.get("content-length") ?? 0) > max * MAX_FILES_PER_MESSAGE + 64 * 1024) throw new HttpError(413, "Attachments are too large");
  let form: FormData; try { form = await request.formData(); } catch { throw new HttpError(400, "Invalid form data"); }
  const fields: Record<string, string> = {}; const files: Upload[] = [];
  for (const [k, v] of form.entries()) {
    if (typeof v === "string") { fields[k] = v; continue; }
    if (!v.size) continue;
    if (files.length >= MAX_FILES_PER_MESSAGE) throw new HttpError(400, `Attach at most ${MAX_FILES_PER_MESSAGE} files`);
    files.push({ name: v.name, type: v.type, bytes: new Uint8Array(await v.arrayBuffer()) });
  }
  return { fields, files };
}
export function validateUploads(files: Upload[], s: SupportSettings) {
  const max = s.maxAttachmentMb * 1024 * 1024;
  if (files.length > MAX_FILES_PER_MESSAGE) throw new HttpError(400, `Attach at most ${MAX_FILES_PER_MESSAGE} files`);
  for (const f of files) {
    if (!s.allowedTypes.includes(f.type)) throw new HttpError(400, `File type not allowed: ${f.name}`);
    if (f.bytes.length > max) throw new HttpError(400, `${f.name} is larger than ${s.maxAttachmentMb} MB`);
    if (!sniffFile(f.bytes, f.type)) throw new HttpError(400, `${f.name} does not match its file type`);
  }
}
async function storeUploads(db: Db, files: Upload[], meta: Record<string, unknown>) {
  const out: { file_id: string; name: string; mime: string; size: number }[] = [];
  for (const f of files) {
    const name = f.name.replace(/[\x00-\x1f/\\"]/g, "_").slice(0, 120) || "file";
    const stream = new GridFSBucket(db, { bucketName: BUCKET }).openUploadStream(name, { metadata: { ...meta, mime: f.type } });
    try { await new Promise<void>((res, rej) => { stream.on("finish", () => res()); stream.on("error", rej); stream.end(f.bytes); }); }
    catch { await stream.abort().catch(() => {}); await dropFiles(db, out.map(o => o.file_id)); throw new HttpError(503, "Attachment upload failed"); }
    out.push({ file_id: String(stream.id), name, mime: f.type, size: f.bytes.length });
  }
  return out;
}
async function dropFiles(db: Db, ids: string[]) { const b = new GridFSBucket(db, { bucketName: BUCKET }); for (const id of ids) await b.delete(new ObjectId(id)).catch(() => {}); }
/** Users get files only from their own tickets' visible messages; the Owner gets any. */
export async function supportFile(db: Db, viewer: number, isOwner: boolean, id: string) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, "File not found");
  const msg = await db.collection(M).findOne({ "attachments.file_id": id });
  if (!msg) throw new HttpError(404, "File not found");
  if (!isOwner) {
    if (msg["internal"]) throw new HttpError(404, "File not found");
    const t = await db.collection(T).findOne({ ticket_id: msg["ticket_id"], user_id: viewer, deleted: { $ne: true } });
    if (!t) throw new HttpError(404, "File not found");
  }
  const a = attachmentsOut(msg["attachments"]).find(x => x.file_id === id)!;
  const chunks: Uint8Array[] = [];
  await new Promise<void>((res, rej) => { const s = new GridFSBucket(db, { bucketName: BUCKET }).openDownloadStream(new ObjectId(id)); s.on("data", (c: Uint8Array) => chunks.push(c)); s.on("end", () => res()); s.on("error", rej); }).catch(() => { throw new HttpError(404, "File not found"); });
  const inline = a.mime.startsWith("image/") || a.mime === "application/pdf";
  return new Response(new Blob(chunks as BlobPart[], { type: a.mime }), { headers: { "content-type": a.mime, "cache-control": "private, no-store", "x-content-type-options": "nosniff",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename="${a.name.replace(/[^A-Za-z0-9._-]/g, "_")}"`, "content-security-policy": "default-src 'none'; sandbox" } });
}

// ---------- user side ----------
async function nextTicketNumber(db: Db) {
  const r = await db.collection(S).findOneAndUpdate({ key: "ticket_counter" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  const seq = Number((r as { seq?: number } | null)?.seq);
  if (!Number.isFinite(seq) || seq < 1) throw new HttpError(500, "Could not allocate a ticket number");
  return seq;
}
/** Short per-user lease so two simultaneous submits cannot both pass the open-ticket limit. */
async function withCreateLock<T>(db: Db, uid: number, fn: () => Promise<T>) {
  const key = `lock:create:${uid}`; const now = new Date();
  await db.collection(S).deleteOne({ key, expires_at: { $lt: now } });
  try { await db.collection(S).insertOne({ key, expires_at: new Date(now.getTime() + 15000) }); }
  catch (e) { if ((e as { code?: number }).code === 11000) throw new HttpError(409, "Another ticket is being created. Try again in a moment."); throw e; }
  try { return await fn(); } finally { await db.collection(S).deleteOne({ key }); }
}

export async function createTicket(db: Db, actor: Actor, body: unknown, files: Upload[] = [], now = new Date()) {
  const d = createTicketSchema.parse(body);
  const s = await loadSupportSettings(db);
  if (!s.enabled) throw new HttpError(403, "Support is currently turned off");
  if (!s.newTickets) throw new HttpError(403, "New tickets are not being accepted right now");
  const existing = await db.collection(T).findOne({ user_id: actor.tgId, idempotency_key: d.idempotencyKey });
  if (existing) return { ticket: userTicket(existing), duplicate: true };
  validateUploads(files, s);
  await ensureDefaultCategories(db);
  const cat = await db.collection(C).findOne({ key: d.category, enabled: true, kind: { $ne: "faq" } });
  if (!cat) throw new HttpError(400, "Choose an available category");
  return withCreateLock(db, actor.tgId, async () => {
    const open = await db.collection(T).countDocuments({ user_id: actor.tgId, status: { $in: ACTIVE_STATUSES }, deleted: { $ne: true } });
    if (open >= s.maxOpenPerUser) throw new HttpError(409, `You can have at most ${s.maxOpenPerUser} open tickets`);
    const ticket_id = formatTicketId(s.ticketPrefix, await nextTicketNumber(db));
    const ticket = { ticket_id, user_id: actor.tgId, telegram_id: actor.tgId, username: actor.username ?? null, subject: d.subject, category: d.category, category_name: String(cat["name"]),
      priority: s.defaultPriority, status: "new", idempotency_key: d.idempotencyKey, deleted: false, event_seq: 0, created_at: now, updated_at: now, last_message_at: now,
      first_response_at: null, resolved_at: null, closed_at: null };
    try { await db.collection(T).insertOne(ticket); }
    catch (e) {
      if ((e as { code?: number }).code === 11000) { const t = await db.collection(T).findOne({ user_id: actor.tgId, idempotency_key: d.idempotencyKey }); if (t) return { ticket: userTicket(t), duplicate: true }; }
      throw e;
    }
    const attachments = await storeUploads(db, files, { ticket_id, user_id: actor.tgId });
    await db.collection(M).insertOne({ message_id: randomUUID(), ticket_id, sender_id: actor.tgId, sender_type: "user", message: d.message, attachments, internal: false, idempotency_key: d.idempotencyKey, created_at: now });
    if (s.autoReplyOn && s.responseMessage) await db.collection(M).insertOne({ message_id: randomUUID(), ticket_id, sender_id: 0, sender_type: "system", message: s.responseMessage, attachments: [], internal: false, created_at: now });
    await log(db, ticket_id, actor.tgId, "user", "ticket_created");
    await notify(db, "support_ticket_created", actor.tgId, `${ticket_id}:created`, { ticket: ticket_id, subject: d.subject });
    return { ticket: userTicket(ticket), duplicate: false };
  });
}

/** Lazily closes resolved tickets older than the Owner's auto-close rule (no timers on Workers). */
export async function autoCloseResolved(db: Db, now = new Date(), filter: Record<string, unknown> = {}) {
  const s = await loadSupportSettings(db);
  if (!s.autoCloseDays) return 0;
  const cutoff = new Date(now.getTime() - s.autoCloseDays * 86400000);
  const due = await db.collection(T).find({ ...filter, status: "resolved", resolved_at: { $lt: cutoff }, deleted: { $ne: true } }).limit(50).toArray();
  let n = 0;
  for (const t of due) {
    const r = await db.collection(T).findOneAndUpdate({ ticket_id: t["ticket_id"], status: "resolved" }, { $set: { status: "closed", closed_at: now, updated_at: now }, $inc: { event_seq: 1 } }, { returnDocument: "after" });
    if (!r) continue; n++;
    await log(db, String(t["ticket_id"]), 0, "system", "auto_closed", { days: s.autoCloseDays });
    await notify(db, "support_closed", Number(t["user_id"]), `${t["ticket_id"]}:${r["event_seq"]}`, { ticket: String(t["ticket_id"]), subject: String(t["subject"]) });
  }
  return n;
}

export async function listMyTickets(db: Db, uid: number, q: Record<string, string>) {
  await autoCloseResolved(db, new Date(), { user_id: uid });
  const f: Record<string, unknown> = { user_id: uid, deleted: { $ne: true } };
  const st = q["status"];
  if (st && st !== "all") { if (!(TICKET_STATUSES as readonly string[]).includes(st)) throw new HttpError(400, "Unknown status"); f["status"] = st === "open" ? { $in: ["new", "open", "in_progress"] } : st; }
  const search = (q["q"] ?? "").trim().slice(0, 80);
  if (search) { const rx = { $regex: esc(search), $options: "i" }; f["$or"] = [{ ticket_id: rx }, { subject: rx }]; }
  const rows = await db.collection(T).find(f).sort({ updated_at: -1 }).limit(100).toArray();
  return rows.map(userTicket);
}

export async function getMyTicket(db: Db, uid: number, ticketId: string) {
  checkTicketId(ticketId);
  const t = await db.collection(T).findOne({ ticket_id: ticketId, user_id: uid, deleted: { $ne: true } });
  if (!t) throw new HttpError(404, "Ticket not found");
  const msgs = await db.collection(M).find({ ticket_id: ticketId, internal: { $ne: true } }).sort({ created_at: 1 }).limit(500).toArray();
  return { ticket: userTicket(t), messages: msgs.map(userMessage) };
}

async function insertMessage(db: Db, doc: Row, files: Upload[], meta: Record<string, unknown>) {
  const dupFilter = { ticket_id: doc["ticket_id"], sender_id: doc["sender_id"], idempotency_key: doc["idempotency_key"] };
  const prior = await db.collection(M).findOne(dupFilter);
  if (prior) return { message: prior, duplicate: true };
  const attachments = await storeUploads(db, files, meta);
  try { await db.collection(M).insertOne({ ...doc, attachments }); }
  catch (e) { await dropFiles(db, attachments.map(a => a.file_id)); if ((e as { code?: number }).code === 11000) { const p = await db.collection(M).findOne(dupFilter); if (p) return { message: p, duplicate: true }; } throw e; }
  return { message: { ...doc, attachments } as Row, duplicate: false };
}

export async function userSendMessage(db: Db, uid: number, ticketId: string, body: unknown, files: Upload[] = [], now = new Date()) {
  checkTicketId(ticketId);
  const d = messageSchema.parse(body);
  if (!d.message && !files.length) throw new HttpError(400, "Message cannot be empty");
  const s = await loadSupportSettings(db);
  if (!s.enabled) throw new HttpError(403, "Support is currently turned off");
  validateUploads(files, s);
  const t = await db.collection(T).findOne({ ticket_id: ticketId, user_id: uid, deleted: { $ne: true } });
  if (!t) throw new HttpError(404, "Ticket not found");
  if (t["status"] === "closed") throw new HttpError(409, "This ticket is closed. Reopen it to send a message.");
  const r = await insertMessage(db, { message_id: randomUUID(), ticket_id: ticketId, sender_id: uid, sender_type: "user", message: d.message, internal: false, idempotency_key: d.idempotencyKey, created_at: now }, files, { ticket_id: ticketId, user_id: uid });
  if (!r.duplicate) {
    const next = t["status"] === "pending" || t["status"] === "resolved" ? "open" : t["status"];
    await db.collection(T).updateOne({ ticket_id: ticketId }, { $set: { status: next, last_message_at: now, updated_at: now, ...(next !== t["status"] ? { resolved_at: null } : {}) } });
    await log(db, ticketId, uid, "user", "message_sent");
  }
  return { message: userMessage(r.message), duplicate: r.duplicate };
}

/** Status-guarded transition; repeating the same change is a no-op, so no duplicate events or notices. */
async function transition(db: Db, ticketId: string, filter: Row, to: TicketStatus, actorId: number, actorType: "user" | "owner", now: Date) {
  const t = await db.collection(T).findOne({ ticket_id: ticketId, deleted: { $ne: true }, ...filter });
  if (!t) throw new HttpError(404, "Ticket not found");
  if (t["status"] === to) return { ticket: t, changed: false };
  const set: Row = { status: to, updated_at: now };
  if (to === "resolved") set["resolved_at"] = now;
  if (to === "closed") set["closed_at"] = now;
  if (!["resolved", "closed"].includes(to)) { set["resolved_at"] = null; set["closed_at"] = null; }
  const r = await db.collection(T).findOneAndUpdate({ ticket_id: ticketId, status: t["status"] }, { $set: set, $inc: { event_seq: 1 } }, { returnDocument: "after" });
  if (!r) throw new HttpError(409, "The ticket changed meanwhile. Refresh and try again.");
  const from = String(t["status"]);
  const reopened = ["resolved", "closed"].includes(from) && !["resolved", "closed"].includes(to);
  await log(db, ticketId, actorId, actorType, reopened ? "reopened" : `status_${to}`, { from, to });
  const event = to === "resolved" ? "support_resolved" : to === "closed" ? "support_closed" : reopened ? "support_reopened" : "support_status_changed";
  await notify(db, event, Number(r["user_id"]), `${ticketId}:${r["event_seq"]}`, { ticket: ticketId, subject: String(r["subject"]), status: STATUS_LABEL[to] });
  return { ticket: r, changed: true };
}

export async function userCloseTicket(db: Db, uid: number, ticketId: string, now = new Date()) {
  const r = await transition(db, checkTicketId(ticketId), { user_id: uid }, "closed", uid, "user", now);
  return userTicket(r.ticket);
}
export async function userReopenTicket(db: Db, uid: number, ticketId: string, now = new Date()) {
  checkTicketId(ticketId);
  const s = await loadSupportSettings(db);
  if (!s.enabled) throw new HttpError(403, "Support is currently turned off");
  const t = await db.collection(T).findOne({ ticket_id: ticketId, user_id: uid, deleted: { $ne: true } });
  if (!t) throw new HttpError(404, "Ticket not found");
  if (!["resolved", "closed"].includes(String(t["status"]))) return userTicket(t);
  const open = await db.collection(T).countDocuments({ user_id: uid, status: { $in: ACTIVE_STATUSES }, deleted: { $ne: true } });
  if (open >= s.maxOpenPerUser) throw new HttpError(409, `You can have at most ${s.maxOpenPerUser} open tickets`);
  return userTicket((await transition(db, ticketId, { user_id: uid }, "open", uid, "user", now)).ticket);
}

// ---------- public config & FAQs ----------
export async function userSupportConfig(db: Db) {
  const s = await loadSupportSettings(db);
  return { enabled: s.enabled, newTickets: s.newTickets, maxOpenPerUser: s.maxOpenPerUser, allowedTypes: s.allowedTypes, maxAttachmentMb: s.maxAttachmentMb, welcomeMessage: s.welcomeMessage,
    workingHours: s.workingHours, supportUsername: s.supportUsername, helpTitle: s.helpTitle, helpBody: s.helpBody, showFaq: s.showFaq, categories: await enabledCategories(db) };
}
const faqOut = (f: Row) => ({ id: String(f["_id"]), question: String(f["question"]), answer: String(f["answer"]), category: String(f["category"] ?? ""), published: !!f["published"], order: Number(f["order"] ?? 0), updated_at: f["updated_at"] });
export async function publishedFaqs(db: Db, q = "") {
  const s = await loadSupportSettings(db);
  if (!s.showFaq) return [];
  const f: Row = { published: true };
  const search = q.trim().slice(0, 80);
  if (search) { const rx = { $regex: esc(search), $options: "i" }; f["$or"] = [{ question: rx }, { answer: rx }, { category: rx }]; }
  return (await db.collection(F).find(f).sort({ order: 1 }).limit(200).toArray()).map(f2 => { const o = faqOut(f2); return { id: o.id, question: o.question, answer: o.answer, category: o.category }; });
}

// ---------- owner side ----------
export async function ownerTickets(db: Db, actor: number, q: Record<string, string>) {
  ownerCheck(actor);
  await autoCloseResolved(db);
  const f: Row = { deleted: { $ne: true } };
  if (q["status"] && q["status"] !== "all") { if (!(TICKET_STATUSES as readonly string[]).includes(q["status"])) throw new HttpError(400, "Unknown status"); f["status"] = q["status"]; }
  if (q["priority"] && q["priority"] !== "all") { if (!(TICKET_PRIORITIES as readonly string[]).includes(q["priority"])) throw new HttpError(400, "Unknown priority"); f["priority"] = q["priority"]; }
  if (q["category"] && q["category"] !== "all") f["category"] = q["category"].slice(0, 60);
  const search = (q["q"] ?? "").trim().replace(/^@/, "").slice(0, 80);
  if (search) { const rx = { $regex: esc(search), $options: "i" }; const or: Row[] = [{ ticket_id: rx }, { username: rx }, { subject: rx }]; if (/^\d{3,15}$/.test(search)) or.push({ telegram_id: Number(search) }); f["$or"] = or; }
  const rows = await db.collection(T).find(f).sort({ updated_at: -1 }).limit(300).toArray();
  const all = await db.collection(T).find({ deleted: { $ne: true } }).toArray();
  const by = (st: string) => all.filter(t => t["status"] === st).length;
  const stats = { total: all.length, new: by("new"), open: by("open"), pending: by("pending"), in_progress: by("in_progress"), resolved: by("resolved"), closed: by("closed"),
    high_priority: all.filter(t => ["high", "urgent"].includes(String(t["priority"])) && ACTIVE_STATUSES.includes(t["status"])).length,
    avg_response_minutes: avgResponseMinutes(all.map(t => ({ created_at: t["created_at"], first_response_at: t["first_response_at"] }))) };
  return { tickets: rows.map(ownerTicket), stats };
}
export async function ownerTicketDetail(db: Db, actor: number, ticketId: string) {
  ownerCheck(actor); checkTicketId(ticketId);
  const t = await db.collection(T).findOne({ ticket_id: ticketId, deleted: { $ne: true } });
  if (!t) throw new HttpError(404, "Ticket not found");
  const [msgs, logs, history] = await Promise.all([
    db.collection(M).find({ ticket_id: ticketId }).sort({ created_at: 1 }).limit(1000).toArray(),
    db.collection(A).find({ ticket_id: ticketId }).sort({ created_at: -1 }).limit(100).toArray(),
    db.collection(T).find({ user_id: t["user_id"], deleted: { $ne: true } }).sort({ created_at: -1 }).limit(20).toArray(),
  ]);
  return { ticket: ownerTicket(t), messages: msgs.map(ownerMessage), activity: logs.map(l => ({ action: l["action"], actor_type: l["actor_type"], meta: l["meta"] ?? {}, created_at: l["created_at"] })),
    user_history: history.map(h => ({ ticket_id: h["ticket_id"], status: h["status"], subject: h["subject"] })) };
}
export async function ownerReply(db: Db, actor: number, ticketId: string, body: unknown, files: Upload[] = [], now = new Date()) {
  ownerCheck(actor); checkTicketId(ticketId);
  const d = messageSchema.parse(body);
  if (!d.message && !files.length) throw new HttpError(400, "Reply cannot be empty");
  validateUploads(files, await loadSupportSettings(db));
  const t = await db.collection(T).findOne({ ticket_id: ticketId, deleted: { $ne: true } });
  if (!t) throw new HttpError(404, "Ticket not found");
  if (t["status"] === "closed") throw new HttpError(409, "Reopen the ticket before replying");
  const r = await insertMessage(db, { message_id: randomUUID(), ticket_id: ticketId, sender_id: actor, sender_type: "owner", message: d.message, internal: false, idempotency_key: d.idempotencyKey, created_at: now }, files, { ticket_id: ticketId, user_id: t["user_id"] });
  if (!r.duplicate) {
    const next = ["new", "open"].includes(String(t["status"])) ? "in_progress" : t["status"];
    await db.collection(T).updateOne({ ticket_id: ticketId }, { $set: { status: next, last_message_at: now, updated_at: now, first_response_at: t["first_response_at"] ?? now } });
    await log(db, ticketId, actor, "owner", "replied", { message_id: r.message["message_id"] });
    await notify(db, "support_reply", Number(t["user_id"]), `support:${r.message["message_id"]}`, { message: (d.message || "Sent an attachment").slice(0, 500), ticket: ticketId, subject: String(t["subject"]) });
  }
  return { message: ownerMessage(r.message), duplicate: r.duplicate };
}
export async function ownerAddNote(db: Db, actor: number, ticketId: string, body: unknown, now = new Date()) {
  ownerCheck(actor); checkTicketId(ticketId);
  const d = noteSchema.parse(body);
  if (!(await db.collection(T).findOne({ ticket_id: ticketId, deleted: { $ne: true } }))) throw new HttpError(404, "Ticket not found");
  const r = await insertMessage(db, { message_id: randomUUID(), ticket_id: ticketId, sender_id: actor, sender_type: "owner", message: d.note, internal: true, idempotency_key: d.idempotencyKey, created_at: now }, [], {});
  if (!r.duplicate) await log(db, ticketId, actor, "owner", "note_added");
  return { message: ownerMessage(r.message), duplicate: r.duplicate };
}
export async function ownerUpdateTicket(db: Db, actor: number, ticketId: string, body: unknown, now = new Date()) {
  ownerCheck(actor); checkTicketId(ticketId);
  const d = ownerUpdateSchema.parse(body);
  const t = await db.collection(T).findOne({ ticket_id: ticketId, deleted: { $ne: true } });
  if (!t) throw new HttpError(404, "Ticket not found");
  if (d.priority && d.priority !== t["priority"]) {
    await db.collection(T).updateOne({ ticket_id: ticketId }, { $set: { priority: d.priority, updated_at: now } });
    await log(db, ticketId, actor, "owner", "priority_changed", { from: t["priority"], to: d.priority });
  }
  if (d.category && d.category !== t["category"]) {
    const cat = await db.collection(C).findOne({ key: d.category, kind: { $ne: "faq" } });
    if (!cat) throw new HttpError(400, "Unknown category");
    await db.collection(T).updateOne({ ticket_id: ticketId }, { $set: { category: d.category, category_name: cat["name"], updated_at: now } });
    await log(db, ticketId, actor, "owner", "category_changed", { from: t["category"], to: d.category });
  }
  if (d.status) await transition(db, ticketId, {}, d.status, actor, "owner", now);
  return ownerTicketDetail(db, actor, ticketId);
}
/** Spam removal: deletes the ticket, its messages and files permanently; the audit entry remains. */
export async function ownerDeleteTicket(db: Db, actor: number, ticketId: string) {
  ownerCheck(actor); checkTicketId(ticketId);
  const t = await db.collection(T).findOne({ ticket_id: ticketId });
  if (!t) throw new HttpError(404, "Ticket not found");
  const msgs = await db.collection(M).find({ ticket_id: ticketId }).toArray();
  await dropFiles(db, msgs.flatMap(m => attachmentsOut(m["attachments"]).map(a => a.file_id)));
  await db.collection(M).deleteMany({ ticket_id: ticketId });
  await db.collection(T).deleteOne({ ticket_id: ticketId });
  await log(db, ticketId, actor, "owner", "ticket_deleted", { user_id: t["user_id"], subject: t["subject"] });
  return { deleted: ticketId };
}

export async function ownerFaqs(db: Db, actor: number, q = "") {
  ownerCheck(actor);
  const f: Row = {}; const search = q.trim().slice(0, 80);
  if (search) { const rx = { $regex: esc(search), $options: "i" }; f["$or"] = [{ question: rx }, { answer: rx }, { category: rx }]; }
  return (await db.collection(F).find(f).sort({ order: 1 }).limit(500).toArray()).map(faqOut);
}
const faqId = (id: string) => { if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, "FAQ not found"); return new ObjectId(id); };
export async function saveFaq(db: Db, actor: number, body: unknown, id?: string) {
  ownerCheck(actor);
  const d = faqSchema.parse(body); const now = new Date();
  if (id) {
    const r = await db.collection(F).findOneAndUpdate({ _id: faqId(id) }, { $set: { ...d, updated_at: now, updated_by: actor } }, { returnDocument: "after" });
    if (!r) throw new HttpError(404, "FAQ not found");
    await log(db, null, actor, "owner", "faq_updated", { id }); return faqOut(r);
  }
  const doc = { _id: new ObjectId(), ...d, created_at: now, updated_at: now, updated_by: actor };
  await db.collection(F).insertOne(doc);
  await log(db, null, actor, "owner", "faq_created", { id: String(doc._id) }); return faqOut(doc);
}
export async function duplicateFaq(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  const f = await db.collection(F).findOne({ _id: faqId(id) });
  if (!f) throw new HttpError(404, "FAQ not found");
  return saveFaq(db, actor, { question: `${String(f["question"])} (copy)`.slice(0, 200), answer: f["answer"], category: f["category"], published: false, order: Number(f["order"] ?? 0) + 1 });
}
export async function deleteFaq(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  const _id = faqId(id);
  if (!(await db.collection(F).findOne({ _id }))) throw new HttpError(404, "FAQ not found");
  await db.collection(F).deleteOne({ _id });
  await log(db, null, actor, "owner", "faq_deleted", { id }); return { deleted: id };
}

export async function supportReports(db: Db, actor: number, now = new Date()) {
  ownerCheck(actor);
  const all = await db.collection(T).find({ deleted: { $ne: true } }).toArray();
  const count = (k: string) => all.reduce<Record<string, number>>((m, t) => { const v = String(t[k] ?? ""); m[v] = (m[v] ?? 0) + 1; return m; }, {});
  const resolved = all.filter(t => t["resolved_at"]).map(t => (new Date(t["resolved_at"]).getTime() - new Date(t["created_at"]).getTime()) / 3600000);
  const days: { date: string; created: number }[] = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10); days.push({ date: d, created: all.filter(t => new Date(t["created_at"]).toISOString().slice(0, 10) === d).length }); }
  const activity = await db.collection(A).find({}).sort({ created_at: -1 }).limit(50).toArray();
  return { total: all.length, by_status: count("status"), by_priority: count("priority"), by_category: count("category_name"),
    avg_response_minutes: avgResponseMinutes(all.map(t => ({ created_at: t["created_at"], first_response_at: t["first_response_at"] }))),
    avg_resolution_hours: resolved.length ? Math.round((resolved.reduce((a, b) => a + b, 0) / resolved.length) * 10) / 10 : null, daily: days,
    activity: activity.map(l => ({ ticket_id: l["ticket_id"], action: l["action"], actor_type: l["actor_type"], created_at: l["created_at"] })) };
}
export async function ownerSupportSettings(db: Db, actor: number) { ownerCheck(actor); return loadSupportSettings(db); }

/** Reads JSON or multipart (fields + files) bodies for ticket/message endpoints. */
export async function readSupportBody(db: Db, request: Request): Promise<{ body: Record<string, string>; files: Upload[] }> {
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) { const r = await readUploads(request, await loadSupportSettings(db)); return { body: r.fields, files: r.files }; }
  let body: unknown; try { body = await request.json(); } catch { throw new HttpError(400, "Body must be JSON"); }
  return { body: (body ?? {}) as Record<string, string>, files: [] };
}
