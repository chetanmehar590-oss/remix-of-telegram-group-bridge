import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Headphones, Ticket, MessageCircle, RefreshCw, CheckCircle2, XCircle, Clock, BookOpen, Settings, Zap, Layers, FileText, Search, Send, Pencil, Trash2, Plus, User, RotateCcw, Copy, Paperclip, StickyNote, Tag, BarChart3, AlertTriangle, Inbox, Hourglass } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { DEFAULT_CATEGORIES, PRIORITY_LABEL, STATUS_LABEL, TICKET_PRIORITIES, TICKET_STATUSES, defaultSupportSettings, type SupportSettings, type TicketPriority, type TicketStatus } from "@/lib/backend/support";
import { deleteFaqApi, duplicateFaqApi, newKey, openFile, ownerCategoriesApi, ownerDeleteApi, ownerFaqsApi, ownerNoteApi, ownerReplyApi, ownerTicketApi, ownerTicketsApi, ownerUpdateApi, reportsApi, saveCategoryApi, saveFaqApi, saveSupportSettingsApi, supportSettingsApi, type Faq } from "@/lib/support-api";

export const Route = createFileRoute("/admin_/support")({ head: () => ({ meta: [
  { title: "Support & Help Desk Manager — Yonic Forward Pro Admin" }, { name: "description", content: "Owner support desk: tickets, replies, internal notes, FAQs, categories, settings and reports." },
  { property: "og:title", content: "Support & Help Desk Manager — Yonic Forward Pro Admin" }, { property: "og:description", content: "Manage support tickets, FAQs and support settings shared with the Mini App." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
] }), component: SupportManager });

const tabs = [["Tickets", Ticket], ["FAQ Manager", BookOpen], ["Categories", Tag], ["Support Settings", Settings], ["Auto Reply", Zap], ["Canned Replies", Layers], ["Help Center Page", FileText], ["Reports", BarChart3]] as const;
type Tab = (typeof tabs)[number][0];
const field = "w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm outline-hidden focus:border-primary";
const stColor: Record<TicketStatus, string> = { new: "bg-sky-500/30 text-sky-200", open: "bg-primary/30 text-primary-foreground", pending: "bg-fuchsia-500/30 text-fuchsia-200", in_progress: "bg-gold/30 text-gold", resolved: "bg-success/30 text-success", closed: "bg-destructive/30 text-destructive" };
const prColor: Record<TicketPriority, string> = { urgent: "bg-destructive font-bold text-white", high: "bg-destructive/40", normal: "bg-gold/40", low: "bg-success/40" };
const fmt = (d: string | null | undefined) => d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—";
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const TYPES = [["image/png", "PNG"], ["image/jpeg", "JPEG"], ["image/webp", "WebP"], ["application/pdf", "PDF"], ["text/plain", "Text"]] as const;
function Box({ title, icon, extra, children }: { title: string; icon: ReactNode; extra?: ReactNode; children: ReactNode }) { return <section className="glass min-w-0 rounded-xl p-3"><header className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-bold">{icon}{title}</h2>{extra}</header>{children}</section>; }
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) { return <label className="flex items-center justify-between gap-3 border-b border-border py-2 text-sm"><span className="min-w-0">{label}</span><input type="checkbox" role="switch" aria-label={label} checked={value} onChange={e => onChange(e.target.checked)} className="size-4 shrink-0 accent-primary" /></label>; }

function SupportManager() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("Tickets");
  const [filter, setFilter] = useState<"all" | TicketStatus>("all");
  const [prio, setPrio] = useState<"all" | TicketPriority>("all");
  const [catF, setCatF] = useState("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [reply, setReply] = useState(""); const [replyFiles, setReplyFiles] = useState<File[]>([]); const [replyKey, setReplyKey] = useState(newKey);
  const [note, setNote] = useState(""); const [noteKey, setNoteKey] = useState(newKey);
  const [bulk, setBulk] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<SupportSettings>(defaultSupportSettings);
  const [faqQ, setFaqQ] = useState("");
  const [faqEdit, setFaqEdit] = useState<{ id?: string; question: string; answer: string; category: string; published: boolean; order: number } | null>(null);
  const [catEdit, setCatEdit] = useState<{ key?: string; kind: string; name: string; enabled: boolean; order: number } | null>(null);
  const [canned, setCanned] = useState({ title: "", text: "" });

  const listQ = useQuery({ queryKey: ["admin-support", "tickets", filter, prio, catF, q], queryFn: () => ownerTicketsApi({ status: filter, priority: prio, category: catF, q }), refetchInterval: 20000, retry: false });
  const detailQ = useQuery({ queryKey: ["admin-support", "ticket", activeId], queryFn: () => ownerTicketApi(activeId!), enabled: !!activeId, refetchInterval: 15000, retry: false });
  const catsQ = useQuery({ queryKey: ["admin-support", "categories"], queryFn: ownerCategoriesApi, retry: false });
  const faqsQ = useQuery({ queryKey: ["admin-support", "faqs", faqQ], queryFn: () => ownerFaqsApi(faqQ), enabled: tab === "FAQ Manager", retry: false });
  const setQ2 = useQuery({ queryKey: ["admin-support", "settings"], queryFn: supportSettingsApi, retry: false });
  const repQ = useQuery({ queryKey: ["admin-support", "reports"], queryFn: reportsApi, enabled: tab === "Reports", retry: false });
  useEffect(() => { if (setQ2.data) setDraft(setQ2.data); }, [setQ2.data]);
  const settings = setQ2.data;
  const list = listQ.data?.tickets ?? [];
  const st = listQ.data?.stats;
  const active = detailQ.data;
  const ticketCats = (catsQ.data ?? []).filter(c => c.kind !== "faq");
  const faqCats = (catsQ.data ?? []).filter(c => c.kind === "faq");
  useEffect(() => { if (!activeId && list[0]) setActiveId(list[0].ticket_id); }, [activeId, list]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-support"] });
  const run = useMutation({ mutationFn: async ({ fn }: { fn: () => Promise<unknown>; ok: string }) => fn(), onSuccess: (_d, v) => { setNotice(v.ok); refresh(); }, onError: e => setNotice(errText(e)) });
  const go = (fn: () => Promise<unknown>, ok: string) => run.mutate({ fn, ok });

  const stats = [["Total Tickets", st?.total, Ticket, "stat-blue"], ["New", st?.new, Inbox, "stat-green"], ["Open", st?.open, MessageCircle, "stat-green"], ["Pending", st?.pending, Hourglass, "stat-pink"], ["In Progress", st?.in_progress, RefreshCw, "stat-gold"],
    ["Resolved", st?.resolved, CheckCircle2, "stat-purple"], ["Closed", st?.closed, XCircle, "stat-pink"], ["High Priority", st?.high_priority, AlertTriangle, "stat-pink"], ["Avg. Response", st ? (st.avg_response_minutes === null ? "—" : `${st.avg_response_minutes} min`) : undefined, Clock, "stat-blue"]] as const;
  const applyBulk = () => {
    if (!sel.length || !bulk) return setNotice("Select tickets and an action");
    const [kind, val] = bulk.split(":") as [string, string];
    if (kind === "delete" && !window.confirm(`Permanently delete ${sel.length} ticket(s) as spam?`)) return;
    const ids = [...sel];
    go(async () => { for (const id of ids) { if (kind === "delete") await ownerDeleteApi(id); else await ownerUpdateApi(id, kind === "status" ? { status: val as TicketStatus } : { priority: val as TicketPriority }); } }, `Bulk action applied to ${ids.length} ticket(s)`);
    setSel([]); if (kind === "delete" && activeId && ids.includes(activeId)) setActiveId(null);
  };
  const saveSettings = (next: SupportSettings, ok: string) => go(() => saveSupportSettingsApi(next), ok);
  const update = (patch: Parameters<typeof ownerUpdateApi>[1], ok: string) => activeId && go(() => ownerUpdateApi(activeId, patch), ok);
  const authError = listQ.isError ? errText(listQ.error) : "";

  return (
    <AdminShell>
      <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4">
        <Headphones className="size-14 shrink-0 text-primary" />
        <div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold italic">Support & Help Desk Manager</h1><p className="text-sm text-muted-foreground">Manage user support, tickets, replies, FAQs and help center from one place. Replies appear in the user's Mini App ticket and inbox notification.</p></div>
      </section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{stats.map(([l, v, I, k]) => <div key={l} className="glass flex items-center gap-3 rounded-xl p-3"><div className={`${k} grid size-11 shrink-0 place-items-center rounded-xl`}><I className="size-5" /></div><div className="min-w-0"><p className="truncate text-xs">{l}</p><p className="text-lg font-bold">{v ?? "—"}</p></div></div>)}</div>
      <nav className="flex gap-2 overflow-x-auto">{tabs.map(([l, I]) => <button key={l} onClick={() => { setTab(l); if (settings) setDraft(settings); }} className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm ${tab === l ? "btn-glow" : "glass"}`}><I className="size-4" />{l}</button>)}</nav>
      {notice && <p role="status" className="rounded-lg border border-primary p-2 text-sm">{notice}</p>}
      {authError && <p role="alert" className="rounded-lg border border-destructive p-2 text-sm">{authError} — Owner sign-in through Telegram is required to manage support.</p>}

      {tab === "Tickets" && <div className="grid gap-3 xl:grid-cols-[1.4fr_1fr_0.8fr]">
        <Box title={`Support Tickets (${list.length})`} icon={<Ticket className="size-5" />}>
          <label className="mb-2 flex items-center gap-2 rounded-md border border-border px-2"><Search className="size-4" /><input aria-label="Search tickets" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by Ticket ID, Telegram ID, username…" className="w-full bg-transparent py-2 text-sm outline-hidden" /></label>
          <div className="mb-2 flex gap-1.5 overflow-x-auto">{(["all", ...TICKET_STATUSES] as const).map(f => <button key={f} onClick={() => setFilter(f)} className={`shrink-0 rounded-full px-3 py-1 text-xs ${filter === f ? "btn-glow" : "border border-border"}`}>{f === "all" ? "All" : STATUS_LABEL[f]}{st ? ` (${f === "all" ? st.total : st[f]})` : ""}</button>)}</div>
          <div className="mb-2 grid grid-cols-2 gap-2"><select aria-label="Filter priority" value={prio} onChange={e => setPrio(e.target.value as typeof prio)} className={field}><option value="all">All priorities</option>{TICKET_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select><select aria-label="Filter category" value={catF} onChange={e => setCatF(e.target.value)} className={field}><option value="all">All categories</option>{ticketCats.map(c => <option key={c.key} value={c.key}>{c.name}</option>)}</select></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-xs"><thead><tr className="border-b border-border text-left"><th className="py-1"><input type="checkbox" aria-label="Select all tickets" checked={list.length > 0 && list.every(t => sel.includes(t.ticket_id))} onChange={e => setSel(e.target.checked ? list.map(t => t.ticket_id) : [])} /></th><th>ID</th><th>User</th><th>Subject</th><th>Priority</th><th>Time</th><th>Status</th></tr></thead>
            <tbody>{list.map(t => <tr key={t.ticket_id} onClick={() => setActiveId(t.ticket_id)} className={`cursor-pointer border-b border-border/50 ${t.ticket_id === activeId ? "bg-primary/15" : ""} ${t.priority === "urgent" ? "border-l-2 border-l-destructive" : ""}`}><td className="py-1.5" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`Select ticket ${t.ticket_id}`} checked={sel.includes(t.ticket_id)} onChange={e => setSel(e.target.checked ? [...sel, t.ticket_id] : sel.filter(x => x !== t.ticket_id))} /></td><td className="whitespace-nowrap">{t.ticket_id}</td><td>{t.username ? `@${t.username}` : t.telegram_id}</td><td>{t.subject}</td><td><span className={`rounded px-1.5 ${prColor[t.priority]}`}>{PRIORITY_LABEL[t.priority]}</span></td><td className="whitespace-nowrap">{fmt(t.created_at)}</td><td><span className={`whitespace-nowrap rounded-full px-2 ${stColor[t.status]}`}>{STATUS_LABEL[t.status]}</span></td></tr>)}</tbody></table>{!list.length && <p className="p-3 text-center text-sm text-muted-foreground">{listQ.isLoading ? "Loading…" : "No tickets found"}</p>}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span>Bulk Actions:</span><select aria-label="Bulk action" value={bulk} onChange={e => setBulk(e.target.value)} className={`${field} w-auto`}><option value="">Select Action</option>{TICKET_STATUSES.map(x => <option key={x} value={`status:${x}`}>Mark {STATUS_LABEL[x]}</option>)}{TICKET_PRIORITIES.map(x => <option key={x} value={`priority:${x}`}>Priority {PRIORITY_LABEL[x]}</option>)}<option value="delete:">Delete Spam</option></select><button onClick={applyBulk} className="btn-glow rounded-md px-3 py-1.5">Apply</button></div>
        </Box>
        <Box title={active ? `Ticket ${active.ticket.ticket_id}` : "Ticket"} icon={<MessageCircle className="size-5" />} extra={active && <span className={`rounded-full px-2 text-xs ${stColor[active.ticket.status]}`}>{STATUS_LABEL[active.ticket.status]}</span>}>
          {active ? <>
            <p className="mb-2 text-sm"><b>{active.ticket.username ? `@${active.ticket.username}` : "No username"}</b> · ID {active.ticket.telegram_id} · <span className="rounded bg-primary/30 px-1">{active.ticket.category_name}</span> · {active.ticket.subject}</p>
            <div className="max-h-80 space-y-2 overflow-y-auto">{active.messages.map(m => <div key={m.message_id} className={`max-w-[85%] whitespace-pre-wrap rounded-xl p-2 text-sm ${m.internal ? "mx-auto border border-dashed border-gold bg-gold/10" : m.sender_type === "user" ? "glass" : "ml-auto bg-primary/40"}`}>{m.internal && <p className="text-[10px] text-gold">Internal note — hidden from user</p>}{m.sender_type === "system" && <p className="text-[10px] text-gold">Auto Reply</p>}{m.message}{m.attachments.map(a => <button key={a.file_id} onClick={() => openFile(a.file_id).catch(e => setNotice(errText(e)))} className="mt-1 flex items-center gap-1 text-xs underline"><Paperclip className="size-3" />{a.name}</button>)}<p className="text-right text-[10px] text-muted-foreground">{fmt(m.created_at)}</p></div>)}</div>
            <select aria-label="Canned reply" value="" onChange={e => setReply(e.target.value)} className={`${field} mt-2`}><option value="">Insert canned reply…</option>{(settings?.cannedReplies ?? []).map((c, i) => <option key={i} value={c.text}>{c.title}</option>)}</select>
            <div className="mt-2 flex gap-2"><textarea aria-label="Type your reply" value={reply} onChange={e => setReply(e.target.value)} rows={2} placeholder="Type your reply…" className={field} /><button aria-label="Send reply" disabled={run.isPending} onClick={() => (reply.trim() || replyFiles.length) ? go(async () => { await ownerReplyApi(active.ticket.ticket_id, reply, replyKey, replyFiles); setReply(""); setReplyFiles([]); setReplyKey(newKey()); }, "Reply sent to the user's ticket") : setNotice("Reply cannot be empty")} className="btn-glow grid size-11 shrink-0 place-items-center rounded-lg"><Send className="size-5" /></button></div>
            <label className="mt-1 flex cursor-pointer items-center gap-1 text-xs"><Paperclip className="size-3.5" />{replyFiles.length ? replyFiles.map(f => f.name).join(", ") : "Upload attachments"}<input type="file" multiple accept={(settings?.allowedTypes ?? []).join(",")} className="hidden" onChange={e => setReplyFiles(Array.from(e.target.files ?? []).slice(0, 3))} /></label>
            <div className="mt-3 flex gap-2"><textarea aria-label="Internal note" value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Internal note (only you can see this)…" className={field} /><button aria-label="Add internal note" onClick={() => note.trim() ? go(async () => { await ownerNoteApi(active.ticket.ticket_id, note, noteKey); setNote(""); setNoteKey(newKey()); }, "Internal note added") : setNotice("Note cannot be empty")} className="grid size-11 shrink-0 place-items-center rounded-lg border border-gold"><StickyNote className="size-5 text-gold" /></button></div>
          </> : <p className="text-sm text-muted-foreground">{detailQ.isError ? errText(detailQ.error) : "Select a ticket"}</p>}
        </Box>
        <div className="space-y-3">
          <Box title="User & Ticket Info" icon={<User className="size-5" />}>{active && <ul className="space-y-1 text-sm"><li><b>{active.ticket.username ? `@${active.ticket.username}` : "—"}</b></li><li>Telegram ID: {active.ticket.telegram_id}</li><li>Created: {fmt(active.ticket.created_at)}</li><li>First response: {fmt(active.ticket.first_response_at)}</li><li>Tickets: {active.user_history.length}</li><li className="pt-1 text-xs text-muted-foreground">History: {active.user_history.map(t => `${t.ticket_id} ${STATUS_LABEL[t.status]}`).join(", ")}</li><li className="pt-1"><Link to="/users" className="text-primary underline">View Profile</Link></li>
            <li className="pt-2 text-xs font-bold">Activity</li>{active.activity.slice(0, 8).map((a, i) => <li key={i} className="text-xs text-muted-foreground">{fmt(a.created_at)} · {a.actor_type} · {a.action.replace(/_/g, " ")}</li>)}</ul>}</Box>
          <Box title="Quick Actions" icon={<Zap className="size-5 text-gold" />}>{active && <div className="grid gap-2 text-sm">
            <button onClick={() => update({ status: "resolved" }, "Marked as Resolved")} className="rounded-md bg-success/30 p-2">Resolve Ticket</button>
            <button onClick={() => update({ status: "in_progress" }, "Moved to In Progress")} className="rounded-md bg-gold/30 p-2">Move to In Progress</button>
            <button onClick={() => update({ status: "pending" }, "Marked Pending (waiting for user)")} className="rounded-md bg-fuchsia-500/30 p-2">Mark Pending</button>
            <button onClick={() => update({ status: "open" }, "Ticket reopened")} className="flex items-center justify-center gap-1 rounded-md bg-primary/30 p-2"><RotateCcw className="size-4" />Reopen</button>
            <button onClick={() => update({ status: "closed" }, "Ticket closed")} className="rounded-md bg-destructive/30 p-2">Close Ticket</button>
            <select aria-label="Ticket status" value={active.ticket.status} onChange={e => update({ status: e.target.value as TicketStatus }, "Status updated")} className={field}>{TICKET_STATUSES.map(p => <option key={p} value={p}>{STATUS_LABEL[p]}</option>)}</select>
            <select aria-label="Ticket priority" value={active.ticket.priority} onChange={e => update({ priority: e.target.value as TicketPriority }, "Priority updated")} className={field}>{TICKET_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select>
            <select aria-label="Ticket category" value={active.ticket.category} onChange={e => update({ category: e.target.value }, "Category updated")} className={field}>{ticketCats.map(c => <option key={c.key} value={c.key}>{c.name}</option>)}</select>
            <button onClick={() => { if (window.confirm(`Permanently delete ${active.ticket.ticket_id} as spam?`)) { const id = active.ticket.ticket_id; setActiveId(null); go(() => ownerDeleteApi(id), "Spam ticket deleted"); } }} className="flex items-center justify-center gap-1 rounded-md border border-destructive p-2 text-destructive"><Trash2 className="size-4" />Delete Spam</button>
          </div>}</Box>
        </div>
      </div>}

      {tab === "FAQ Manager" && <Box title={`FAQ / Help Center Manager (${faqsQ.data?.length ?? 0})`} icon={<BookOpen className="size-5" />} extra={<button onClick={() => setFaqEdit({ question: "", answer: "", category: faqCats[0]?.name ?? "General", published: true, order: (faqsQ.data?.length ?? 0) + 1 })} className="btn-glow flex items-center gap-1 rounded-md px-3 py-1 text-sm"><Plus className="size-4" />Add FAQ</button>}>
        <label className="mb-2 flex items-center gap-2 rounded-md border border-border px-2"><Search className="size-4" /><input aria-label="Search FAQs" value={faqQ} onChange={e => setFaqQ(e.target.value)} placeholder="Search FAQs…" className="w-full bg-transparent py-2 text-sm outline-hidden" /></label>
        {faqEdit && <div className="mb-3 space-y-2 rounded-lg border border-primary p-2"><input aria-label="FAQ question" value={faqEdit.question} onChange={e => setFaqEdit({ ...faqEdit, question: e.target.value })} placeholder="Question" className={field} /><textarea aria-label="FAQ answer" value={faqEdit.answer} onChange={e => setFaqEdit({ ...faqEdit, answer: e.target.value })} placeholder="Answer" rows={3} className={field} />
          <div className="grid grid-cols-2 gap-2"><select aria-label="FAQ category" value={faqEdit.category} onChange={e => setFaqEdit({ ...faqEdit, category: e.target.value })} className={field}>{[...new Set(["General", ...faqCats.map(c => c.name), faqEdit.category])].map(c => <option key={c}>{c}</option>)}</select><input aria-label="Display order" type="number" min={0} value={faqEdit.order} onChange={e => setFaqEdit({ ...faqEdit, order: Number(e.target.value) })} className={field} /></div>
          <Toggle label="Published" value={faqEdit.published} onChange={v => setFaqEdit({ ...faqEdit, published: v })} /><div className="flex gap-2"><button onClick={() => { const { id, ...f } = faqEdit; go(async () => { await saveFaqApi(f, id); setFaqEdit(null); }, "FAQ saved — Mini App updated"); }} className="btn-glow rounded-md px-3 py-1.5 text-sm">Save FAQ</button><button onClick={() => setFaqEdit(null)} className="rounded-md border border-border px-3 py-1.5 text-sm">Cancel</button></div></div>}
        <ul className="space-y-1.5">{(faqsQ.data ?? []).map((f: Faq) => <li key={f.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border py-1.5 text-sm"><span className="min-w-0"><b>{f.order}. {f.question}</b><span className="block truncate text-xs text-muted-foreground">{f.category} · {f.answer}</span></span><span className="flex items-center gap-1.5">
          <button onClick={() => go(() => saveFaqApi({ question: f.question, answer: f.answer, category: f.category, published: !f.published, order: f.order ?? 0 }, f.id), f.published ? "FAQ unpublished" : "FAQ published")} className={`rounded-full px-2 text-xs ${f.published ? "bg-success/30 text-success" : "bg-muted"}`}>{f.published ? "Published" : "Draft"}</button>
          <button aria-label={`Edit FAQ ${f.question}`} onClick={() => setFaqEdit({ id: f.id, question: f.question, answer: f.answer, category: f.category, published: !!f.published, order: f.order ?? 0 })}><Pencil className="size-4" /></button>
          <button aria-label={`Duplicate FAQ ${f.question}`} onClick={() => go(() => duplicateFaqApi(f.id), "FAQ duplicated as draft")}><Copy className="size-4" /></button>
          <button aria-label={`Delete FAQ ${f.question}`} onClick={() => window.confirm("Delete this FAQ?") && go(() => deleteFaqApi(f.id), "FAQ deleted")}><Trash2 className="size-4 text-destructive" /></button></span></li>)}</ul>
        {!faqsQ.data?.length && <p className="p-3 text-center text-sm text-muted-foreground">{faqsQ.isLoading ? "Loading…" : faqsQ.isError ? errText(faqsQ.error) : "No FAQs yet"}</p>}
      </Box>}

      {tab === "Categories" && <Box title="Ticket & FAQ Categories" icon={<Tag className="size-5" />} extra={<div className="flex gap-2"><button onClick={() => setCatEdit({ kind: "ticket", name: "", enabled: true, order: ticketCats.length })} className="btn-glow flex items-center gap-1 rounded-md px-3 py-1 text-sm"><Plus className="size-4" />Ticket Category</button><button onClick={() => setCatEdit({ kind: "faq", name: "", enabled: true, order: faqCats.length })} className="glass flex items-center gap-1 rounded-md px-3 py-1 text-sm"><Plus className="size-4" />FAQ Category</button></div>}>
        {catEdit && <div className="mb-3 grid gap-2 rounded-lg border border-primary p-2 sm:grid-cols-[2fr_1fr_auto_auto]"><input aria-label="Category name" value={catEdit.name} onChange={e => setCatEdit({ ...catEdit, name: e.target.value })} placeholder={`${catEdit.kind === "faq" ? "FAQ" : "Ticket"} category name`} className={field} /><input aria-label="Category order" type="number" min={0} value={catEdit.order} onChange={e => setCatEdit({ ...catEdit, order: Number(e.target.value) })} className={field} /><button onClick={() => { const { key, ...c } = catEdit; go(async () => { await saveCategoryApi(c, key); setCatEdit(null); }, "Category saved"); }} className="btn-glow rounded-md px-3 text-sm">Save</button><button onClick={() => setCatEdit(null)} className="rounded-md border border-border px-3 text-sm">Cancel</button></div>}
        <ul className="space-y-1.5">{(catsQ.data ?? []).map(c => <li key={c.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border py-1.5 text-sm"><span className="min-w-0"><b>{c.name}</b><span className="block text-xs text-muted-foreground">{c.kind === "faq" ? "FAQ category" : "Ticket category"} · order {c.order}</span></span><span className="flex items-center gap-1.5"><button onClick={() => go(() => saveCategoryApi({ name: c.name, enabled: !c.enabled, order: c.order }, c.key), c.enabled ? "Category disabled" : "Category enabled")} className={`rounded-full px-2 text-xs ${c.enabled ? "bg-success/30 text-success" : "bg-muted"}`}>{c.enabled ? "Enabled" : "Disabled"}</button><button aria-label={`Edit category ${c.name}`} onClick={() => setCatEdit({ key: c.key, kind: c.kind, name: c.name, enabled: c.enabled, order: c.order })}><Pencil className="size-4" /></button></span></li>)}</ul>
        {!catsQ.data?.length && <p className="p-3 text-center text-sm text-muted-foreground">{catsQ.isError ? errText(catsQ.error) : `Default categories (${DEFAULT_CATEGORIES.length}) are created on first use.`}</p>}
      </Box>}

      {tab === "Support Settings" && <Box title="Support Settings" icon={<Settings className="size-5" />}>
        <Toggle label="Enable Support System" value={draft.enabled} onChange={v => setDraft({ ...draft, enabled: v })} />
        <Toggle label="Allow Users to Create Tickets" value={draft.newTickets} onChange={v => setDraft({ ...draft, newTickets: v })} />
        <Toggle label="Auto Reply (Initial Response)" value={draft.autoReplyOn} onChange={v => setDraft({ ...draft, autoReplyOn: v })} />
        <Toggle label="Show Help / FAQ Page to Users" value={draft.showFaq} onChange={v => setDraft({ ...draft, showFaq: v })} />
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">Maximum Open Tickets Per User<input aria-label="Maximum Open Tickets Per User" type="number" min={1} max={50} value={draft.maxOpenPerUser} onChange={e => setDraft({ ...draft, maxOpenPerUser: Number(e.target.value) })} className={`${field} mt-1`} /></label>
          <label className="block text-sm">Maximum Attachment Size (MB)<input aria-label="Maximum Attachment Size" type="number" min={0.1} max={20} step={0.1} value={draft.maxAttachmentMb} onChange={e => setDraft({ ...draft, maxAttachmentMb: Number(e.target.value) })} className={`${field} mt-1`} /></label>
          <label className="block text-sm">Default Ticket Priority<select aria-label="Default Ticket Priority" value={draft.defaultPriority} onChange={e => setDraft({ ...draft, defaultPriority: e.target.value as TicketPriority })} className={`${field} mt-1`}>{TICKET_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select></label>
          <label className="block text-sm">Automatic Ticket Number Prefix<input aria-label="Ticket Number Prefix" value={draft.ticketPrefix} onChange={e => setDraft({ ...draft, ticketPrefix: e.target.value.toUpperCase() })} className={`${field} mt-1`} /><span className="text-xs text-muted-foreground">e.g. {draft.ticketPrefix}-000123</span></label>
          <label className="block text-sm">Auto-Close Resolved Tickets After (days, 0 = off)<input aria-label="Auto-close days" type="number" min={0} max={365} value={draft.autoCloseDays} onChange={e => setDraft({ ...draft, autoCloseDays: Number(e.target.value) })} className={`${field} mt-1`} /></label>
          <label className="block text-sm">Support Working Hours<input aria-label="Support Working Hours" value={draft.workingHours} onChange={e => setDraft({ ...draft, workingHours: e.target.value })} placeholder="Mon–Sat, 10 AM – 7 PM IST" className={`${field} mt-1`} /></label>
        </div>
        <fieldset className="mt-2 text-sm"><legend>Allowed Attachment Types</legend><div className="mt-1 flex flex-wrap gap-3">{TYPES.map(([t, l]) => <label key={t} className="flex items-center gap-1"><input type="checkbox" checked={draft.allowedTypes.includes(t)} onChange={e => setDraft({ ...draft, allowedTypes: e.target.checked ? [...draft.allowedTypes, t] : draft.allowedTypes.filter(x => x !== t) })} />{l}</label>)}</div></fieldset>
        <label className="mt-2 block text-sm">Support Username<input aria-label="Support Username" value={draft.supportUsername} onChange={e => setDraft({ ...draft, supportUsername: e.target.value })} placeholder="@your_support" className={`${field} mt-1`} /></label>
        <label className="mt-2 block text-sm">Support Welcome Message<textarea aria-label="Support Welcome Message" value={draft.welcomeMessage} onChange={e => setDraft({ ...draft, welcomeMessage: e.target.value })} rows={3} className={`${field} mt-1`} /></label>
        <button onClick={() => saveSettings(draft, "Support settings saved — Mini App updated")} className="btn-glow mt-3 rounded-md px-4 py-2 text-sm">Save Settings</button>
      </Box>}

      {tab === "Auto Reply" && <Box title="Support Response Message (Auto Reply)" icon={<Zap className="size-5" />}>
        <Toggle label="Auto Reply ON" value={draft.autoReplyOn} onChange={v => setDraft({ ...draft, autoReplyOn: v })} />
        <textarea aria-label="Auto reply message" value={draft.responseMessage} onChange={e => setDraft({ ...draft, responseMessage: e.target.value })} rows={6} placeholder="Message added to every new ticket" className={`${field} mt-2`} />
        <button onClick={() => saveSettings(draft, "Auto reply saved — applies to new tickets")} className="btn-glow mt-3 rounded-md px-4 py-2 text-sm">Save Auto Reply</button>
      </Box>}

      {tab === "Canned Replies" && <Box title="Canned Replies" icon={<Layers className="size-5" />}>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_2fr_auto]"><input aria-label="Canned reply title" value={canned.title} onChange={e => setCanned({ ...canned, title: e.target.value })} placeholder="Title" className={field} /><input aria-label="Canned reply text" value={canned.text} onChange={e => setCanned({ ...canned, text: e.target.value })} placeholder="Reply text" className={field} /><button onClick={() => settings && go(async () => { await saveSupportSettingsApi({ ...settings, cannedReplies: [...settings.cannedReplies, canned] }); setCanned({ title: "", text: "" }); }, "Canned reply added")} className="btn-glow rounded-md px-3 text-sm">Add</button></div>
        <ul className="space-y-1.5">{(settings?.cannedReplies ?? []).map((c, i) => <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-b border-border py-1.5 text-sm"><span className="min-w-0"><b>{c.title}</b><span className="block text-xs text-muted-foreground">{c.text}</span></span><button aria-label={`Delete ${c.title}`} onClick={() => settings && go(() => saveSupportSettingsApi({ ...settings, cannedReplies: settings.cannedReplies.filter((_, j) => j !== i) }), "Canned reply deleted")}><Trash2 className="size-4 text-destructive" /></button></li>)}</ul>
      </Box>}

      {tab === "Help Center Page" && <Box title="Help Center Content" icon={<FileText className="size-5" />}>
        <label className="block text-sm">Heading<input aria-label="Help heading" value={draft.helpTitle} onChange={e => setDraft({ ...draft, helpTitle: e.target.value })} className={`${field} mt-1`} /></label>
        <label className="mt-2 block text-sm">Content<textarea aria-label="Help content" value={draft.helpBody} onChange={e => setDraft({ ...draft, helpBody: e.target.value })} rows={5} className={`${field} mt-1`} /></label>
        <button onClick={() => saveSettings(draft, "Help Center saved — Mini App updated")} className="btn-glow mt-3 rounded-md px-4 py-2 text-sm">Save Help Center</button>
        <Link to="/support" className="ml-3 text-sm text-primary underline">Open Mini App Support</Link>
      </Box>}

      {tab === "Reports" && <Box title="Support Reports" icon={<BarChart3 className="size-5" />}>
        {repQ.data ? <div className="grid gap-3 md:grid-cols-2">
          <div className="text-sm"><p>Total tickets: <b>{repQ.data.total}</b></p><p>Average first response: <b>{repQ.data.avg_response_minutes ?? "—"}</b> min</p><p>Average resolution: <b>{repQ.data.avg_resolution_hours ?? "—"}</b> hours</p>
            <p className="mt-2 font-bold">By status</p>{Object.entries(repQ.data.by_status).map(([k, v]) => <p key={k} className="text-xs">{STATUS_LABEL[k as TicketStatus] ?? k}: {v}</p>)}
            <p className="mt-2 font-bold">By priority</p>{Object.entries(repQ.data.by_priority).map(([k, v]) => <p key={k} className="text-xs">{PRIORITY_LABEL[k as TicketPriority] ?? k}: {v}</p>)}</div>
          <div className="text-sm"><p className="font-bold">By category</p>{Object.entries(repQ.data.by_category).map(([k, v]) => <p key={k} className="text-xs">{k}: {v}</p>)}
            <p className="mt-2 font-bold">New tickets (last 14 days)</p><div className="flex h-20 items-end gap-1">{repQ.data.daily.map(d => <div key={d.date} title={`${d.date}: ${d.created}`} className="flex-1 rounded-t bg-primary" style={{ height: `${Math.max(4, (d.created / Math.max(1, ...repQ.data.daily.map(x => x.created))) * 100)}%` }} />)}</div></div>
          <div className="md:col-span-2"><p className="font-bold text-sm">Recent support activity</p><ul className="max-h-60 overflow-y-auto text-xs">{repQ.data.activity.map((a, i) => <li key={i} className="border-b border-border/50 py-1">{fmt(a.created_at)} · {a.ticket_id ?? "settings"} · {a.actor_type} · {a.action.replace(/_/g, " ")}</li>)}</ul></div>
        </div> : <p className="text-sm text-muted-foreground">{repQ.isError ? errText(repQ.error) : "Loading…"}</p>}
      </Box>}
    </AdminShell>
  );
}
