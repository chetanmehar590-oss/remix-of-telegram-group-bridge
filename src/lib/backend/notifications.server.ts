// MongoDB operations for the Notifications Center. Owner-only management; users read only their own rows.
import { GridFSBucket, ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";
import { HttpError } from "./http.server";
import { isOwnerId } from "./telegram-auth";
import { imageInfo } from "./appearance";
import { AUTO_EVENTS, AUTO_EVENT_KEYS, audienceFilter, expiredSubscriptionIds, loadNotificationSettings, mergeSettings, telegramAllowed, toInstant } from "../../../worker/notification-core.mjs";
import { actionSchema, notificationDraftSchema, prefsSchema, settingsSchema, templateSchema, type AutoTemplate, type NotificationInput, type NotificationStatus, type NotificationType, type OwnerNotification, type OwnerStats, type UserNotification } from "./notifications";

const N = "notifications", R = "notification_recipients", Q = "notification_queue", L = "notification_logs", BUCKET = "notification_media";
const MAX_IMAGE = 5 * 1024 * 1024;
function ownerCheck(actor: number) { if (!isOwnerId(actor, process.env["OWNER_TELEGRAM_ID"])) throw new HttpError(403, "Owner only"); }
const oid = (id: string) => { if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, "Notification not found"); return new ObjectId(id); };
const log = (db: Db, event: string, meta: Record<string, unknown>) => db.collection(L).insertOne({ event, ...meta, created_at: new Date() });
const audit = (db: Db, actor: number, action: string, meta: Record<string, unknown>) => db.collection("activity_logs").insertOne({ telegramId: actor, action: `notification_${action}`, meta, createdAt: new Date() });

function parseDraft(input: unknown): NotificationInput {
  const r = notificationDraftSchema.safeParse(input);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Invalid notification", r.error.issues);
  return r.data;
}
function schedule(d: NotificationInput, now: Date) {
  if (d.sendMode === "now") return now;
  let iso: string; try { iso = toInstant(d.scheduleLocal, d.timezone); } catch { throw new HttpError(400, "That local time does not exist in the chosen timezone"); }
  const at = new Date(iso); if (at.getTime() <= now.getTime()) throw new HttpError(400, "Choose a future date and time");
  return at;
}
async function fields(db: Db, d: NotificationInput, now: Date) {
  const s = await loadNotificationSettings(db);
  if (!s.enabled) throw new HttpError(400, "Notifications are disabled in Settings");
  if (s.types[d.type] === false) throw new HttpError(400, `${d.type} notifications are disabled in Settings`);
  if (d.imageRef && !(await db.collection(`${BUCKET}.files`).findOne({ _id: new ObjectId(d.imageRef) }))) throw new HttpError(400, "Uploaded image not found");
  const runAt = schedule(d, now);
  const expires = d.expiresAt ? new Date(d.expiresAt) : new Date(runAt.getTime() + s.expiryDays * 86400000);
  if (expires.getTime() <= runAt.getTime()) throw new HttpError(400, "Expiry must be after the send time");
  if (d.audience === "Selected Users") { const found = await db.collection("users").countDocuments({ telegram_id: { $in: d.selectedIds }, account_status: { $ne: "banned" } }); if (!found) throw new HttpError(400, "None of the selected users can receive notifications"); }
  return { s, doc: { title: d.title, message: d.message, description: d.description, notification_type: d.type, priority: d.priority, media_reference: d.imageRef || null, button_data: d.buttonText ? { text: d.buttonText, url: d.buttonUrl } : null, audience: d.audience, selected_ids: d.audience === "Selected Users" ? [...new Set(d.selectedIds)] : [], channel: d.channel, send_mode: d.sendMode, schedule_local: d.scheduleLocal, timezone: d.timezone, repeat: d.repeat, scheduled_at: d.sendMode === "schedule" ? runAt : null, next_run_at: runAt, expires_at: expires } };
}
async function checkLimits(db: Db, s: Awaited<ReturnType<typeof loadNotificationSettings>>, d: NotificationInput, selfId?: ObjectId) {
  if (d.sendMode !== "schedule") return;
  const others = selfId ? { _id: { $ne: selfId } } : {};
  if (await db.collection(N).countDocuments({ ...others, source: "owner", status: { $in: ["Scheduled", "Paused"] } }) >= s.maxScheduled) throw new HttpError(400, `Scheduled notification limit reached (${s.maxScheduled})`);
  if (d.repeat !== "None" && await db.collection(N).countDocuments({ ...others, source: "owner", repeat: { $ne: "None" }, status: { $in: ["Scheduled", "Paused", "Queued", "Running"] } }) >= s.maxRecurring) throw new HttpError(400, `Recurring notification limit reached (${s.maxRecurring})`);
}

async function counts(db: Db, ids: string[]) {
  const [rec, tg] = await Promise.all([
    db.collection(R).aggregate([{ $match: { notification_id: { $in: ids } } }, { $group: { _id: "$notification_id", total: { $sum: 1 }, read: { $sum: { $cond: ["$is_read", 1, 0] } } } }]).toArray(),
    db.collection(Q).aggregate([{ $match: { notification_id: { $in: ids } } }, { $group: { _id: { n: "$notification_id", s: "$status" }, c: { $sum: 1 } } }]).toArray(),
  ]);
  const out = new Map<string, { recipients: number; read: number; telegram: { sent: number; failed: number; pending: number; unknown: number } }>();
  for (const id of ids) out.set(id, { recipients: 0, read: 0, telegram: { sent: 0, failed: 0, pending: 0, unknown: 0 } });
  for (const r of rec) { const o = out.get(String(r["_id"])); if (o) { o.recipients = Number(r["total"]); o.read = Number(r["read"]); } }
  for (const t of tg) { const k = t["_id"] as { n: string; s: string }; const o = out.get(k.n); if (!o) continue; const c = Number(t["c"]); if (k.s === "sent") o.telegram.sent += c; else if (k.s === "failed") o.telegram.failed += c; else if (k.s === "unknown") o.telegram.unknown += c; else if (["pending", "retry", "claimed", "sending"].includes(k.s)) o.telegram.pending += c; }
  return out;
}
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
function dto(d: Document, c: { recipients: number; read: number; telegram: OwnerNotification["telegram"] }): OwnerNotification {
  const b = d["button_data"] as { text: string; url: string } | null;
  return { id: String(d["_id"]), title: d["title"], message: d["message"], description: d["description"] ?? "", imageRef: d["media_reference"] ?? "", buttonText: b?.text ?? "", buttonUrl: b?.url ?? "", type: d["notification_type"], priority: d["priority"], expiresAt: iso(d["expires_at"]) ?? "", audience: d["audience"], selectedIds: d["selected_ids"] ?? [], channel: d["channel"] ?? "In-App", sendMode: d["send_mode"] ?? "now", scheduleLocal: d["schedule_local"] ?? "", timezone: d["timezone"] ?? "UTC", repeat: d["repeat"] ?? "None",
    status: d["status"], revision: d["revision"], source: d["source"] ?? "owner", event: d["event"] ?? null, occurrence: d["occurrence"] ?? 1, nextRunAt: iso(d["next_run_at"]), sentAt: iso(d["sent_at"] ?? d["last_sent_at"]), createdAt: iso(d["created_at"]) ?? "", updatedAt: iso(d["updated_at"]) ?? "", ...c };
}

export async function ownerOverview(db: Db, actor: number, query: Record<string, string>) {
  ownerCheck(actor);
  const filter: Document = {};
  if (query["status"] && query["status"] !== "All") filter["status"] = query["status"];
  const q = (query["q"] ?? "").trim().slice(0, 100); if (q) filter["title"] = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const [docs, total, sent, pending, scheduled, failed, read, unread, todayCount, worker, queuePending] = await Promise.all([
    db.collection(N).find(filter).sort({ created_at: -1 }).limit(200).toArray(),
    db.collection(N).countDocuments({}), db.collection(N).countDocuments({ status: "Sent" }), db.collection(N).countDocuments({ status: { $in: ["Queued", "Running"] } }), db.collection(N).countDocuments({ status: "Scheduled" }),
    db.collection(Q).countDocuments({ status: "failed" }), db.collection(R).countDocuments({ is_read: true, deleted: false }), db.collection(R).countDocuments({ is_read: false, deleted: false }), db.collection(R).countDocuments({ created_at: { $gte: today } }),
    db.collection("worker_health").find({ kind: "notifications" }).sort({ lastSeenAt: -1 }).limit(1).toArray(), db.collection(Q).countDocuments({ status: { $in: ["pending", "retry"] } }),
  ]);
  const c = await counts(db, docs.map(d => String(d["_id"])));
  const stats: OwnerStats = { total, sent, pending, failed, scheduled, read, unread, today: todayCount };
  const w = worker[0];
  return { records: docs.map(d => dto(d, c.get(String(d["_id"]))!)), stats, worker: w ? { status: String(w["status"]), lastSeenAt: iso(w["lastSeenAt"]), alive: w["status"] === "running" && Date.now() - new Date(w["lastSeenAt"]).getTime() < 60000, queuePending } : { status: "never seen", lastSeenAt: null, alive: false, queuePending } };
}

const createBody = z.object({ draft: z.unknown(), mode: z.enum(["draft", "submit"]), requestId: z.string().uuid() });
export async function createNotification(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const b = createBody.parse(body); const d = parseDraft(b.draft); const now = new Date();
  const { s, doc } = await fields(db, d, now);
  if (b.mode === "submit") await checkLimits(db, s, d);
  const status: NotificationStatus = b.mode === "draft" ? "Draft" : d.sendMode === "schedule" ? "Scheduled" : "Queued";
  const full = { _id: new ObjectId(), dedupe_key: `owner:${b.requestId}`, source: "owner", event: null, owner_id: actor, ...doc, status, occurrence: 1, cursor: 0, revision: 1, created_at: now, updated_at: now };
  try { await db.collection(N).insertOne(full); } catch (e) { if ((e as { code?: number }).code === 11000) throw new HttpError(409, "This notification was already submitted"); throw e; }
  await audit(db, actor, "create", { id: String(full._id), status, audience: d.audience });
  return dto(full, { recipients: 0, read: 0, telegram: { sent: 0, failed: 0, pending: 0, unknown: 0 } });
}

const updateBody = z.object({ draft: z.unknown(), revision: z.number().int().min(1) });
export async function updateNotification(db: Db, actor: number, id: string, body: unknown) {
  ownerCheck(actor);
  const b = updateBody.parse(body); const d = parseDraft(b.draft); const _id = oid(id); const now = new Date();
  const cur = await db.collection(N).findOne({ _id });
  if (!cur) throw new HttpError(404, "Notification not found");
  if (cur["source"] !== "owner") throw new HttpError(400, "Automatic notifications cannot be edited");
  if (!["Draft", "Scheduled", "Paused"].includes(cur["status"]) || (cur["cursor"] ?? 0) > 0) throw new HttpError(409, "Only drafts and not-yet-delivered scheduled notifications can be edited");
  const { s, doc } = await fields(db, d, now);
  const status = cur["status"] === "Draft" ? "Draft" : cur["status"] === "Paused" ? "Paused" : d.sendMode === "schedule" ? "Scheduled" : "Queued";
  if (status !== "Draft") await checkLimits(db, s, d, _id);
  const r = await db.collection(N).updateOne({ _id, revision: b.revision, status: cur["status"], cursor: cur["cursor"] ?? 0 }, { $set: { ...doc, status, updated_at: now }, $inc: { revision: 1 } });
  if (!r.matchedCount) throw new HttpError(409, "This notification changed; reload and try again");
  await audit(db, actor, "update", { id });
  const fresh = (await db.collection(N).findOne({ _id }))!;
  return dto(fresh, (await counts(db, [id])).get(id)!);
}

export async function deleteNotification(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  const _id = oid(id);
  const cur = await db.collection(N).findOne({ _id }); if (!cur) throw new HttpError(404, "Notification not found");
  if (cur["status"] === "Running") throw new HttpError(409, "Pause or cancel the notification before deleting it");
  await db.collection(Q).updateMany({ notification_id: id, status: { $in: ["pending", "retry", "claimed"] } }, { $set: { status: "cancelled", updated_at: new Date() } });
  const removed = await db.collection(R).deleteMany({ notification_id: id });
  await db.collection(N).deleteOne({ _id });
  await audit(db, actor, "delete", { id, removedRecipients: removed.deletedCount });
  return { deleted: id, removedRecipients: removed.deletedCount };
}

export async function notificationAction(db: Db, actor: number, id: string, body: unknown) {
  ownerCheck(actor);
  const a = actionSchema.parse(body); const _id = oid(id); const now = new Date();
  const cur = await db.collection(N).findOne({ _id }); if (!cur) throw new HttpError(404, "Notification not found");
  const guard = { _id, revision: a.revision };
  const set = async (from: NotificationStatus[], patch: Document) => { const r = await db.collection(N).updateOne({ ...guard, status: { $in: from } }, { $set: { ...patch, updated_at: now }, $inc: { revision: 1 } }); if (!r.matchedCount) throw new HttpError(409, `Cannot ${a.action} a ${String(cur["status"]).toLowerCase()} notification (or it changed; reload)`); };
  if (a.action === "send") {
    const s = await loadNotificationSettings(db); await checkLimits(db, s, { sendMode: cur["send_mode"], repeat: cur["repeat"] } as NotificationInput, _id);
    const runAt = cur["send_mode"] === "schedule" ? cur["next_run_at"] as Date : now;
    if (cur["send_mode"] === "schedule" && runAt.getTime() <= now.getTime()) throw new HttpError(400, "The scheduled time has passed; edit the schedule first");
    await set(["Draft"], { status: cur["send_mode"] === "schedule" ? "Scheduled" : "Queued", next_run_at: runAt });
  }
  if (a.action === "pause") { await set(["Queued", "Scheduled", "Running"], { status: "Paused" }); await db.collection(N).updateOne({ _id }, { $unset: { lock_owner: "", locked_until: "" } }); await db.collection(Q).updateMany({ notification_id: id, status: { $in: ["pending", "retry", "claimed"] } }, { $set: { paused: true } }); }
  if (a.action === "resume") { const next = cur["next_run_at"] as Date | null; await set(["Paused"], { status: next && next.getTime() > now.getTime() ? "Scheduled" : "Queued", pause_reason: "" }); await db.collection(Q).updateMany({ notification_id: id }, { $unset: { paused: "" } }); }
  if (a.action === "cancel") { await set(["Draft", "Queued", "Scheduled", "Running", "Paused"], { status: "Cancelled" }); await db.collection(N).updateOne({ _id }, { $unset: { lock_owner: "", locked_until: "" } }); await db.collection(Q).updateMany({ notification_id: id, status: { $in: ["pending", "retry", "claimed"] } }, { $set: { status: "cancelled", updated_at: now } }); }
  if (a.action === "retry") {
    if (cur["status"] === "Cancelled") throw new HttpError(400, "Cancelled notifications cannot be retried");
    const failed = await db.collection(Q).find({ notification_id: id, status: "failed" }, { projection: { recipient_id: 1 } }).toArray();
    if (!failed.length) throw new HttpError(400, "No failed Telegram deliveries to retry");
    await db.collection(Q).updateMany({ notification_id: id, status: "failed" }, { $set: { status: "retry", attempts: 0, next_attempt_at: now, updated_at: now }, $unset: { error: "" } });
    await db.collection(R).updateMany({ _id: { $in: failed.map(f => new ObjectId(String(f["recipient_id"]))) } }, { $set: { telegram_status: "pending" } });
    await db.collection(N).updateOne({ _id }, { $inc: { revision: 1 } });
  }
  await audit(db, actor, a.action, { id }); await log(db, `owner_${a.action}`, { notification_id: id });
  const fresh = (await db.collection(N).findOne({ _id }))!;
  return dto(fresh, (await counts(db, [id])).get(id)!);
}

const previewBody = z.object({ audience: z.string(), selectedIds: z.array(z.number().int().positive()).max(5000).default([]), channel: z.enum(["In-App", "Both"]).default("In-App"), type: z.string().default("General") });
export async function audiencePreview(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const p = previewBody.parse(body); const s = await loadNotificationSettings(db);
  const expired = p.audience === "Expired Subscription Users" ? await expiredSubscriptionIds(db) : [];
  const filter = audienceFilter({ audience: p.audience, selected_ids: p.selectedIds }, new Date(), expired);
  const [count, sample, users] = await Promise.all([
    db.collection("users").countDocuments(filter),
    db.collection("users").find(filter, { projection: { telegram_id: 1, first_name: 1, username: 1, subscription_id: 1 } }).sort({ telegram_id: 1 }).limit(10).toArray(),
    p.channel === "Both" ? db.collection("users").find(filter, { projection: { telegram_id: 1, botContactAllowed: 1, bot_contact_verified_at: 1, botBlocked: 1, account_status: 1, notification_prefs: 1 } }).limit(20000).toArray() : Promise.resolve([]),
  ]);
  return { count, telegramEligible: users.filter(u => telegramAllowed(u, p.type, s)).length, sample: sample.map(u => ({ id: Number(u["telegram_id"]), name: String(u["first_name"] ?? ""), username: u["username"] ? `@${u["username"]}` : "", plan: String(u["subscription_id"] ?? "free") })) };
}
export async function searchUsers(db: Db, actor: number, q: string) {
  ownerCheck(actor);
  const t = q.trim().replace(/^@/, "").slice(0, 64); if (!t) return [];
  const re = { $regex: t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  const rows = await db.collection("users").find({ account_status: { $ne: "banned" }, $or: [{ username: re }, { first_name: re }, ...(/^\d+$/.test(t) ? [{ telegram_id: Number(t) }] : [])] }, { projection: { telegram_id: 1, first_name: 1, username: 1, subscription_id: 1 } }).limit(20).toArray();
  return rows.map(u => ({ id: Number(u["telegram_id"]), name: String(u["first_name"] ?? ""), username: u["username"] ? `@${u["username"]}` : "", plan: String(u["subscription_id"] ?? "free") }));
}
export async function deliveryReport(db: Db, actor: number, id: string) {
  ownerCheck(actor);
  const _id = oid(id); const d = await db.collection(N).findOne({ _id }); if (!d) throw new HttpError(404, "Notification not found");
  const [c, failures, logs] = await Promise.all([counts(db, [id]), db.collection(Q).find({ notification_id: id, status: { $in: ["failed", "unknown"] } }, { projection: { user_id: 1, status: 1, error: 1, attempts: 1 } }).limit(100).toArray(), db.collection(L).find({ notification_id: id }).sort({ created_at: -1 }).limit(50).toArray()]);
  return { notification: dto(d, c.get(id)!), failures: failures.map(f => ({ userId: Number(f["user_id"]), status: String(f["status"]), error: String(f["error"] ?? ""), attempts: Number(f["attempts"] ?? 0) })), logs: logs.map(l => ({ event: String(l["event"]), at: iso(l["created_at"]), detail: l["error"] ? String(l["error"]) : l["recipients"] !== undefined ? `${l["recipients"]} recipients` : "" })) };
}

export async function getSettings(db: Db, actor: number) { ownerCheck(actor); return loadNotificationSettings(db); }
export async function saveSettings(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const v = settingsSchema.parse(mergeSettings((body as { settings?: unknown } | null)?.settings ?? body));
  const now = new Date();
  await db.collection("notification_settings").updateOne({ key: "global" }, { $set: { values: v, updated_by: actor, updated_at: now }, $setOnInsert: { key: "global", created_at: now } }, { upsert: true });
  await audit(db, actor, "settings", {});
  return v;
}
export async function listTemplates(db: Db, actor: number): Promise<AutoTemplate[]> {
  ownerCheck(actor);
  const rows = await db.collection("notification_templates").find({}).toArray(); const by = new Map(rows.map(r => [String(r["event"]), r]));
  return AUTO_EVENT_KEYS.map(e => { const def = AUTO_EVENTS[e]!; const r = by.get(e); return { event: e, label: def.label, title: r?.["title"] ?? def.title, message: r?.["message"] ?? def.message, active: r?.["active"] ?? true, custom: !!r }; });
}
export async function saveTemplate(db: Db, actor: number, body: unknown) {
  ownerCheck(actor);
  const t = templateSchema.parse(body); const now = new Date();
  await db.collection("notification_templates").updateOne({ event: t.event }, { $set: { ...t, updated_at: now, updated_by: actor }, $setOnInsert: { created_at: now } }, { upsert: true });
  await audit(db, actor, "template", { event: t.event });
  return listTemplates(db, actor);
}
export async function resetTemplate(db: Db, actor: number, event: string) { ownerCheck(actor); await db.collection("notification_templates").deleteOne({ event }); return listTemplates(db, actor); }

export async function uploadNotificationImage(db: Db, actor: number, request: Request) {
  ownerCheck(actor);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_IMAGE + 1024 * 1024) throw new HttpError(413, "Image must be 5 MB or smaller");
  const form = await request.formData(); const file = form.get("file");
  if (!(file instanceof File) || !file.size || file.size > MAX_IMAGE) throw new HttpError(400, "Choose an image up to 5 MB");
  const bytes = new Uint8Array(await file.arrayBuffer()); const info = imageInfo(bytes);
  if (!info || info.mime !== file.type) throw new HttpError(400, "Use a valid PNG, JPEG or WebP image");
  if (info.width > 4096 || info.height > 4096 || info.width < 16 || info.height < 16) throw new HttpError(400, "Image must be between 16 and 4096 pixels");
  const stream = new GridFSBucket(db, { bucketName: BUCKET }).openUploadStream(file.name.replace(/[\x00-\x1f/\\"]/g, "_").slice(0, 120) || "image", { metadata: { owner_id: actor, mime: info.mime } });
  try { await new Promise<void>((res, rej) => { stream.on("finish", () => res()); stream.on("error", rej); stream.end(bytes); }); } catch { await stream.abort().catch(() => {}); throw new HttpError(503, "Image upload failed"); }
  return { id: String(stream.id), width: info.width, height: info.height };
}
/** Images are visible to the Owner, or to a user who received a notification that uses them. */
export async function notificationImage(db: Db, viewer: number, isOwner: boolean, id: string) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new HttpError(404, "Image not found");
  if (!isOwner && !(await db.collection(R).findOne({ user_id: viewer, media_reference: id, deleted: false }))) throw new HttpError(404, "Image not found");
  const f = await db.collection(`${BUCKET}.files`).findOne({ _id: new ObjectId(id) }); if (!f) throw new HttpError(404, "Image not found");
  const parts: Uint8Array[] = []; for await (const p of new GridFSBucket(db, { bucketName: BUCKET }).openDownloadStream(new ObjectId(id))) parts.push(new Uint8Array(p));
  const mime = String(f["metadata"]?.mime ?? "image/png");
  return new Response(new Blob(parts as BlobPart[], { type: mime }), { headers: { "content-type": mime, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
}

// ---------- user side (always scoped to the signed-in user) ----------
const visible = (uid: number, now: Date) => ({ user_id: uid, deleted: false });
function userDto(r: Document, now: Date): UserNotification {
  const b = r["button_data"] as { text: string; url: string } | null; const exp = r["expires_at"] as Date | null;
  return { id: String(r["_id"]), title: r["title"], message: r["message"], description: r["description"] ?? "", type: r["notification_type"] as NotificationType, priority: r["priority"], image: r["media_reference"] ? `/api/me/notifications/media/${r["media_reference"]}` : null, button: b, isRead: !!r["is_read"], createdAt: iso(r["created_at"]) ?? "", expiresAt: iso(exp), expired: !!exp && exp.getTime() <= now.getTime() };
}
export async function userNotifications(db: Db, uid: number, query: Record<string, string>) {
  const now = new Date(); const view = query["view"] ?? "all";
  const filter: Document = { ...visible(uid, now) };
  if (view !== "history") filter["$or"] = [{ expires_at: null }, { expires_at: { $gt: now } }];
  if (view === "unread") filter["is_read"] = false;
  if (view === "read") filter["is_read"] = true;
  if (query["type"] && query["type"] !== "All") filter["notification_type"] = query["type"];
  const q = (query["q"] ?? "").trim().slice(0, 100); if (q) { const re = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" }; filter["$and"] = [{ $or: [{ title: re }, { message: re }] }]; }
  const [rows, unread] = await Promise.all([db.collection(R).find(filter).sort({ created_at: -1 }).limit(200).toArray(), unreadCount(db, uid)]);
  return { items: rows.map(r => userDto(r, now)), unread };
}
export async function unreadCount(db: Db, uid: number) { const now = new Date(); return db.collection(R).countDocuments({ ...visible(uid, now), is_read: false, $or: [{ expires_at: null }, { expires_at: { $gt: now } }] }); }
const readBody = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(200) })]);
export async function markRead(db: Db, uid: number, body: unknown) {
  const b = readBody.parse(body); const now = new Date();
  const filter: Document = { user_id: uid, deleted: false, is_read: false, ...("ids" in b ? { _id: { $in: b.ids.map(i => new ObjectId(i)) } } : {}) };
  const r = await db.collection(R).updateMany(filter, { $set: { is_read: true, read_at: now, updated_at: now } });
  return { updated: r.modifiedCount, unread: await unreadCount(db, uid) };
}
export async function deleteUserNotification(db: Db, uid: number, id: string) {
  const r = await db.collection(R).updateOne({ _id: oid(id), user_id: uid, deleted: false }, { $set: { deleted: true, updated_at: new Date() } });
  if (!r.matchedCount) throw new HttpError(404, "Notification not found");
  await db.collection(Q).updateMany({ recipient_id: id, status: { $in: ["pending", "retry"] } }, { $set: { status: "skipped", error: "Deleted by user" } });
  return { deleted: id, unread: await unreadCount(db, uid) };
}
export async function getPrefs(db: Db, uid: number) { const u = await db.collection("users").findOne({ telegram_id: uid }, { projection: { notification_prefs: 1 } }); const p = (u?.["notification_prefs"] ?? {}) as { telegram?: boolean; types?: Record<string, boolean> }; return { telegram: p.telegram !== false, types: p.types ?? {} }; }
export async function savePrefs(db: Db, uid: number, body: unknown) { const p = prefsSchema.parse(body); await db.collection("users").updateOne({ telegram_id: uid }, { $set: { notification_prefs: p, updated_at: new Date() } }); return p; }
