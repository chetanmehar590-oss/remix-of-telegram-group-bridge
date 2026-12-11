import { ObjectId, type Db, type Filter, type Document } from "mongodb";
import { allCollections, crudCollections, listQuery, schemas, searchFields, type CollectionName } from "./schemas";
import { HttpError } from "./http.server";

export function readableCollection(name: string | undefined): string {
  if (name === 'telegram_accounts' || name === 'telegram_account_jobs') throw new HttpError(403, 'Use protected account APIs');
  if (!name || !(allCollections as readonly string[]).includes(name)) throw new HttpError(404, "Unknown collection");
  return name;
}
export function writableCollection(name: string | undefined): CollectionName {
  if (name === "support_tickets" || name === "faqs" || name === "templates") throw new HttpError(403, "Use validated Support and Content APIs");
  if (name?.startsWith('broadcast') || name === 'message_templates') throw new HttpError(403, 'Use protected broadcast APIs');
  if (name === 'scheduled_tasks' || name === 'forwarding_settings' || name === 'forwarding_queue' || name === 'forwarding_logs') throw new HttpError(403, 'Use validated forwarding and scheduler APIs');
  if (name === 'app_settings' || name === 'feature_flags' || name === 'system_limits' || name === 'registration_settings' || name === 'maintenance_settings') throw new HttpError(403, 'Use validated App Settings APIs');
  if (name === 'forwarding_tasks') throw new HttpError(403, 'Forwarding tasks require validated account and group authorization');
  if (!name || !(crudCollections as string[]).includes(name)) throw new HttpError(403, "This collection cannot be edited directly");
  return name as CollectionName;
}
export function oid(id: string | undefined): ObjectId {
  if (!id || !ObjectId.isValid(id)) throw new HttpError(400, "Invalid id");
  return new ObjectId(id);
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function listDocs(db: Db, name: string, url: URL) {
  const { page, limit, q } = listQuery.parse(Object.fromEntries(url.searchParams));
  const filter: Filter<Document> = {};
  const fields = searchFields[name] ?? [];
  if (q && fields.length) {
    const re = new RegExp(escapeRe(q), "i");
    const or: Filter<Document>[] = fields.map((f) => ({ [f]: re }));
    if (/^\d+$/.test(q)) or.push({ telegramId: Number(q) });
    filter["$or"] = or;
  }
  const status = url.searchParams.get("status");
  if (status && /^[a-z_]{2,20}$/.test(status)) filter["status"] = status;
  const col = db.collection(name);
  const [items, total] = await Promise.all([
    col.find(filter).sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    col.countDocuments(filter),
  ]);
  return { items, total, page, limit, pages: Math.ceil(total / limit) };
}

export function validateCreate(name: CollectionName, input: unknown) {
  return schemas[name].parse(input) as Record<string, unknown>;
}
/** Partial update: only keys the caller sent are kept, so defaults never overwrite stored values. */
export function validatePatch(name: CollectionName, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "Body must be an object");
  const sent = Object.keys(input);
  if (!sent.length) throw new HttpError(400, "Nothing to update");
  const parsed = (schemas[name] as unknown as { partial: () => { parse: (v: unknown) => Record<string, unknown> } }).partial().parse(input);
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.includes(k)));
}
