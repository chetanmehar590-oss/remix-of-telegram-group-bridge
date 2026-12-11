// Support & Help Desk rules against an in-memory Mongo stand-in (mingo) and a fake GridFS; never certifies live Atlas.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { EventEmitter } from "node:events";
import { ObjectId, type Db } from "mongodb";
import { Query } from "mingo";

const files = new Map<string, Uint8Array>();
vi.mock("mongodb", async (orig) => {
  const m = await orig<typeof import("mongodb")>();
  class FakeBucket {
    openUploadStream() { const s = Object.assign(new EventEmitter(), { id: new m.ObjectId(), end(b: Uint8Array) { files.set(String(s.id), b); queueMicrotask(() => s.emit("finish")); }, abort: async () => {} }); return s; }
    async delete(id: unknown) { files.delete(String(id)); }
    openDownloadStream(id: unknown) { const s = new EventEmitter(); queueMicrotask(() => { const b = files.get(String(id)); if (!b) s.emit("error", new Error("missing")); else { s.emit("data", b); s.emit("end"); } }); return s; }
  }
  return { ...m, GridFSBucket: FakeBucket };
});
const sup = await import("./support.server");
const { sniffFile } = await import("./support");

const OWNER = 1000000001;
process.env["OWNER_TELEGRAM_ID"] = String(OWNER);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const UNIQUE: Record<string, string[][]> = { support_tickets: [["ticket_id"], ["user_id", "idempotency_key"]], support_messages: [["message_id"], ["ticket_id", "sender_id", "idempotency_key"]], support_categories: [["key"]], support_settings: [["key"]], notification_recipients: [["dedupe_key"]] };
function fakeDb(rows: Record<string, Row[]>) {
  const match = (d: Row, f: Row) => new Query(f).test(d);
  const apply = (d: Row, u: Row) => { Object.assign(d, u.$set ?? {}); for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number); };
  const dup = (n: string, d: Row) => (UNIQUE[n] ?? []).some(ks => ks.every(k => d[k] != null) && rows[n]!.some(o => ks.every(k => String(o[k]) === String(d[k]))));
  return { collection(n: string) {
    rows[n] ??= []; const data = rows[n]!;
    return {
      findOne: async (f: Row = {}) => { const d = data.find(x => match(x, f)); return d ? { ...d } : null; },
      find(f: Row = {}) { let out = data.filter(x => match(x, f)); const c = { sort(o: Row) { const [k, v] = Object.entries(o)[0]!; out.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (v as number)); return c; }, limit(x: number) { out = out.slice(0, x); return c; }, toArray: async () => out.map(x => ({ ...x })) }; return c; },
      countDocuments: async (f: Row = {}) => data.filter(x => match(x, f)).length,
      insertOne: async (d: Row) => { if (dup(n, d)) throw Object.assign(new Error("dup"), { code: 11000 }); data.push({ _id: new ObjectId(), ...d }); return { acknowledged: true }; },
      updateOne: async (f: Row, u: Row, o: Row = {}) => { const d = data.find(x => match(x, f)); if (!d) { if (o.upsert) data.push({ ...f, ...u.$setOnInsert, ...u.$set }); return { matchedCount: 0 }; } apply(d, u); return { matchedCount: 1 }; },
      updateMany: async (f: Row, u: Row) => { const ds = data.filter(x => match(x, f)); ds.forEach(d => apply(d, u)); return { matchedCount: ds.length }; },
      findOneAndUpdate: async (f: Row, u: Row, o: Row = {}) => { let d = data.find(x => match(x, f)); if (!d && o.upsert) { d = { ...f }; data.push(d); } if (!d) return null; apply(d, u); return { ...d }; },
      deleteOne: async (f: Row) => { const i = data.findIndex(x => match(x, f)); if (i >= 0) data.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
      deleteMany: async (f: Row) => { const keep = data.filter(x => !match(x, f)); const n = data.length - keep.length; data.splice(0, data.length, ...keep); return { deletedCount: n }; },
    };
  } } as unknown as Db;
}
let rows: Record<string, Row[]>, db: Db;
const A = { tgId: 1001, username: "alice" }, B = { tgId: 2002, username: "bob" };
const input = (k: string, extra: Row = {}) => ({ subject: "Payment not added", category: "payment-problems", message: "I paid but my plan is not active", idempotencyKey: k, ...extra });
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const notices = (event: string) => (rows["notification_recipients"] ?? []).filter(r => r.event === event);
beforeEach(() => {
  rows = { users: [{ telegram_id: 1001, username: "alice", first_name: "Alice", account_status: "active" }, { telegram_id: 2002, username: "bob", first_name: "Bob", account_status: "active" }] };
  db = fakeDb(rows); files.clear();
});
async function ticketFor(actor = A, key = "key-00001") { return String((await sup.createTicket(db, actor, input(key))).ticket.ticket_id); }

describe("create ticket", () => {
  it("stores ticket and first message with server identity and default priority", async () => {
    const r = await sup.createTicket(db, A, { ...input("key-00001"), user_id: 9999, telegram_id: 9999 } as Row);
    expect(r.duplicate).toBe(false);
    const t = rows["support_tickets"]![0];
    expect(t).toMatchObject({ user_id: 1001, telegram_id: 1001, username: "alice", status: "new", priority: "normal", category_name: "Payment Problems", resolved_at: null, closed_at: null });
    expect(rows["support_messages"]![0]).toMatchObject({ ticket_id: t.ticket_id, sender_id: 1001, sender_type: "user", attachments: [] });
    expect(rows["support_activity_logs"]![0]).toMatchObject({ action: "ticket_created", ticket_id: t.ticket_id });
  });
  it("generates unique sequential ticket IDs with the Owner's prefix", async () => {
    expect(await ticketFor(A, "key-00001")).toBe("TKT-000001");
    rows["support_settings"]!.push({ key: "global", values: { ticketPrefix: "YFP" } });
    expect(await ticketFor(B, "key-00002")).toBe("YFP-000002");
  });
  it("returns the same ticket for a repeated submit instead of creating a duplicate", async () => {
    const a = await sup.createTicket(db, A, input("key-00001")); const b = await sup.createTicket(db, A, input("key-00001"));
    expect(b.duplicate).toBe(true); expect(b.ticket.ticket_id).toBe(a.ticket.ticket_id);
    expect(rows["support_tickets"]).toHaveLength(1); expect(rows["support_messages"]).toHaveLength(1);
  });
  it("rejects disabled or unknown categories", async () => {
    await expect(sup.createTicket(db, A, input("key-00001", { category: "nope" }))).rejects.toThrow("available category");
    await ticketFor(); rows["support_categories"]!.find(c => c.key === "bug-reports").enabled = false;
    await expect(sup.createTicket(db, A, input("key-00003", { category: "bug-reports" }))).rejects.toThrow("available category");
  });
  it("enforces support on/off, new-ticket switch and max open tickets", async () => {
    rows["support_settings"] = [{ key: "global", values: { enabled: false } }];
    await expect(sup.createTicket(db, A, input("key-00001"))).rejects.toThrow("turned off");
    rows["support_settings"] = [{ key: "global", values: { newTickets: false } }];
    await expect(sup.createTicket(db, A, input("key-00001"))).rejects.toThrow("not being accepted");
    rows["support_settings"] = [{ key: "global", values: { maxOpenPerUser: 1, defaultPriority: "high" } }];
    const first = await sup.createTicket(db, A, input("key-00001")); expect(first.ticket.priority).toBe("high");
    await expect(sup.createTicket(db, A, input("key-00002"))).rejects.toThrow("at most 1");
    rows["support_tickets"]![0].status = "closed";
    await expect(sup.createTicket(db, A, input("key-00003"))).resolves.toBeTruthy();
  });
  it("blocks a second simultaneous create while the per-user lock is held", async () => {
    rows["support_settings"] = [{ key: "lock:create:1001", expires_at: new Date(Date.now() + 10000) }];
    await expect(sup.createTicket(db, A, input("key-00001"))).rejects.toThrow("being created");
    rows["support_settings"]![0].expires_at = new Date(Date.now() - 1000);
    await expect(sup.createTicket(db, A, input("key-00001"))).resolves.toBeTruthy();
    expect(rows["support_settings"]!.some(r => r.key === "lock:create:1001")).toBe(false);
  });
  it("adds the Owner's auto reply only when switched on", async () => {
    rows["support_settings"] = [{ key: "global", values: { autoReplyOn: true, responseMessage: "We got it" } }];
    await ticketFor();
    expect(rows["support_messages"]!.map(m => m.sender_type)).toEqual(["user", "system"]);
  });
  it("validates subject, message and request key", async () => {
    await expect(sup.createTicket(db, A, input("key-00001", { subject: "x" }))).rejects.toThrow();
    await expect(sup.createTicket(db, A, input("key-00001", { message: "hi" }))).rejects.toThrow();
    await expect(sup.createTicket(db, A, input("bad key!"))).rejects.toThrow();
  });
});

describe("retrieval and privacy", () => {
  it("lists only the caller's tickets, with status filter and search", async () => {
    await ticketFor(A, "key-00001"); await sup.createTicket(db, A, input("key-00002", { subject: "Group not adding" })); await ticketFor(B, "key-00003");
    expect(await sup.listMyTickets(db, A.tgId, {})).toHaveLength(2);
    expect((await sup.listMyTickets(db, A.tgId, { q: "group" })).map(t => t.subject)).toEqual(["Group not adding"]);
    expect(await sup.listMyTickets(db, A.tgId, { status: "open" })).toHaveLength(2);
    expect(await sup.listMyTickets(db, A.tgId, { status: "closed" })).toHaveLength(0);
    await expect(sup.listMyTickets(db, A.tgId, { status: "weird" })).rejects.toThrow();
  });
  it("hides other users' tickets and internal notes", async () => {
    const id = await ticketFor();
    await expect(sup.getMyTicket(db, B.tgId, id)).rejects.toThrow("Ticket not found");
    await sup.ownerAddNote(db, OWNER, id, { note: "secret note", idempotencyKey: "note-0001" });
    const d = await sup.getMyTicket(db, A.tgId, id);
    expect(d.messages.map(m => m.message)).toEqual(["I paid but my plan is not active"]);
    expect(d.ticket).not.toHaveProperty("idempotency_key"); expect(d.messages[0]).not.toHaveProperty("sender_id");
    expect((await sup.ownerTicketDetail(db, OWNER, id)).messages.some(m => m.internal)).toBe(true);
  });
  it("other users cannot message, close or reopen someone else's ticket", async () => {
    const id = await ticketFor();
    await expect(sup.userSendMessage(db, B.tgId, id, { message: "hi there", idempotencyKey: "msg-00001" })).rejects.toThrow("Ticket not found");
    await expect(sup.userCloseTicket(db, B.tgId, id)).rejects.toThrow("Ticket not found");
    await expect(sup.userReopenTicket(db, B.tgId, id)).rejects.toThrow("Ticket not found");
  });
  it("every Owner operation rejects non-Owner callers", async () => {
    const id = await ticketFor();
    const calls = [() => sup.ownerTickets(db, A.tgId, {}), () => sup.ownerTicketDetail(db, A.tgId, id), () => sup.ownerReply(db, A.tgId, id, { message: "x", idempotencyKey: "rep-00001" }),
      () => sup.ownerAddNote(db, A.tgId, id, { note: "x", idempotencyKey: "note-0001" }), () => sup.ownerUpdateTicket(db, A.tgId, id, { status: "closed" }), () => sup.ownerDeleteTicket(db, A.tgId, id),
      () => sup.saveFaq(db, A.tgId, {}), () => sup.saveCategory(db, A.tgId, {}), () => sup.saveSupportSettings(db, A.tgId, {}), () => sup.supportReports(db, A.tgId), () => sup.ownerFaqs(db, A.tgId)];
    for (const c of calls) await expect(c()).rejects.toThrow("Owner only");
  });
});

describe("conversation", () => {
  it("user messages are deduplicated by request key and reopen resolved tickets", async () => {
    const id = await ticketFor();
    await sup.userSendMessage(db, A.tgId, id, { message: "More details", idempotencyKey: "msg-00001" });
    const again = await sup.userSendMessage(db, A.tgId, id, { message: "More details", idempotencyKey: "msg-00001" });
    expect(again.duplicate).toBe(true); expect(rows["support_messages"]).toHaveLength(2);
    await sup.ownerUpdateTicket(db, OWNER, id, { status: "resolved" });
    await sup.userSendMessage(db, A.tgId, id, { message: "Still broken", idempotencyKey: "msg-00002" });
    expect(rows["support_tickets"]![0].status).toBe("open");
  });
  it("closed tickets refuse messages until reopened", async () => {
    const id = await ticketFor(); await sup.userCloseTicket(db, A.tgId, id);
    await expect(sup.userSendMessage(db, A.tgId, id, { message: "hello", idempotencyKey: "msg-00001" })).rejects.toThrow("closed");
    await expect(sup.ownerReply(db, OWNER, id, { message: "hello", idempotencyKey: "rep-00001" })).rejects.toThrow("Reopen");
    expect((await sup.userReopenTicket(db, A.tgId, id)).status).toBe("open");
  });
  it("Owner reply records first response, moves to In Progress and notifies once", async () => {
    const id = await ticketFor();
    await sup.ownerReply(db, OWNER, id, { message: "Checking now", idempotencyKey: "rep-00001" });
    await sup.ownerReply(db, OWNER, id, { message: "Checking now", idempotencyKey: "rep-00001" });
    const t = rows["support_tickets"]![0];
    expect(t.status).toBe("in_progress"); expect(t.first_response_at).toBeInstanceOf(Date);
    expect(notices("support_reply")).toHaveLength(1);
    expect(rows["activity_logs"]!.some(l => l.action === "support_replied")).toBe(true);
  });
});

describe("attachments", () => {
  it("accepts valid images, stores them and serves them only to the ticket owner or Owner", async () => {
    const r = await sup.createTicket(db, A, input("key-00001"), [{ name: "shot.png", type: "image/png", bytes: png }]);
    const fileId = rows["support_messages"]![0].attachments[0].file_id;
    expect(files.has(fileId)).toBe(true);
    expect((await sup.supportFile(db, A.tgId, false, fileId)).status).toBe(200);
    expect((await sup.supportFile(db, OWNER, true, fileId)).status).toBe(200);
    await expect(sup.supportFile(db, B.tgId, false, fileId)).rejects.toThrow("File not found");
    expect(r.ticket.ticket_id).toBeTruthy();
  });
  it("rejects disallowed types, oversize files and spoofed content", async () => {
    await expect(sup.createTicket(db, A, input("key-00001"), [{ name: "a.exe", type: "application/x-msdownload", bytes: png }])).rejects.toThrow("not allowed");
    await expect(sup.createTicket(db, A, input("key-00002"), [{ name: "fake.png", type: "image/png", bytes: new Uint8Array([1, 2, 3]) }])).rejects.toThrow("does not match");
    rows["support_settings"] = [{ key: "global", values: { maxAttachmentMb: 0.1 } }];
    await expect(sup.createTicket(db, A, input("key-00003"), [{ name: "big.png", type: "image/png", bytes: new Uint8Array([...png, ...new Uint8Array(200000)]) }])).rejects.toThrow("larger than");
    expect(rows["support_tickets"] ?? []).toHaveLength(0);
  });
  it("sniffs PDF, JPEG, WebP and text correctly", () => {
    expect(sniffFile(new TextEncoder().encode("%PDF-1.7"), "application/pdf")).toBe(true);
    expect(sniffFile(new Uint8Array([0xff, 0xd8, 0xff, 0]), "image/jpeg")).toBe(true);
    expect(sniffFile(new TextEncoder().encode("RIFF0000WEBPVP8 "), "image/webp")).toBe(true);
    expect(sniffFile(new TextEncoder().encode("hello"), "text/plain")).toBe(true);
    expect(sniffFile(new Uint8Array([104, 0, 105]), "text/plain")).toBe(false);
  });
  it("internal-note files are never served to users", async () => {
    const id = await ticketFor();
    rows["support_messages"]!.push({ message_id: "x", ticket_id: id, internal: true, attachments: [{ file_id: "a".repeat(24), name: "n.png", mime: "image/png", size: 1 }] });
    await expect(sup.supportFile(db, A.tgId, false, "a".repeat(24))).rejects.toThrow("File not found");
  });
});

describe("status, priority, category and notifications", () => {
  it("Owner status changes set timestamps, log activity and notify once per real change", async () => {
    const id = await ticketFor();
    await sup.ownerUpdateTicket(db, OWNER, id, { status: "resolved" });
    await sup.ownerUpdateTicket(db, OWNER, id, { status: "resolved" });
    expect(rows["support_tickets"]![0].resolved_at).toBeInstanceOf(Date);
    expect(notices("support_resolved")).toHaveLength(1);
    await sup.ownerUpdateTicket(db, OWNER, id, { status: "closed" });
    expect(rows["support_tickets"]![0].closed_at).toBeInstanceOf(Date); expect(notices("support_closed")).toHaveLength(1);
    await sup.ownerUpdateTicket(db, OWNER, id, { status: "open" });
    expect(notices("support_reopened")).toHaveLength(1); expect(rows["support_tickets"]![0].closed_at).toBeNull();
    await sup.ownerUpdateTicket(db, OWNER, id, { status: "pending" });
    expect(notices("support_status_changed")).toHaveLength(1);
    expect(notices("support_ticket_created")).toHaveLength(1);
    expect(rows["activity_logs"]!.filter(l => String(l.action).startsWith("support_")).length).toBeGreaterThanOrEqual(4);
  });
  it("no notification is created when the user turned Support notices off", async () => {
    rows["users"]![0].notification_prefs = { types: { Support: false } };
    const id = await ticketFor(); await sup.ownerUpdateTicket(db, OWNER, id, { status: "resolved" });
    expect(rows["notification_recipients"] ?? []).toHaveLength(0);
    expect(rows["support_tickets"]![0].status).toBe("resolved");
  });
  it("priority and category changes are validated and logged", async () => {
    const id = await ticketFor();
    const d = await sup.ownerUpdateTicket(db, OWNER, id, { priority: "urgent", category: "bug-reports" });
    expect(d.ticket).toMatchObject({ priority: "urgent", category: "bug-reports", category_name: "Bug Reports" });
    await expect(sup.ownerUpdateTicket(db, OWNER, id, { category: "nope" })).rejects.toThrow("Unknown category");
    await expect(sup.ownerUpdateTicket(db, OWNER, id, { priority: "extreme" })).rejects.toThrow();
    expect(rows["support_activity_logs"]!.map(l => l.action)).toEqual(expect.arrayContaining(["priority_changed", "category_changed"]));
  });
  it("auto-closes resolved tickets after the configured days", async () => {
    const id = await ticketFor(); await sup.ownerUpdateTicket(db, OWNER, id, { status: "resolved" });
    rows["support_tickets"]![0].resolved_at = new Date(Date.now() - 3 * 86400000);
    rows["support_settings"]!.push({ key: "global", values: { autoCloseDays: 2 } });
    expect(await sup.autoCloseResolved(db)).toBe(1);
    expect(rows["support_tickets"]![0].status).toBe("closed");
    expect(await sup.autoCloseResolved(db)).toBe(0);
  });
  it("reopen respects the open-ticket limit", async () => {
    rows["support_settings"] = [{ key: "global", values: { maxOpenPerUser: 1 } }];
    const id = await ticketFor(); await sup.userCloseTicket(db, A.tgId, id); await ticketFor(A, "key-00002");
    await expect(sup.userReopenTicket(db, A.tgId, id)).rejects.toThrow("at most 1");
  });
});

describe("owner dashboard, delete, FAQ, categories, settings, reports", () => {
  it("dashboard counts and search by ticket ID, username and Telegram ID", async () => {
    const id = await ticketFor(); await ticketFor(B, "key-00002");
    await sup.ownerUpdateTicket(db, OWNER, id, { priority: "high" });
    const r = await sup.ownerTickets(db, OWNER, {});
    expect(r.stats).toMatchObject({ total: 2, new: 2, high_priority: 1 });
    expect((await sup.ownerTickets(db, OWNER, { q: "@bob" })).tickets).toHaveLength(1);
    expect((await sup.ownerTickets(db, OWNER, { q: "2002" })).tickets).toHaveLength(1);
    expect((await sup.ownerTickets(db, OWNER, { q: id })).tickets.map(t => t.ticket_id)).toEqual([id]);
    expect((await sup.ownerTickets(db, OWNER, { priority: "high" })).tickets).toHaveLength(1);
  });
  it("delete spam removes ticket, messages and files but keeps the audit entry", async () => {
    await sup.createTicket(db, A, input("key-00001"), [{ name: "s.png", type: "image/png", bytes: png }]);
    const id = String(rows["support_tickets"]![0].ticket_id);
    await sup.ownerDeleteTicket(db, OWNER, id);
    expect(rows["support_tickets"]).toHaveLength(0); expect(rows["support_messages"]).toHaveLength(0); expect(files.size).toBe(0);
    expect(rows["support_activity_logs"]!.some(l => l.action === "ticket_deleted")).toBe(true);
  });
  it("FAQ create, edit, duplicate, publish, order, search and delete; users see only published", async () => {
    const f = await sup.saveFaq(db, OWNER, { question: "How to add account?", answer: "Open Accounts", category: "Accounts", published: true, order: 2 });
    await sup.saveFaq(db, OWNER, { question: "Plans?", answer: "Open Plans page", category: "Billing", published: true, order: 1 });
    const copy = await sup.duplicateFaq(db, OWNER, f.id);
    expect(copy).toMatchObject({ published: false, question: "How to add account? (copy)" });
    expect((await sup.publishedFaqs(db)).map(x => x.question)).toEqual(["Plans?", "How to add account?"]);
    expect(await sup.publishedFaqs(db, "account")).toHaveLength(1);
    await sup.saveFaq(db, OWNER, { question: "How to add account?", answer: "Open Accounts", category: "Accounts", published: false, order: 2 }, f.id);
    expect(await sup.publishedFaqs(db)).toHaveLength(1);
    await sup.deleteFaq(db, OWNER, copy.id);
    expect(await sup.ownerFaqs(db, OWNER)).toHaveLength(2);
    await expect(sup.saveFaq(db, OWNER, { question: "x", answer: "", category: "", published: true, order: 0 })).rejects.toThrow();
  });
  it("category create, rename (updates tickets), disable and duplicate protection", async () => {
    const id = await ticketFor();
    const c = await sup.saveCategory(db, OWNER, { name: "VIP Help", enabled: true, order: 20 });
    expect(c.key).toBe("vip-help");
    await expect(sup.saveCategory(db, OWNER, { name: "VIP Help", enabled: true, order: 21 })).rejects.toThrow("already exists");
    await sup.saveCategory(db, OWNER, { name: "Payments & Billing", enabled: true, order: 7 }, "payment-problems");
    expect(rows["support_tickets"]!.find(t => t.ticket_id === id).category_name).toBe("Payments & Billing");
    await sup.saveCategory(db, OWNER, { name: "VIP Help", enabled: false, order: 20 }, "vip-help");
    expect((await sup.enabledCategories(db)).some(x => x.key === "vip-help")).toBe(false);
    const faqCat = await sup.saveCategory(db, OWNER, { name: "Billing", kind: "faq", enabled: true, order: 0 });
    expect(faqCat).toMatchObject({ key: "faq-billing", kind: "faq" });
    expect((await sup.enabledCategories(db)).some(x => x.key === "faq-billing")).toBe(false);
  });
  it("settings save validates input and applies to the user config", async () => {
    const s = await sup.ownerSupportSettings(db, OWNER);
    await expect(sup.saveSupportSettings(db, OWNER, { ...s, ticketPrefix: "bad1" })).rejects.toThrow();
    await expect(sup.saveSupportSettings(db, OWNER, { ...s, allowedTypes: ["application/x-sh"] })).rejects.toThrow();
    await sup.saveSupportSettings(db, OWNER, { ...s, workingHours: "10–7 IST", showFaq: false });
    const cfg = await sup.userSupportConfig(db);
    expect(cfg.workingHours).toBe("10–7 IST"); expect(await sup.publishedFaqs(db)).toEqual([]);
    expect(rows["activity_logs"]!.some(l => l.action === "support_settings_updated")).toBe(true);
  });
  it("reports summarize tickets and response time", async () => {
    const id = await ticketFor();
    rows["support_tickets"]![0].created_at = new Date(Date.now() - 30 * 60000);
    await sup.ownerReply(db, OWNER, id, { message: "Hello", idempotencyKey: "rep-00001" });
    const r = await sup.supportReports(db, OWNER);
    expect(r.total).toBe(1); expect(r.avg_response_minutes).toBe(30); expect(r.by_category["Payment Problems"]).toBe(1); expect(r.daily).toHaveLength(14);
  });
});
