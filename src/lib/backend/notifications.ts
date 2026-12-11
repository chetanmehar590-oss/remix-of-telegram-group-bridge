// Notification validation shared by Owner panel, Mini App and MongoDB layer (browser-safe).
import { z } from "zod";
import { AUDIENCES, AUTO_EVENTS, AUTO_EVENT_KEYS, NOTIFICATION_TYPES, PRIORITIES, REPEATS } from "../../../worker/notification-constants.mjs";
export { AUDIENCES, AUTO_EVENTS, AUTO_EVENT_KEYS, NOTIFICATION_TYPES, PRIORITIES, REPEATS };
export type NotificationType = "General" | "Important" | "Maintenance" | "Feature" | "Subscription" | "Payment" | "Referral" | "Forwarding" | "Account" | "Support" | "Custom";
export const typeLabels: Record<NotificationType, string> = { General: "General Notification", Important: "Important Announcement", Maintenance: "Maintenance Alert", Feature: "New Feature Announcement", Subscription: "Subscription Notification", Payment: "Payment Notification", Referral: "Referral Notification", Forwarding: "Forwarding Notification", Account: "Account Notification", Support: "Support Notification", Custom: "Custom Notification" };
const enumOf = <T extends string>(v: readonly string[]) => z.enum(v as [T, ...T[]]);
const httpsUrl = z.string().trim().max(2048).refine(v => { if (!v) return true; try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } }, "Button URL must be a valid https:// link");
const isoOrEmpty = z.string().max(40).refine(v => !v || Number.isFinite(Date.parse(v)), "Use a valid date and time");
const localDateTime = z.string().max(20).refine(v => !v || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v), "Use a valid date and time");
const timezone = z.string().max(64).refine(v => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }, "Choose a valid timezone");

export const notificationDraftSchema = z.object({
  title: z.string().trim().min(1, "Enter a title").max(120),
  message: z.string().trim().min(1, "Enter a message").max(4096),
  description: z.string().trim().max(2000).default(""),
  imageRef: z.string().refine(v => v === "" || /^[a-f0-9]{24}$/.test(v), "Upload the image instead of linking it").default(""),
  buttonText: z.string().trim().max(40).default(""), buttonUrl: httpsUrl.default(""),
  type: enumOf<NotificationType>(NOTIFICATION_TYPES), priority: enumOf<string>(PRIORITIES),
  expiresAt: isoOrEmpty.default(""),
  audience: enumOf<string>(AUDIENCES), selectedIds: z.array(z.number().int().positive().max(1e15)).max(5000).default([]),
  channel: z.enum(["In-App", "Both"]).default("In-App"),
  sendMode: z.enum(["now", "schedule"]).default("now"), scheduleLocal: localDateTime.default(""), timezone: timezone.default("UTC"),
  repeat: enumOf<string>(REPEATS).default("None"),
}).superRefine((d, ctx) => {
  if (!!d.buttonText !== !!d.buttonUrl) ctx.addIssue({ code: "custom", path: ["buttonUrl"], message: "Button needs both text and an https:// URL" });
  if (d.audience === "Selected Users" && !d.selectedIds.length) ctx.addIssue({ code: "custom", path: ["selectedIds"], message: "Select at least one user" });
  if (d.sendMode === "schedule" && !d.scheduleLocal) ctx.addIssue({ code: "custom", path: ["scheduleLocal"], message: "Choose the date and time" });
  if (d.repeat !== "None" && d.sendMode !== "schedule") ctx.addIssue({ code: "custom", path: ["repeat"], message: "Recurring notifications need a schedule start" });
});
export type NotificationDraft = z.input<typeof notificationDraftSchema>;
export type NotificationInput = z.output<typeof notificationDraftSchema>;
export const blankDraft = (): NotificationInput => ({ title: "", message: "", description: "", imageRef: "", buttonText: "", buttonUrl: "", type: "General", priority: "Normal", expiresAt: "", audience: "All Eligible Users", selectedIds: [], channel: "In-App", sendMode: "now", scheduleLocal: "", timezone: "UTC", repeat: "None" });

export const settingsSchema = z.object({
  enabled: z.boolean(), automatic: z.boolean(), telegramForAuto: z.boolean(), announcementsTelegram: z.boolean(), allowUserPreferences: z.boolean(),
  defaultPriority: enumOf<string>(PRIORITIES), expiryDays: z.number().int().min(1).max(365), expiringSoonDays: z.number().int().min(1).max(30),
  maxScheduled: z.number().int().min(0).max(1000), maxRecurring: z.number().int().min(0).max(100),
  types: z.record(z.string(), z.boolean()), events: z.record(z.string(), z.boolean()),
}).strict();
export type NotificationSettings = z.infer<typeof settingsSchema>;
export const templateSchema = z.object({ event: z.string().refine(v => AUTO_EVENT_KEYS.includes(v), "Unknown event"), title: z.string().trim().min(1).max(120), message: z.string().trim().min(1).max(4096), active: z.boolean() });
export type AutoTemplate = z.infer<typeof templateSchema> & { label: string; custom: boolean };
export const prefsSchema = z.object({ telegram: z.boolean(), types: z.record(z.string(), z.boolean()) }).strict();
export type NotificationPrefs = z.infer<typeof prefsSchema>;
export const actionSchema = z.object({ action: z.enum(["send", "pause", "resume", "cancel", "retry"]), revision: z.number().int().min(1) });

export type NotificationStatus = "Draft" | "Queued" | "Scheduled" | "Running" | "Paused" | "Sent" | "Cancelled";
export type OwnerNotification = NotificationInput & { id: string; status: NotificationStatus; revision: number; source: string; event: string | null; occurrence: number; nextRunAt: string | null; sentAt: string | null; createdAt: string; updatedAt: string; recipients: number; read: number; telegram: { sent: number; failed: number; pending: number; unknown: number } };
export type OwnerStats = { total: number; sent: number; pending: number; failed: number; scheduled: number; read: number; unread: number; today: number };
export type UserNotification = { id: string; title: string; message: string; description: string; type: NotificationType; priority: string; image: string | null; button: { text: string; url: string } | null; isRead: boolean; createdAt: string; expiresAt: string | null; expired: boolean };
/** Mini App category for each notification type (keeps the existing category navigation). */
export const typeCategory: Record<NotificationType, "Announcements" | "Offers & Promotions" | "Plan Updates" | "System Updates" | "Security Alerts" | "General Information"> = { General: "General Information", Important: "Announcements", Feature: "Announcements", Custom: "Announcements", Maintenance: "System Updates", Forwarding: "System Updates", Subscription: "Plan Updates", Payment: "Plan Updates", Referral: "Offers & Promotions", Account: "Security Alerts", Support: "General Information" };
