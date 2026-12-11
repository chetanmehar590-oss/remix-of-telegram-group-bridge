// Browser client for Support & Help Desk APIs (user + Owner). Identity comes from the signed session only.
import { apiFetch } from "@/lib/api-client";
import type { SupportSettings, TicketPriority, TicketStatus } from "@/lib/backend/support";

export type Attachment = { file_id: string; name: string; mime: string; size: number };
export type TicketRow = { ticket_id: string; subject: string; category: string; category_name: string; priority: TicketPriority; status: TicketStatus; created_at: string; updated_at: string; resolved_at: string | null; closed_at: string | null; last_message_at: string | null };
export type OwnerTicketRow = TicketRow & { user_id: number; telegram_id: number; username: string | null; first_response_at: string | null };
export type Message = { message_id: string; ticket_id: string; sender_type: "user" | "owner" | "system"; message: string; attachments: Attachment[]; created_at: string; internal?: boolean };
export type SupportConfig = { enabled: boolean; newTickets: boolean; maxOpenPerUser: number; allowedTypes: string[]; maxAttachmentMb: number; welcomeMessage: string; workingHours: string; supportUsername: string; helpTitle: string; helpBody: string; showFaq: boolean; categories: { key: string; name: string }[] };
export type Faq = { id: string; question: string; answer: string; category: string; published?: boolean; order?: number };
export type Category = { key: string; kind: string; name: string; enabled: boolean; order: number };
export type Stats = { total: number; new: number; open: number; pending: number; in_progress: number; resolved: number; closed: number; high_priority: number; avg_response_minutes: number | null };
export type OwnerDetail = { ticket: OwnerTicketRow; messages: Message[]; activity: { action: string; actor_type: string; meta: Record<string, unknown>; created_at: string }[]; user_history: { ticket_id: string; status: TicketStatus; subject: string }[] };
export type Reports = { total: number; by_status: Record<string, number>; by_priority: Record<string, number>; by_category: Record<string, number>; avg_response_minutes: number | null; avg_resolution_hours: number | null; daily: { date: string; created: number }[]; activity: { ticket_id: string | null; action: string; actor_type: string; created_at: string }[] };

export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");
const qs = (o: Record<string, string>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
const json = (method: string, body?: unknown): RequestInit => (body === undefined ? { method } : { method, body: JSON.stringify(body) });
function form(fields: Record<string, string>, files: File[]) { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); files.forEach(x => f.append("files", x)); return { method: "POST", body: f }; }

// user
export const supportConfig = () => apiFetch<SupportConfig>("/api/me/support/config");
export const myTickets = (status: string, q: string) => apiFetch<TicketRow[]>(`/api/me/support/tickets?${qs({ status, q })}`);
export const myTicket = (id: string) => apiFetch<{ ticket: TicketRow; messages: Message[] }>(`/api/me/support/tickets/${encodeURIComponent(id)}`);
export const createTicketApi = (d: { subject: string; category: string; message: string; idempotencyKey: string }, files: File[]) => apiFetch<{ ticket: TicketRow; duplicate: boolean }>("/api/me/support/tickets", form(d, files));
export const sendMessageApi = (id: string, message: string, idempotencyKey: string, files: File[]) => apiFetch<{ message: Message }>(`/api/me/support/tickets/${encodeURIComponent(id)}/messages`, form({ message, idempotencyKey }, files));
export const closeTicketApi = (id: string) => apiFetch<TicketRow>(`/api/me/support/tickets/${encodeURIComponent(id)}/close`, json("POST", {}));
export const reopenTicketApi = (id: string) => apiFetch<TicketRow>(`/api/me/support/tickets/${encodeURIComponent(id)}/reopen`, json("POST", {}));
export const faqsApi = (q: string) => apiFetch<Faq[]>(`/api/me/support/faqs?${qs({ q })}`);
export const fileUrl = (id: string) => `/api/me/support/files/${id}`;
export const openFile = async (id: string) => { const b = await apiFetch<Blob>(fileUrl(id), { headers: { accept: "application/octet-stream" } }); window.open(URL.createObjectURL(b), "_blank", "noopener"); };

// owner
const A = "/api/admin/support";
export const ownerTicketsApi = (f: Record<string, string>) => apiFetch<{ tickets: OwnerTicketRow[]; stats: Stats }>(`${A}/tickets?${qs(f)}`);
export const ownerTicketApi = (id: string) => apiFetch<OwnerDetail>(`${A}/tickets/${encodeURIComponent(id)}`);
export const ownerReplyApi = (id: string, message: string, idempotencyKey: string, files: File[]) => apiFetch<{ message: Message }>(`${A}/tickets/${encodeURIComponent(id)}/reply`, form({ message, idempotencyKey }, files));
export const ownerNoteApi = (id: string, note: string, idempotencyKey: string) => apiFetch(`${A}/tickets/${encodeURIComponent(id)}/notes`, json("POST", { note, idempotencyKey }));
export const ownerUpdateApi = (id: string, patch: { status?: TicketStatus; priority?: TicketPriority; category?: string }) => apiFetch<OwnerDetail>(`${A}/tickets/${encodeURIComponent(id)}`, json("PATCH", patch));
export const ownerDeleteApi = (id: string) => apiFetch(`${A}/tickets/${encodeURIComponent(id)}`, json("DELETE"));
export const ownerCategoriesApi = () => apiFetch<Category[]>(`${A}/categories`);
export const saveCategoryApi = (c: { name: string; enabled: boolean; order: number; kind?: string }, key?: string) => apiFetch<Category>(key ? `${A}/categories/${encodeURIComponent(key)}` : `${A}/categories`, json(key ? "PUT" : "POST", c));
export const ownerFaqsApi = (q: string) => apiFetch<Faq[]>(`${A}/faqs?${qs({ q })}`);
export const saveFaqApi = (f: { question: string; answer: string; category: string; published: boolean; order: number }, id?: string) => apiFetch<Faq>(id ? `${A}/faqs/${id}` : `${A}/faqs`, json(id ? "PUT" : "POST", f));
export const duplicateFaqApi = (id: string) => apiFetch<Faq>(`${A}/faqs/${id}/duplicate`, json("POST", {}));
export const deleteFaqApi = (id: string) => apiFetch(`${A}/faqs/${id}`, json("DELETE"));
export const supportSettingsApi = () => apiFetch<SupportSettings>(`${A}/settings`);
export const saveSupportSettingsApi = (s: SupportSettings) => apiFetch<SupportSettings>(`${A}/settings`, json("PUT", s));
export const reportsApi = () => apiFetch<Reports>(`${A}/reports`);
