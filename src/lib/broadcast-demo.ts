import { useSyncExternalStore } from "react";
import { z } from "zod";
import { demoUsers, isInactive, type DemoUser } from "./admin-demo";

export type BroadcastRecipient = DemoUser & { botStarted: boolean; contactValid: boolean; botBlocked: boolean };
// Explicit sample consent; never infer eligibility from plan, ID or Mini App membership.
export const broadcastRecipients: BroadcastRecipient[] = demoUsers.map((u, i) => ({ ...u, botStarted: i !== 3, contactValid: i !== 3, botBlocked: i === 5 }));
export const audienceNames = ["All Users", "Selected Users", "Free", "Basic", "Pro", "Ultra", "Active Users", "Inactive Users"] as const;
export const messageTypes = ["Text", "Photo", "Video", "File", "Document"] as const;
export const inlineButtonSchema = z.object({ text: z.string().trim().min(1).max(64), url: z.string().trim().url().max(2048).refine(value => { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }, "Use a secure https link without credentials") });
const attachmentSchema = z.object({ name: z.string().min(1).max(255), size: z.number().int().positive().max(20 * 1024 * 1024), mime: z.string().max(100), previewUrl: z.string().refine(u => u.startsWith("blob:"), "Use a local attachment") });
export type BroadcastAttachment = z.infer<typeof attachmentSchema>;
export const broadcastDraftSchema = z.object({
  title: z.string().trim().min(1).max(100), audience: z.enum(audienceNames), selectedIds: z.array(z.string().regex(/^\d{1,20}$/)).max(10000),
  type: z.enum(messageTypes), message: z.string().trim().max(4096), attachment: attachmentSchema.nullable(),
  buttons: z.array(inlineButtonSchema).max(5), scheduled: z.boolean(), scheduleAt: z.string().max(40),
  repeat: z.enum(["None", "Daily", "Weekly"]), silent: z.boolean(),
});
export type BroadcastDraft = z.infer<typeof broadcastDraftSchema>;
export type Delivery = { userId: string; username: string; status: "Delivered" | "Failed" | "Pending"; error: string };
export type Broadcast = BroadcastDraft & { id: string; status: "Draft" | "Queued" | "Scheduled" | "Completed" | "Cancelled"; recipientIds: string[]; deliveries: Delivery[]; createdAt: string };
export type MessageTemplate = { id: string; name: string; message: string; buttons: z.infer<typeof inlineButtonSchema>[] };
export function blankBroadcast(): BroadcastDraft { return { title: "", audience: "All Users", selectedIds: [], type: "Text", message: "", attachment: null, buttons: [], scheduled: false, scheduleAt: "", repeat: "None", silent: false }; }
export function eligibleRecipient(user: BroadcastRecipient) { return user.botStarted && user.contactValid && !user.botBlocked && !user.banned; }
export function audienceRecipients(draft: Pick<BroadcastDraft, "audience" | "selectedIds">, users: BroadcastRecipient[], today: string) {
  return users.filter(eligibleRecipient).filter(u => draft.audience === "All Users" || (draft.audience === "Selected Users" ? draft.selectedIds.includes(u.id) : draft.audience === "Active Users" ? !isInactive(u, today) : draft.audience === "Inactive Users" ? isInactive(u, today) : u.plan === draft.audience));
}
export function validateBroadcast(input: BroadcastDraft, mode: "Draft" | "Queue", now: number) {
  const data = broadcastDraftSchema.parse(input);
  if (data.type === "Text" && !data.message) throw new Error("Enter a text message");
  if (data.type !== "Text" && data.message.length > 1024) throw new Error("Media captions must be 1024 characters or fewer");
  if (data.type !== "Text" && !data.attachment) throw new Error("Attach a local media file");
  if (data.attachment) {
    if (data.type === "Photo" && !/^image\/(jpeg|png|webp)$/.test(data.attachment.mime)) throw new Error("Choose a JPEG, PNG or WebP photo");
    if (data.type === "Video" && data.attachment.mime !== "video/mp4") throw new Error("Choose an MP4 video");
  }
  if (data.repeat !== "None" && !data.scheduled) throw new Error("Auto repeat requires a schedule");
  if (data.scheduled && (!Number.isFinite(Date.parse(data.scheduleAt)) || Date.parse(data.scheduleAt) <= now)) throw new Error("Choose a valid future schedule time");
  const recipients = audienceRecipients(data, broadcastRecipients, new Date(now).toISOString().slice(0, 10));
  if (mode === "Queue" && !recipients.length) throw new Error("No eligible recipients: users must have validly initiated contact with the bot");
  return { data, recipients };
}
const sampleRecipients = broadcastRecipients.filter(eligibleRecipient);
const initialBroadcasts: Broadcast[] = [
  { ...blankBroadcast(), title: "New Pro Plan Offer", message: "Discover the latest Pro plan offer.", id: "BC-1", status: "Completed", createdAt: "2026-12-01T08:00:00Z", recipientIds: sampleRecipients.map(u=>u.id), deliveries: sampleRecipients.map((u,i)=>({ userId:u.id, username:u.username, status:i===2 ? "Failed" : "Delivered", error:i===2 ? "Sample: chat unavailable" : "" })) },
  { ...blankBroadcast(), title: "Maintenance Update", message: "Scheduled maintenance announcement.", id: "BC-2", status: "Draft", createdAt: "2026-12-01T08:30:00Z", recipientIds: [], deliveries: [] },
];
const initial: { broadcasts: Broadcast[]; templates: MessageTemplate[] } = { broadcasts: initialBroadcasts, templates: [
  { id: "TPL-1", name: "New Update", message: "New update released!\nFaster forwarding · Stability improvements · Bug fixes", buttons: [] },
  { id: "TPL-2", name: "Plan Offer", message: "Explore our latest subscription plans.", buttons: [{ text: "Open Bot", url: "https://t.me/AdsFarming_bot" }] },
] };
let state = initial;
const listeners = new Set<() => void>();
const publish = (next: typeof state) => { state = next; listeners.forEach(fn => fn()); };
export function useBroadcastDemo() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => initial); }
export function getBroadcastDemo() { return state; }
export function saveBroadcast(input: BroadcastDraft, mode: "Draft" | "Queue", editId?: string) {
  const now = Date.now(); const { data, recipients } = validateBroadcast(input, mode, now);
  const old = editId ? state.broadcasts.find(b=>b.id===editId) : undefined;
  if (editId && (!old || !["Draft", "Scheduled", "Queued"].includes(old.status))) throw new Error("This broadcast cannot be edited");
  const record: Broadcast = { ...data, id:old?.id ?? crypto.randomUUID(), status:mode==="Draft" ? "Draft" : data.scheduled ? "Scheduled" : "Queued", recipientIds:mode==="Draft" ? [] : recipients.map(u=>u.id), deliveries:mode==="Draft" ? [] : recipients.map(u=>({userId:u.id,username:u.username,status:"Pending",error:""})), createdAt:old?.createdAt ?? new Date(now).toISOString() };
  publish({ ...state, broadcasts: old ? state.broadcasts.map(b=>b.id===old.id ? record : b) : [record,...state.broadcasts] }); return record;
}
export function cancelBroadcast(id: string) { const old=state.broadcasts.find(b=>b.id===id); if (!old || !["Queued","Scheduled"].includes(old.status)) throw new Error("Only queued or scheduled broadcasts can be cancelled"); publish({ ...state, broadcasts:state.broadcasts.map(b=>b.id===id ? {...b,status:"Cancelled"} : b) }); }
export function deleteBroadcast(id: string) { publish({ ...state,broadcasts:state.broadcasts.filter(b=>b.id!==id) }); }
export function saveMessageTemplate(name: string, message: string, buttons: MessageTemplate["buttons"]) {
  const data=z.object({ name:z.string().trim().min(1).max(100),message:z.string().trim().min(1).max(4096),buttons:z.array(inlineButtonSchema).max(5) }).parse({name,message,buttons});
  if(state.templates.some(t=>t.name.toLowerCase()===data.name.toLowerCase())) throw new Error("Template name already exists");
  publish({...state,templates:[...state.templates,{...data,id:crypto.randomUUID()}]});
}
export function deleteMessageTemplate(id: string) { publish({...state,templates:state.templates.filter(t=>t.id!==id)}); }
export function deliveryTotals(list: Broadcast[]) { const deliveries=list.filter(b=>b.status!=="Cancelled").flatMap(b=>b.deliveries); return { delivered:deliveries.filter(d=>d.status==="Delivered").length, failed:deliveries.filter(d=>d.status==="Failed").length, pending:deliveries.filter(d=>d.status==="Pending").length }; }
export function resetBroadcastDemo() { publish(initial); }