// App Settings persistence and enforcement. Five MongoDB section collections; every user API checks
// maintenance, feature flags and force-join here so disabled features stop working server-side.
import { queueSystemNotification } from "../../../worker/notification-core.mjs";
import type { Db } from "mongodb";
import { z } from "zod";
import { HttpError, getSession } from "./http.server";
import { defaultSettings, isMaintenanceActive, mergeSections, pickSection, publicChatFromLink, sectionNames, settingsSchema, settingsSections, type AppSettings, type FeatureKey, type SettingsSection } from "../app-settings-store";
import { withDb } from "./mongo.server";
import { requireAuthorizedUser } from "./authorization.server";

type Actor = { tgId: number; isOwner: boolean };
type Meta = { updated_by: number | null; created_at: string | null; updated_at: string | null };

export async function loadSettingsWithMeta(db: Db) {
  const docs = await Promise.all(sectionNames.map(s => db.collection(settingsSections[s].collection).findOne({ key: "global" })));
  const stored: Partial<Record<SettingsSection, Record<string, unknown>>> = {}; const meta = {} as Record<SettingsSection, Meta>;
  sectionNames.forEach((s, i) => { const d = docs[i]; if (d?.["values"]) stored[s] = d["values"] as Record<string, unknown>;
    meta[s] = { updated_by: typeof d?.["updated_by"] === "number" ? d["updated_by"] : null, created_at: d?.["created_at"] ? new Date(d["created_at"]).toISOString() : null, updated_at: d?.["updated_at"] ? new Date(d["updated_at"]).toISOString() : null }; });
  return { settings: mergeSections(stored), meta };
}
export async function loadSettings(db: Db): Promise<AppSettings> { return (await loadSettingsWithMeta(db)).settings; }

/** Public fields only: no audit metadata or user data. Limits are public plan information. */
export function publicConfig(s: AppSettings) { return { ...s, maintenanceActive: isMaintenanceActive(s) }; }

const sectionBody = z.object({ values: z.record(z.string(), z.unknown()) }).strict();
const fullBody = z.object({ settings: z.record(z.string(), z.unknown()) }).strict();

/** Validate the complete next configuration, then write only the changed sections in one Atlas transaction with an audit entry. */
export async function saveSettings(db: Db, actor: Actor, patch: Partial<AppSettings>, sections: SettingsSection[]) {
  if (!actor.isOwner) throw new HttpError(403, "Owner only");
  const current = await loadSettings(db);
  const next = settingsSchema.parse({ ...current, ...Object.fromEntries(sections.flatMap(s => Object.entries(pickSection(patch, s)))) });
  if (sections.includes("general")) { const plan = await db.collection("plans").findOne({ code: next.defaultPlan, active: true }); if (!plan) throw new HttpError(400, "Default plan must be an active plan"); }
  const changed = sections.filter(s => JSON.stringify(pickSection(next, s)) !== JSON.stringify(pickSection(current, s)));
  if (!changed.length) return { settings: next, changed };
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      for (const s of changed) await db.collection(settingsSections[s].collection).updateOne({ key: "global" }, { $set: { values: pickSection(next, s), updated_by: actor.tgId, updated_at: now }, $setOnInsert: { key: "global", created_at: now } }, { upsert: true, session });
      await db.collection("activity_logs").insertOne({ telegramId: actor.tgId, action: "app_settings:update", meta: { sections: changed }, createdAt: now }, { session });
    });
  } finally { await session.endSession(); }
  if (changed.includes("maintenance")) await maintenanceNotifications(db, current, next).catch(e => console.error("maintenance notification failed:", e instanceof Error ? e.message : e));
  return { settings: next, changed };
}
export const parseFull = (input: unknown) => fullBody.parse(input).settings as Partial<AppSettings>;
export const parseSection = (input: unknown) => sectionBody.parse(input).values as Partial<AppSettings>;
const maintenanceBody = z.object({ action: z.enum(["enable", "disable"]), message: z.string().optional(), start: z.string().optional(), end: z.string().optional() }).strict();
export async function setMaintenance(db: Db, actor: Actor, input: unknown) {
  const m = maintenanceBody.parse(input);
  const patch: Partial<AppSettings> = m.action === "disable" ? { maintenance: false } : { maintenance: true, ...(m.message !== undefined ? { maintenanceMessage: m.message } : {}), ...(m.start !== undefined ? { maintenanceStart: m.start } : {}), ...(m.end !== undefined ? { maintenanceEnd: m.end } : {}) };
  return saveSettings(db, actor, patch, ["maintenance"]);
}

async function verifyForceJoin(db: Db, s: AppSettings, tgId: number, user: Record<string, unknown> | null) {
  const chats = [s.forceChannel, s.forceGroup].filter(Boolean).map(publicChatFromLink).filter((c): c is string => !!c);
  if (!chats.length) return;
  const key = chats.join(","); const checked = user?.["force_join_checked_at"];
  if (user?.["force_join_key"] === key && checked && Date.now() - new Date(checked as string).getTime() < 10 * 60_000) return;
  const token = process.env["TELEGRAM_BOT_TOKEN"];
  if (!token) throw new HttpError(503, "Force Join is on but membership cannot be verified (TELEGRAM_BOT_TOKEN missing)");
  for (const chat of chats) {
    const r = await fetch(`https://api.telegram.org/bot${token}/getChatMember`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, user_id: tgId }), signal: AbortSignal.timeout(8000) }).then(x => x.json() as Promise<{ ok: boolean; result?: { status: string; is_member?: boolean } }>).catch(() => null);
    if (!r?.ok) throw new HttpError(503, `Could not verify membership of ${chat}; the bot must be an admin there`);
    const st = r.result?.status; const member = st === "creator" || st === "administrator" || st === "member" || (st === "restricted" && r.result?.is_member === true);
    if (!member) throw new HttpError(403, `Join ${chat} to continue`, { code: "force_join", chat });
  }
  await db.collection("users").updateOne({ telegram_id: tgId }, { $set: { force_join_key: key, force_join_checked_at: new Date() } });
}

/** Server-side gate for user APIs. The Owner is never gated. */
export async function enforceAccess(db: Db, actor: Actor, feature?: FeatureKey | FeatureKey[]) {
  if (actor.isOwner) return loadSettings(db);
  const s = await loadSettings(db);
  if (isMaintenanceActive(s)) throw new HttpError(503, s.maintenanceMessage, { code: "maintenance" });
  for (const f of feature === undefined ? [] : Array.isArray(feature) ? feature : [feature]) if (!s.features[f]) throw new HttpError(403, "This feature has been disabled by the Owner", { code: "feature_disabled", feature: f });
  if (s.forceJoin) await verifyForceJoin(db, s, actor.tgId, await db.collection("users").findOne({ telegram_id: actor.tgId }));
  return s;
}

/** withDb plus the settings gate, for /api/me routes. */
export async function withGatedDb<T>(request: Request, feature: FeatureKey | FeatureKey[] | undefined, fn: (db: Db) => Promise<T>): Promise<T> {
  const session = await getSession(request);
  if (!session) throw new HttpError(401, "Sign in required");
  return withDb(async db => {
    await enforceAccess(db, { tgId: session.tgId, isOwner: session.isOwner }, feature);
    const protectedFeatures: FeatureKey[] = ["accounts", "groups", "forwarding", "scheduler"];
    if (!session.isOwner && feature && (Array.isArray(feature) ? feature : [feature]).some(f => protectedFeatures.includes(f))) await requireAuthorizedUser(db, session);
    return fn(db);
  });
}

/** Registration rules applied at Telegram sign-in. */
export function registrationDecision(s: AppSettings, input: { isOwner: boolean; exists: boolean; username?: string | null | undefined }): string | null {
  if (input.isOwner) return null;
  if (isMaintenanceActive(s) && !input.exists) return "New registrations are paused during maintenance";
  if (!s.telegramLogin) return "Telegram login is disabled by the Owner";
  if (!input.exists && !s.registration) return "New registrations are closed";
  if (!input.exists && s.requireVerified && !input.username) return "A Telegram username is required to register";
  return null;
}

/** Task-level limits for non-Owner forwarding tasks. */
export function forwardingTaskDecision(s: AppSettings, task: { runAt?: string | undefined; automatic: boolean; message: string; messageType: string; media: boolean }, scheduledCount: number): string | null {
  if ((task.runAt || task.automatic) && !s.features.scheduler) return "The Scheduler has been disabled by the Owner";
  if (task.runAt && Date.parse(task.runAt) > Date.now() && scheduledCount >= s.maxScheduledTasks) return "Maximum scheduled tasks reached";
  if (task.messageType === "Custom message" && task.message.length > s.maxMessageLength) return `Message is longer than ${s.maxMessageLength} characters`;
  if (task.media && (!s.features.media || s.allowedMedia.length === 0)) return "Media forwarding is disabled by the Owner";
  return null;
}
export { defaultSettings };

/** Maintenance notices are queued only for real maintenance state changes; superseded future notices are cancelled. */
export async function maintenanceNotifications(db: Db, before: AppSettings, after: AppSettings, now = new Date()) {
  await db.collection("notifications").updateMany({ source: "auto", event: { $in: ["maintenance_started", "maintenance_completed"] }, status: "Scheduled", next_run_at: { $gt: now } }, { $set: { status: "Cancelled", updated_at: now } });
  const at = (v: string) => { const t = Date.parse(v); return v && Number.isFinite(t) && t > now.getTime() ? new Date(t) : now; };
  if (after.maintenance) {
    const start = at(after.maintenanceStart);
    await queueSystemNotification(db, { event: "maintenance_started", key: `${start.toISOString()}:${after.maintenanceMessage}`, vars: { message: after.maintenanceMessage }, runAt: start, now });
    if (after.maintenanceEnd && Date.parse(after.maintenanceEnd) > start.getTime()) await queueSystemNotification(db, { event: "maintenance_completed", key: new Date(after.maintenanceEnd).toISOString(), runAt: at(after.maintenanceEnd), now });
  } else if (before.maintenance) await queueSystemNotification(db, { event: "maintenance_completed", key: `off:${now.toISOString()}`, runAt: now, now });
}
