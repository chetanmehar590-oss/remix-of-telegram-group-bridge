// Browser-safe Support & Help Desk rules: categories, statuses, priorities, settings and input schemas.
import { z } from "zod";

export const TICKET_STATUSES = ["new", "open", "pending", "in_progress", "resolved", "closed"] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
/** Statuses that count toward a user's open-ticket limit. */
export const ACTIVE_STATUSES: TicketStatus[] = ["new", "open", "pending", "in_progress"];

export const DEFAULT_CATEGORIES = ["General Support", "Account Problems", "Telegram Connection", "Groups & Channels", "Forwarding Problems", "Scheduler Problems", "Subscription Problems", "Payment Problems", "Referral Problems", "Technical Issues", "Bug Reports", "Feature Requests", "Other"] as const;
export const categoryKey = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export type SupportSettings = {
  enabled: boolean; newTickets: boolean; maxOpenPerUser: number; allowedTypes: string[]; maxAttachmentMb: number;
  defaultPriority: TicketPriority; ticketPrefix: string; welcomeMessage: string; workingHours: string; responseMessage: string; autoCloseDays: number;
  autoReplyOn: boolean; showFaq: boolean; supportUsername: string; helpTitle: string; helpBody: string; cannedReplies: { title: string; text: string }[];
};
export const defaultSupportSettings: SupportSettings = {
  enabled: true, newTickets: true, maxOpenPerUser: 3, allowedTypes: ["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"], maxAttachmentMb: 5,
  defaultPriority: "normal", ticketPrefix: "TKT", welcomeMessage: "", workingHours: "", responseMessage: "", autoCloseDays: 0,
  autoReplyOn: false, showFaq: true, supportUsername: "", helpTitle: "We're Here to Help You!", helpBody: "", cannedReplies: [],
};
export const supportSettingsSchema = z.object({
  enabled: z.boolean(), newTickets: z.boolean(), maxOpenPerUser: z.number().int().min(1).max(50),
  allowedTypes: z.array(z.enum(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"])).max(5),
  maxAttachmentMb: z.number().min(0.1).max(20), defaultPriority: z.enum(TICKET_PRIORITIES), ticketPrefix: z.string().regex(/^[A-Z]{2,6}$/, "Use 2–6 capital letters"),
  welcomeMessage: z.string().trim().max(1000), workingHours: z.string().trim().max(200), responseMessage: z.string().trim().max(1000), autoCloseDays: z.number().int().min(0).max(365),
  autoReplyOn: z.boolean(), showFaq: z.boolean(), supportUsername: z.string().refine(v => !v || /^@[A-Za-z0-9_]{5,32}$/.test(v), "Use a valid @username"),
  helpTitle: z.string().trim().max(100), helpBody: z.string().trim().max(3000),
  cannedReplies: z.array(z.object({ title: z.string().trim().min(1).max(60), text: z.string().trim().min(1).max(1000) })).max(50),
});
export function mergeSupportSettings(stored: unknown): SupportSettings {
  const r = supportSettingsSchema.partial().safeParse(stored ?? {});
  const out: SupportSettings = { ...defaultSupportSettings };
  if (r.success) for (const [k, v] of Object.entries(r.data)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

export const createTicketSchema = z.object({
  subject: z.string().trim().min(3, "Subject is too short").max(120),
  category: z.string().trim().min(1).max(60),
  message: z.string().trim().min(5, "Describe your issue in detail").max(4000),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "Invalid request key"),
});
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const formatTicketId = (prefix: string, n: number) => `${prefix}-${String(n).padStart(6, "0")}`;
export const ticketIdPattern = /^[A-Z]{2,6}-\d{6,}$/;

export const idemKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "Invalid request key");
export const messageSchema = z.object({ message: z.string().trim().max(4000), idempotencyKey: idemKey });
export const noteSchema = z.object({ note: z.string().trim().min(1, "Note cannot be empty").max(4000), idempotencyKey: idemKey });
export const ownerUpdateSchema = z.object({ status: z.enum(TICKET_STATUSES).optional(), priority: z.enum(TICKET_PRIORITIES).optional(), category: z.string().trim().min(1).max(60).optional() })
  .refine(v => v.status || v.priority || v.category, "Nothing to update");
export const categorySchema = z.object({ name: z.string().trim().min(2).max(60), enabled: z.boolean(), order: z.number().int().min(0).max(999) });
export const faqSchema = z.object({ question: z.string().trim().min(3).max(200), answer: z.string().trim().min(3).max(4000), category: z.string().trim().min(1).max(60), published: z.boolean(), order: z.number().int().min(0).max(9999) });
export const MAX_FILES_PER_MESSAGE = 3;
export const STATUS_LABEL: Record<TicketStatus, string> = { new: "New", open: "Open", pending: "Pending", in_progress: "In Progress", resolved: "Resolved", closed: "Closed" };
export const PRIORITY_LABEL: Record<TicketPriority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };

/** Checks file bytes against the claimed type; never trusts the browser's MIME alone. */
export function sniffFile(b: Uint8Array, claimed: string): boolean {
  const head = (n: number) => Array.from(b.slice(0, n));
  if (claimed === "image/png") return head(8).join(",") === "137,80,78,71,13,10,26,10";
  if (claimed === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (claimed === "image/webp") return String.fromCharCode(...head(4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP";
  if (claimed === "application/pdf") return String.fromCharCode(...head(5)) === "%PDF-";
  if (claimed === "text/plain") { if (b.includes(0)) return false; try { new TextDecoder("utf-8", { fatal: true }).decode(b); return true; } catch { return false; } }
  return false;
}
/** Average minutes between creation and first Owner reply; null when nothing answered. */
export function avgResponseMinutes(rows: { created_at: Date | string; first_response_at?: Date | string | null }[]) {
  const r = rows.filter(t => t.first_response_at).map(t => (new Date(t.first_response_at!).getTime() - new Date(t.created_at).getTime()) / 60000);
  return r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : null;
}
