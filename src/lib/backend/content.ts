// Content & Templates rules shared by the Owner panel, the Mini App and the server. Browser-safe: no database access.
import { z } from "zod";

export const contentKinds = ["Message Templates", "Button Templates", "App Text & Labels", "Banners & Media", "Static Pages"] as const;
export const builtInCategories = ["Welcome", "Start", "Help", "Payment", "Subscription", "Referral", "Forwarding", "Notification", "Support", "Maintenance", "Custom"] as const;
/** Placements that hold exactly one published item per language. */
export const singleSlots = ["Welcome", "Payment Success", "Payment Pending", "Plan Purchase", "Referral", "Forwarding", "App Subtitle", "Compose Label", "Forward Button"] as const;
/** Mini App pages that show every live published item for the placement, in display order. */
export const pageSlots = ["Dashboard", "Help Center", "Subscription Page", "Payment Page", "Referral Page", "Forwarding Page", "Notification Center", "Support Page", "Maintenance"] as const;
export const contentSlots = ["Library", ...singleSlots, ...pageSlots] as const;
export type ContentSlot = typeof contentSlots[number];
export type ContentKind = typeof contentKinds[number];

export const variableKeys = ["user_name", "username", "plan_name", "amount", "app_name", "referral_code", "support_link"] as const;
export type Variable = typeof variableKeys[number];
/** Shown only in Owner previews; the Mini App substitutes real values or leaves the variable blank. */
export const variableValues: Record<Variable, string> = { user_name: "Chetan", username: "@chetanmehar", plan_name: "Pro", amount: "₹499", app_name: "Yonic Forward Pro", referral_code: "CHETAN123", support_link: "https://t.me/AdsFarming_bot" };
export function renderVariables(text: string, values: Partial<Record<Variable, string>> = {}, samples = false) {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match: string, key: string) => {
    if (!(variableKeys as readonly string[]).includes(key)) return match;
    const v = key as Variable;
    return values[v] ?? (samples ? variableValues[v] : "");
  });
}

export const isSafeHttps = (value: string) => { try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } };
const httpsUrl = z.string().trim().max(2048).refine(isSafeHttps, "Links must use HTTPS without embedded credentials");

/** Telegram-style formatting: **bold**, __italic__ and [label](https://link). Returns safe segments; never raw HTML. */
export type RichSegment = { text: string; bold?: boolean; italic?: boolean; href?: string };
export function parseRich(text: string): RichSegment[] {
  const out: RichSegment[] = []; const re = /\*\*(.+?)\*\*|__(.+?)__|\[([^\]\n]{1,200})\]\((https:\/\/[^\s)]+)\)/g; let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0; if (i > last) out.push({ text: text.slice(last, i) });
    if (m[1] !== undefined) out.push({ text: m[1], bold: true });
    else if (m[2] !== undefined) out.push({ text: m[2], italic: true });
    else if (m[3] !== undefined && m[4] && isSafeHttps(m[4])) out.push({ text: m[3], href: m[4] });
    else out.push({ text: m[0] });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export const mediaRules = {
  photo: ["image/jpeg", "image/png", "image/webp"],
  video: ["video/mp4"],
  document: ["application/pdf", "text/plain", "application/zip"],
} as const;
export type MediaType = keyof typeof mediaRules;
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
export const contentButtonSchema = z.object({ text: z.string().trim().min(1, "Button label is required").max(64), url: httpsUrl });
export const contentMediaSchema = z.object({
  type: z.enum(["photo", "video", "document"]),
  source: z.enum(["upload", "url"]),
  ref: z.string().trim().min(1).max(2048),
  name: z.string().trim().min(1).max(255),
  mime: z.string().max(100),
  size: z.number().int().min(0).max(MAX_MEDIA_BYTES),
  alt: z.string().trim().min(1, "Media description is required").max(200),
}).superRefine((m, ctx) => {
  if (m.source === "upload" && !/^[a-f0-9]{24}$/.test(m.ref)) ctx.addIssue({ code: "custom", path: ["ref"], message: "Invalid uploaded media reference" });
  if (m.source === "url" && !isSafeHttps(m.ref)) ctx.addIssue({ code: "custom", path: ["ref"], message: "Media links must use HTTPS" });
  if (m.source === "upload" && !(mediaRules[m.type] as readonly string[]).includes(m.mime)) ctx.addIssue({ code: "custom", path: ["mime"], message: `Unsupported ${m.type} format` });
});
const isoDate = z.string().datetime({ offset: true }).nullable();
export const contentCategorySchema = z.string().trim().min(1, "Category is required").max(40).regex(/^[\p{L}\p{N} &_-]+$/u, "Category may contain letters, numbers, spaces, & _ and -");

export const contentSchema = z.object({
  id: z.string().max(100).default(""),
  name: z.string().trim().min(1, "Name is required").max(100),
  kind: z.enum(contentKinds), category: contentCategorySchema.default("Custom"), slot: z.enum(contentSlots),
  title: z.string().trim().max(120).default(""), text: z.string().max(4096),
  buttons: z.array(contentButtonSchema).max(8), media: contentMediaSchema.nullable(), active: z.boolean(),
  language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/, "Use a language code such as en or hi").default("en"),
  order: z.number().int().min(0).max(9999).default(0),
  startAt: isoDate.default(null), expiresAt: isoDate.default(null),
}).superRefine((data, ctx) => {
  if (["Message Templates", "App Text & Labels", "Static Pages"].includes(data.kind) && !data.text.trim()) ctx.addIssue({ code: "custom", path: ["text"], message: "Content text is required" });
  if (data.kind === "Button Templates" && !data.buttons.length) ctx.addIssue({ code: "custom", path: ["buttons"], message: "Add at least one inline button" });
  if (data.kind === "Banners & Media" && !data.media) ctx.addIssue({ code: "custom", path: ["media"], message: "Choose a photo, video or document" });
  if (data.kind === "App Text & Labels" && (data.text.length > 80 || data.buttons.length || data.media)) ctx.addIssue({ code: "custom", message: "Labels must be under 80 characters, without buttons or media" });
  for (const token of data.text.matchAll(/\{\{(.*?)\}\}/g)) if (!(variableKeys as readonly string[]).includes(token[1]?.trim() ?? "")) ctx.addIssue({ code: "custom", message: `Unknown variable: ${token[0]}` });
  for (const link of data.text.matchAll(/\]\(([^)]*)\)/g)) if (!isSafeHttps(link[1] ?? "")) ctx.addIssue({ code: "custom", path: ["text"], message: "Links in text must use HTTPS" });
  if (!allowedKinds(data.slot).includes(data.kind)) ctx.addIssue({ code: "custom", path: ["slot"], message: "Choose a placement matching this content type" });
  if (data.startAt && data.expiresAt && Date.parse(data.expiresAt) <= Date.parse(data.startAt)) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Expiry must be after the start date" });
});
export type ContentItem = z.infer<typeof contentSchema>;
export type ContentRecord = { id: string; draft: ContentItem; published: ContentItem | null; version: number; publishedVersion: number | null; updatedAt: string; publishedAt: string | null };
export type ContentVersion = { version: number; action: string; snapshot: ContentItem; createdAt: string };

export function allowedKinds(slot: ContentSlot): ContentKind[] {
  if (slot === "Library") return [...contentKinds];
  if (["App Subtitle", "Compose Label", "Forward Button"].includes(slot)) return ["App Text & Labels"];
  if ((pageSlots as readonly string[]).includes(slot)) return ["Message Templates", "Button Templates", "Banners & Media", "Static Pages"];
  return ["Message Templates"];
}
export const placementKey = (item: Pick<ContentItem, "slot" | "language">) => (singleSlots as readonly string[]).includes(item.slot) ? `${item.slot}:${item.language}` : null;
export function blankContent(kind: ContentKind = "Message Templates"): ContentItem {
  return { id: "", name: "", kind, category: "Custom", slot: "Library", title: "", text: "", buttons: [], media: null, active: true, language: "en", order: 0, startAt: null, expiresAt: null };
}
/** Live = enabled and inside its start/expiry window. */
export function isLive(item: Pick<ContentItem, "active" | "startAt" | "expiresAt">, now = Date.now()) {
  return item.active && (!item.startAt || Date.parse(item.startAt) <= now) && (!item.expiresAt || now < Date.parse(item.expiresAt));
}
export function sameContent(a: ContentItem | null, b: ContentItem | null) { return JSON.stringify(a) === JSON.stringify(b); }
export const contentActions = ["publish", "unpublish", "duplicate", "enable", "disable", "restore"] as const;
export const actionSchema = z.object({ action: z.enum(contentActions), expectedVersion: z.number().int().min(1), version: z.number().int().min(1).optional() });
export const saveSchema = z.object({ item: z.unknown(), expectedVersion: z.number().int().min(1).optional() });
