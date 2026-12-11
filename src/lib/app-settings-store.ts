import { useSyncExternalStore } from "react";
import { z } from "zod";

// Shared App Settings shape. MongoDB (five section collections) is the source of truth; this store mirrors
// the public configuration for the Mini App and refreshes from /api/public/app-config.
export const featureLabels = { groups: "Groups Manager", accounts: "Multi Accounts", scheduler: "Scheduler", forwarding: "Forwarding", analytics: "Analytics & Reports", wallet: "Wallet & Payments", referrals: "Referral & Rewards", notifications: "Notifications Center", support: "Support / Help", plans: "Plans & Subscription", broadcasts: "Broadcast Features", templates: "Message Templates", media: "Media Forwarding" };
export type FeatureKey = keyof typeof featureLabels;
export const routeFeatures: Record<string, FeatureKey> = { "/groups": "groups", "/accounts": "accounts", "/schedule": "scheduler", "/settings": "forwarding", "/analytics": "analytics", "/wallet": "wallet", "/referrals": "referrals", "/notifications": "notifications", "/support": "support", "/plans": "plans" };
export const mediaTypes = ["photo", "video", "document", "audio", "animation"] as const;
export const dateFormats = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD MMM YYYY"] as const;
const link = z.string().max(2048).refine(value => { if (!value) return true; try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } }, "Use a valid HTTPS link without credentials");
const when = z.string().max(40).refine(v => !v || !Number.isNaN(Date.parse(v)), "Use a valid date and time");
const featuresSchema = z.object(Object.fromEntries(Object.keys(featureLabels).map(k => [k, z.boolean()])) as Record<FeatureKey, z.ZodBoolean>);
/** Public Telegram username from a t.me link, needed to verify membership with the Bot API. */
export function publicChatFromLink(value: string): string | null { try { const u = new URL(value); if (u.hostname !== "t.me" && u.hostname !== "telegram.me") return null; const name = u.pathname.split("/").filter(Boolean)[0] ?? ""; return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name) ? `@${name}` : null; } catch { return null; } }
export const settingsSchema = z.object({
  name: z.string().trim().min(1).max(60), description: z.string().trim().min(1).max(300), logoUrl: link,
  botUsername: z.string().regex(/^@[A-Za-z0-9_]{5,32}$/, "Use a valid @bot_username"), miniAppUrl: link,
  supportUsername: z.string().refine(v => !v || /^@[A-Za-z0-9_]{5,32}$/.test(v), "Use a valid @support_username"), supportLink: link, contactInfo: z.string().trim().max(300), channelLink: link, groupLink: link,
  language: z.enum(["en", "hi"]), defaultPlan: z.string().min(1).max(100), timezone: z.string().max(100).refine(value => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }, "Choose a valid timezone"), dateFormat: z.enum(dateFormats),
  features: featuresSchema,
  registration: z.boolean(), telegramLogin: z.boolean(), requireVerified: z.boolean(), welcomeMessage: z.boolean(), referralRegistration: z.boolean(), accountCreation: z.boolean(), groupCreation: z.boolean(),
  maxAccounts: z.number().int().min(0).max(1000000), maxGroups: z.number().int().min(0).max(100000000), dailyForwards: z.number().int().min(0).max(100000000), monthlyForwards: z.number().int().min(0).max(1000000000),
  maxScheduledTasks: z.number().int().min(0).max(100000), maxMessageLength: z.number().int().min(1).max(4096), allowedMedia: z.array(z.enum(mediaTypes)).max(mediaTypes.length).refine(v => new Set(v).size === v.length, "Duplicate media types"),
  maxUploadMb: z.number().int().min(1).max(20), accountDailyLimit: z.number().int().min(0).max(100000), delaySeconds: z.number().min(1).max(86400),
  forceJoin: z.boolean(), forceChannel: link, forceGroup: link,
  maintenance: z.boolean(), maintenanceMessage: z.string().trim().min(1).max(1000), maintenanceStart: when, maintenanceEnd: when, systemNotifications: z.boolean(),
}).superRefine((s, ctx) => {
  if (s.forceJoin && !s.forceChannel && !s.forceGroup) ctx.addIssue({ code: "custom", path: ["forceJoin"], message: "Force Join needs a channel or group HTTPS link" });
  for (const key of ["forceChannel", "forceGroup"] as const) if (s.forceJoin && s[key] && !publicChatFromLink(s[key])) ctx.addIssue({ code: "custom", path: [key], message: "Force Join needs a public https://t.me/username link so membership can be verified" });
  if (s.maintenanceStart && s.maintenanceEnd && Date.parse(s.maintenanceEnd) <= Date.parse(s.maintenanceStart)) ctx.addIssue({ code: "custom", path: ["maintenanceEnd"], message: "Maintenance end must be after the start" });
});
export type AppSettings = z.infer<typeof settingsSchema>;
export const defaultSettings: AppSettings = { name: "Yonic Forward Pro", description: "Telegram Mass Forward System", logoUrl: "", botUsername: "@AdsFarming_bot", miniAppUrl: "", supportUsername: "@AdsFarming_bot", supportLink: "https://t.me/AdsFarming_bot", contactInfo: "", channelLink: "", groupLink: "", language: "en", defaultPlan: "free", timezone: "Asia/Kolkata", dateFormat: "DD/MM/YYYY",
  features: { groups: true, accounts: true, scheduler: true, forwarding: true, analytics: true, wallet: true, referrals: true, notifications: true, support: true, plans: true, broadcasts: true, templates: true, media: true },
  registration: true, telegramLogin: true, requireVerified: false, welcomeMessage: true, referralRegistration: true, accountCreation: true, groupCreation: true,
  maxAccounts: 50, maxGroups: 12840, dailyForwards: 1000, monthlyForwards: 30000, maxScheduledTasks: 20, maxMessageLength: 4096, allowedMedia: [...mediaTypes], maxUploadMb: 20, accountDailyLimit: 500, delaySeconds: 5,
  forceJoin: false, forceChannel: "", forceGroup: "", maintenance: false, maintenanceMessage: "We are currently updating the app. Please try again later.", maintenanceStart: "", maintenanceEnd: "", systemNotifications: true };

/** Each section is stored in its own MongoDB collection. */
export const settingsSections = {
  general: { collection: "app_settings", keys: ["name", "description", "logoUrl", "botUsername", "miniAppUrl", "supportUsername", "supportLink", "contactInfo", "channelLink", "groupLink", "language", "timezone", "dateFormat", "defaultPlan", "systemNotifications"] },
  registration: { collection: "registration_settings", keys: ["registration", "telegramLogin", "requireVerified", "welcomeMessage", "referralRegistration", "accountCreation", "groupCreation", "forceJoin", "forceChannel", "forceGroup"] },
  limits: { collection: "system_limits", keys: ["maxAccounts", "maxGroups", "dailyForwards", "monthlyForwards", "maxScheduledTasks", "maxMessageLength", "allowedMedia", "maxUploadMb", "accountDailyLimit", "delaySeconds"] },
  features: { collection: "feature_flags", keys: ["features"] },
  maintenance: { collection: "maintenance_settings", keys: ["maintenance", "maintenanceMessage", "maintenanceStart", "maintenanceEnd"] },
} as const satisfies Record<string, { collection: string; keys: readonly (keyof AppSettings)[] }>;
export type SettingsSection = keyof typeof settingsSections;
export const sectionNames = Object.keys(settingsSections) as SettingsSection[];
export function pickSection(s: Partial<AppSettings>, section: SettingsSection): Record<string, unknown> { const out: Record<string, unknown> = {}; for (const k of settingsSections[section].keys) if (k in s) out[k] = s[k]; return out; }
/** Merge stored section values over defaults; a stored section that no longer validates falls back to defaults for that section only. */
export function mergeSections(stored: Partial<Record<SettingsSection, Record<string, unknown> | null | undefined>>): AppSettings {
  let merged: AppSettings = structuredClone(defaultSettings);
  for (const section of sectionNames) {
    const values = stored[section]; if (!values) continue;
    const candidate = { ...merged, ...pickSection(values as Partial<AppSettings>, section) };
    if (section === "features") candidate.features = { ...defaultSettings.features, ...(values["features"] as Partial<AppSettings["features"]> | undefined) };
    if (settingsSchema.safeParse(candidate).success) merged = candidate as AppSettings;
  }
  return merged;
}

/** Maintenance applies when switched on and the current time is inside the optional start/end window. */
export function isMaintenanceActive(s: Pick<AppSettings, "maintenance" | "maintenanceStart" | "maintenanceEnd">, now = Date.now()) {
  if (!s.maintenance) return false;
  if (s.maintenanceStart && now < Date.parse(s.maintenanceStart)) return false;
  if (s.maintenanceEnd && now >= Date.parse(s.maintenanceEnd)) return false;
  return true;
}

let settings = defaultSettings; let ownerPreview = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function useAppSettings() { return useSyncExternalStore(subscribe, () => settings, () => defaultSettings); }
export function useOwnerPreview() { return useSyncExternalStore(subscribe, () => ownerPreview, () => false); }
export function setOwnerPreview(on: boolean) { if (ownerPreview !== on) { ownerPreview = on; emit(); } }
export function getAppSettings() { return settings; }
/** Apply configuration loaded from the server. */
export function hydrateAppSettings(values: unknown) { const parsed = settingsSchema.safeParse(values); if (parsed.success && JSON.stringify(parsed.data) !== JSON.stringify(settings)) { settings = parsed.data; emit(); } }
export function saveAppSettings(input: AppSettings, activePlanIds: string[]) { const next = settingsSchema.parse(input); if (!activePlanIds.includes(next.defaultPlan)) throw new Error("Default plan must be an active plan"); settings = next; emit(); }
export function resetAppSettingsStore() { settings = defaultSettings; ownerPreview = false; emit(); }
export function isAdminPath(path: string) { return path === "/users" || path === "/admin" || path.startsWith("/admin/"); }
export function blockedReason(path: string, s: AppSettings, now = Date.now()): "maintenance" | "feature" | null { if (isAdminPath(path)) return null; if (isMaintenanceActive(s, now)) return "maintenance"; if (path === "/notifications" && !s.systemNotifications) return "feature"; const feature = routeFeatures[path]; return feature && !s.features[feature] ? "feature" : null; }
export function effectiveLimits(s: AppSettings, plan: { accounts: number; groups: number; daily: number; monthly?: number }) { return { accounts: Math.min(s.maxAccounts, plan.accounts), groups: Math.min(s.maxGroups, plan.groups), daily: Math.min(s.dailyForwards, plan.daily), monthly: Math.min(s.monthlyForwards, plan.monthly ?? Infinity) }; }
export function canCreateAccount(s: AppSettings, count: number) { return s.features.accounts && s.accountCreation && count < s.maxAccounts && !isMaintenanceActive(s); }
export function canCreateGroup(s: AppSettings, count: number) { return s.features.groups && s.groupCreation && count < s.maxGroups && !isMaintenanceActive(s); }
export function safeForwardDelay(s: AppSettings, apiIntervalMs: number, floodWaitUntilMs: number, nowMs: number) { return Math.max(s.delaySeconds * 1000, apiIntervalMs, floodWaitUntilMs - nowMs, 0); }
