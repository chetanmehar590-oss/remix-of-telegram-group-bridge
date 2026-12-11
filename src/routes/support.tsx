import { PageContent } from "@/components/MiniAppContent";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Headphones, Crown, Bell, User, Plus, List, HelpCircle, BookOpen, Send, Users, Mail, MessageCircle, Ticket, Paperclip, Rocket, Settings, ArrowLeftRight, Layers, CreditCard, PlayCircle, ChevronDown, Activity, Search, X, RotateCcw, ShieldCheck, CheckCircle2 } from "lucide-react";
import { AppMenu } from "@/components/AppMenu";
import { telegramInitData } from "@/lib/api-client";
import { STATUS_LABEL, type TicketStatus } from "@/lib/backend/support";
import { closeTicketApi, createTicketApi, faqsApi, myTicket, myTickets, newKey, openFile, reopenTicketApi, sendMessageApi, supportConfig } from "@/lib/support-api";

export const Route = createFileRoute("/support")({
  head: () => ({
    meta: [
      { title: "Support Center — Yonic Forward Pro" },
      { name: "description", content: "Get help, create tickets, read FAQs and contact the support team." },
      { property: "og:title", content: "Support Center — Yonic Forward Pro" },
      { property: "og:description", content: "Get help, create tickets, read FAQs and contact the support team." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SupportPage,
});

const ST: Record<TicketStatus, string> = { new: "border-sky-400 text-sky-300", open: "border-sky-400 text-sky-300", pending: "border-fuchsia-400 text-fuchsia-300", in_progress: "border-gold text-gold", resolved: "border-success text-success", closed: "border-destructive text-destructive" };
const GUIDES: [string, typeof Rocket][] = [["Getting Started", Rocket], ["Setup Accounts", Settings], ["How to Forward", ArrowLeftRight], ["Speed & Limits", Layers], ["Payment & Plans", CreditCard], ["Video Tutorials", PlayCircle]];
const SYS = ["Forwarding System", "Payment & Wallet", "Account Login", "API & Services", "Website / Mini App"];
const FILTERS = [["all", "All"], ["open", "Open"], ["pending", "Pending"], ["resolved", "Resolved"], ["closed", "Closed"]] as const;
const fmt = (d: string | null | undefined) => d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—";
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

function SupportPage() {
  const [tab, setTab] = useState("Support");
  const [inTelegram, setInTelegram] = useState(false);
  useEffect(() => { setInTelegram(!!telegramInitData()); }, []);
  const qc = useQueryClient();
  const cfgQ = useQuery({ queryKey: ["support", "config"], queryFn: supportConfig, enabled: inTelegram, refetchInterval: 30000, retry: false });
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const listQ = useQuery({ queryKey: ["support", "tickets", filter, search], queryFn: () => myTickets(filter, search), enabled: inTelegram && !!cfgQ.data, refetchInterval: 1000, retry: false });
  const [faqQuery, setFaqQuery] = useState("");
  const faqQ = useQuery({ queryKey: ["support", "faqs", faqQuery], queryFn: () => faqsApi(faqQuery), enabled: inTelegram && !!cfgQ.data, retry: false });
  const [activeId, setActiveId] = useState<string | null>(null);
  const detailQ = useQuery({ queryKey: ["support", "ticket", activeId], queryFn: () => myTicket(activeId!), enabled: inTelegram && !!activeId, refetchInterval: 1000, retry: false });
  const cfg = cfgQ.data;
  const tickets = listQ.data ?? [];
  const faqs = faqQ.data ?? [];
  const supportUser = cfg?.supportUsername || "";
  const tgLink = supportUser ? `https://t.me/${supportUser.slice(1)}` : "";
  const [category, setCategory] = useState("");
  const [subject, setSubject] = useState("");
  const [msg, setMsg] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [createKey, setCreateKey] = useState(newKey);
  const [reply, setReply] = useState("");
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [replyKey, setReplyKey] = useState(newKey);
  const [open, setOpen] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const box = "glass rounded-2xl p-3";
  const refresh = () => qc.invalidateQueries({ queryKey: ["support"] });

  const create = useMutation({ mutationFn: () => createTicketApi({ subject, category, message: msg, idempotencyKey: createKey }, files),
    onSuccess: (r) => { setSubject(""); setMsg(""); setFiles([]); setCategory(""); setCreateKey(newKey()); setNotice(`Ticket ${r.ticket.ticket_id} created`); setActiveId(r.ticket.ticket_id); refresh(); },
    onError: (e) => setNotice(errText(e)) });
  const send = useMutation({ mutationFn: () => sendMessageApi(activeId!, reply, replyKey, replyFiles),
    onSuccess: () => { setReply(""); setReplyFiles([]); setReplyKey(newKey()); refresh(); }, onError: (e) => setNotice(errText(e)) });
  const act = useMutation({ mutationFn: (kind: "close" | "reopen") => (kind === "close" ? closeTicketApi(activeId!) : reopenTicketApi(activeId!)),
    onSuccess: (t) => { setNotice(`Ticket ${t.ticket_id} is now ${STATUS_LABEL[t.status]}`); refresh(); }, onError: (e) => setNotice(errText(e)) });
  const submit = () => {
    if (!category) return setNotice("Select an issue type");
    if (subject.trim().length < 3) return setNotice("Enter a short subject");
    if (msg.trim().length < 5) return setNotice("Describe your issue in detail");
    create.mutate();
  };
  const pickFiles = (list: FileList | null, set: (f: File[]) => void) => {
    const arr = Array.from(list ?? []).slice(0, 3);
    if (cfg && arr.some(f => !cfg.allowedTypes.includes(f.type) || f.size > cfg.maxAttachmentMb * 1024 * 1024)) { setNotice(`Allowed: ${cfg.allowedTypes.map(t => t.split("/")[1]).join(", ")} up to ${cfg.maxAttachmentMb} MB`); return; }
    set(arr);
  };
  const detail = detailQ.data;

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <Headphones className="size-9 shrink-0" />
          <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-black italic">Support Center & Help Desk</h1><p className="truncate text-[10px] text-muted-foreground">Get Help, Solve Issues & Contact Our Team</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-2 py-1 text-xs font-bold"><Crown className="size-4 text-gold" /> PRO</span>
          <Bell className="size-5 shrink-0" /><User className="size-5 shrink-0" />
        </header><PageContent slot="Help Center" /><PageContent slot="Support Page" />

        <nav className="flex gap-1.5 overflow-x-auto">
          {([["Support", Headphones], ["Create Ticket", Plus], ["My Tickets", List], ["FAQ", HelpCircle], ["Guides", BookOpen], ["Contact Us", Send]] as const).map(([k, I]) => (
            <button key={k} onClick={() => { setTab(k); document.getElementById(`sup-${k.replace(/\s/g, "")}`)?.scrollIntoView({ behavior: "smooth" }); }} className={`flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-[11px] ${tab === k ? "btn-glow" : "glass"}`}><I className="size-4" />{k}</button>
          ))}
        </nav>

        <section id="sup-Support" className="glass relative overflow-hidden rounded-2xl p-4">
          <h2 className="text-2xl font-black italic">{cfg?.helpTitle || "We're Here to Help You!"}</h2>
          {cfg?.welcomeMessage && <p className="mt-1 max-w-[75%] whitespace-pre-wrap text-xs text-muted-foreground">{cfg.welcomeMessage}</p>}
          {cfg?.helpBody && <p className="mt-1 max-w-[75%] whitespace-pre-wrap text-[11px]">{cfg.helpBody}</p>}
          {cfg?.workingHours && <p className="mt-1 max-w-[75%] text-[11px] text-gold">Working hours: {cfg.workingHours}</p>}
          <MessageCircle className="absolute -right-2 bottom-1 size-20 text-primary/40" />
        </section>

        <div id="sup-ContactUs" className="grid grid-cols-2 gap-2">
          {[{ t: "Telegram Support", s: supportUser || "Not set", b: supportUser ? "● Online" : "Not set", I: Send, c: "bg-sky-500" }, { t: "Support Group", s: "@YonicHelpGroup", b: "● Join Now", I: Users, c: "bg-primary" },
            { t: "Email Support", s: "support@yonic.app", b: "24–48 Hours", I: Mail, c: "bg-fuchsia-500" }, { t: "Live Chat", s: "Chat with our team", b: "● Online", I: MessageCircle, c: "bg-violet-500" }].map(({ t, s, b, I, c }) => (
            <button key={t} onClick={() => t === "Telegram Support" && tgLink ? window.open(tgLink, "_blank", "noopener,noreferrer") : setNotice(`${t}: contact link is not set up yet`)} className="glass flex items-center gap-2 rounded-2xl p-2.5 text-left">
              <span className={`grid size-10 shrink-0 place-items-center rounded-full ${c}`}><I className="size-5 text-white" /></span>
              <span className="min-w-0"><span className="block text-xs font-bold">{t}</span><span className="block truncate text-[10px] text-muted-foreground">{s}</span><span className={`mt-0.5 inline-block rounded-full border px-1.5 text-[9px] ${b.startsWith("●") ? "border-success text-success" : "border-border"}`}>{b}</span></span>
            </button>
          ))}
        </div>

        {notice && <p role="status" className="glass rounded-xl p-2 text-center text-xs text-gold">{notice}</p>}
        {!inTelegram && <p className="glass rounded-2xl p-3 text-center text-xs">Open this Mini App inside Telegram to create and view your support tickets.</p>}
        {inTelegram && cfgQ.isError && <p className="glass rounded-2xl p-3 text-center text-xs">{errText(cfgQ.error)}</p>}

        {cfg && (!cfg.enabled || !cfg.newTickets ? <p className="glass rounded-2xl p-3 text-center text-xs">{!cfg.enabled ? "Support is currently turned off by the Owner." : "Ticket creation is currently turned off."}</p> : <section id="sup-CreateTicket" className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><Ticket className="size-4" /> Create Support Ticket</p>
          <label className="mb-1 block text-xs">Category</label>
          <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-border bg-input px-2 py-2 text-xs">
            <option value="">Select Issue Type...</option>
            {cfg.categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
          </select>
          <label className="mb-1 mt-2 block text-xs">Subject</label>
          <input aria-label="Subject" value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} placeholder="Short summary of the problem" className="w-full rounded-xl border border-border bg-input px-2 py-2 text-xs" />
          <label className="mb-1 mt-2 block text-xs">Message / Description</label>
          <textarea aria-label="Message / Description" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Describe your issue in detail..." rows={3} className="w-full rounded-xl border border-border bg-input px-2 py-2 text-xs" />
          <label className="mb-1 mt-2 block text-xs">Attach Image / Document (Optional)</label>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-2 py-1.5 text-xs">
            <span className="flex items-center gap-1 rounded-lg border border-border px-2 py-1"><Paperclip className="size-3.5" />Choose File</span>
            <span className="truncate text-muted-foreground">{files.length ? files.map(f => f.name).join(", ") : "No file chosen"}</span>
            <input type="file" multiple accept={cfg.allowedTypes.join(",")} className="hidden" onChange={(e) => pickFiles(e.target.files, setFiles)} />
          </label>
          <button onClick={submit} disabled={create.isPending} className="btn-glow mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-60"><Send className="size-4" />{create.isPending ? "Submitting…" : "Submit Ticket"}</button>
        </section>)}

        {cfg && <section id="sup-MyTickets" className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><List className="size-4" /> My Tickets</p>
          <label className="mb-2 flex items-center gap-2 rounded-xl border border-border px-2"><Search className="size-4" /><input aria-label="Search ticket history" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by Ticket ID or subject" className="w-full bg-transparent py-1.5 text-xs outline-hidden" /></label>
          <div className="mb-2 flex gap-1 overflow-x-auto">{FILTERS.map(([k, l]) => <button key={k} onClick={() => setFilter(k)} className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] ${filter === k ? "btn-glow" : "border border-border"}`}>{l}</button>)}</div>
          <table className="w-full text-[11px]">
            <thead><tr className="border-b border-border text-left"><th className="py-1">ID</th><th>Subject</th><th>Status</th><th>Last Update</th></tr></thead>
            <tbody>{tickets.map((t) => (
              <tr key={t.ticket_id} onClick={() => setActiveId(t.ticket_id)} className={`cursor-pointer border-b border-border/50 align-top ${activeId === t.ticket_id ? "bg-primary/15" : ""}`}><td className="py-1.5 pr-1">{t.ticket_id}</td><td>{t.subject}<span className="block text-[10px] text-muted-foreground">{t.category_name}</span></td><td><span className={`whitespace-nowrap rounded-full border px-1.5 text-[10px] ${ST[t.status]}`}>{STATUS_LABEL[t.status]}</span></td><td className="text-[10px]">{fmt(t.updated_at)}</td></tr>
            ))}</tbody>
          </table>
          {!tickets.length && <p className="p-2 text-center text-[11px] text-muted-foreground">{listQ.isLoading ? "Loading…" : "No tickets yet"}</p>}
        </section>}

        {activeId && <section className={box} aria-label="Ticket details">
          <div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><p className="truncate font-semibold">{activeId} {detail && `· ${detail.ticket.subject}`}</p><button aria-label="Close ticket details" onClick={() => setActiveId(null)}><X className="size-4" /></button></div>
          {detailQ.isError && <p className="text-xs text-destructive">{errText(detailQ.error)}</p>}
          {detail && <>
            <p className="mb-2 text-[10px] text-muted-foreground">{detail.ticket.category_name} · <span className={`rounded-full border px-1.5 ${ST[detail.ticket.status]}`}>{STATUS_LABEL[detail.ticket.status]}</span> · Created {fmt(detail.ticket.created_at)}</p>
            <div className="max-h-80 space-y-2 overflow-y-auto">{detail.messages.map((m) => (
              <div key={m.message_id} className={`max-w-[85%] whitespace-pre-wrap rounded-xl p-2 text-xs ${m.sender_type === "user" ? "ml-auto bg-primary/40" : "glass"}`}>
                {m.sender_type !== "user" && <p className="text-[10px] text-gold">{m.sender_type === "owner" ? "Support Team" : "Auto Reply"}</p>}
                {m.message}
                {m.attachments.map(a => <button key={a.file_id} onClick={() => openFile(a.file_id).catch(e => setNotice(errText(e)))} className="mt-1 flex items-center gap-1 text-[10px] underline"><Paperclip className="size-3" />{a.name}</button>)}
                <p className="text-right text-[9px] text-muted-foreground">{fmt(m.created_at)}</p>
              </div>
            ))}</div>
            {detail.ticket.status !== "closed" ? <>
              <textarea aria-label="Type your message" value={reply} onChange={(e) => setReply(e.target.value)} rows={2} placeholder="Type your message…" className="mt-2 w-full rounded-xl border border-border bg-input px-2 py-2 text-xs" />
              <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <label className="flex min-w-0 cursor-pointer items-center gap-1 text-[10px]"><Paperclip className="size-3.5 shrink-0" /><span className="truncate">{replyFiles.length ? replyFiles.map(f => f.name).join(", ") : "Attach image / document"}</span><input type="file" multiple accept={cfg?.allowedTypes.join(",")} className="hidden" onChange={(e) => pickFiles(e.target.files, setReplyFiles)} /></label>
                <button onClick={() => (reply.trim() || replyFiles.length ? send.mutate() : setNotice("Message cannot be empty"))} disabled={send.isPending} className="btn-glow flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs disabled:opacity-60"><Send className="size-3.5" />Send</button>
              </div>
              <button onClick={() => act.mutate("close")} disabled={act.isPending} className="mt-2 w-full rounded-xl border border-destructive py-1.5 text-xs text-destructive">Close Ticket</button>
            </> : null}
            {(detail.ticket.status === "closed" || detail.ticket.status === "resolved") && <button onClick={() => act.mutate("reopen")} disabled={act.isPending} className="mt-2 flex w-full items-center justify-center gap-1 rounded-xl border border-primary py-1.5 text-xs"><RotateCcw className="size-3.5" />Reopen Ticket</button>}
          </>}
        </section>}

        <section id="sup-Guides" className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><BookOpen className="size-4" /> Quick Help & Guides</p>
          <div className="grid grid-cols-3 gap-1.5">{GUIDES.map(([t, I]) => (
            <button key={t} onClick={() => setNotice(`${t} guide coming soon`)} className="flex flex-col items-center gap-1 rounded-xl border border-border p-2 text-[10px]"><I className="size-5" />{t}</button>
          ))}</div>
        </section>

        {cfg?.showFaq && <section id="sup-FAQ" className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><HelpCircle className="size-4" /> Frequently Asked Questions (FAQ)</p>
          <label className="mb-2 flex items-center gap-2 rounded-xl border border-border px-2"><Search className="size-4" /><input aria-label="Search FAQs" value={faqQuery} onChange={(e) => setFaqQuery(e.target.value)} placeholder="Search FAQs" className="w-full bg-transparent py-1.5 text-xs outline-hidden" /></label>
          <div className="space-y-1.5">{faqs.map(({ id, question, answer, category }, i) => (
            <div key={id} className="rounded-xl border border-border">
              <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="flex w-full items-center justify-between px-3 py-2 text-left text-xs"><span>{question}{category && <span className="block text-[9px] text-muted-foreground">{category}</span>}</span><ChevronDown className={`size-4 shrink-0 transition-transform ${open === i ? "rotate-180" : ""}`} /></button>
              {open === i && <p className="whitespace-pre-wrap px-3 pb-2 text-[11px] text-muted-foreground">{answer}</p>}
            </div>
          ))}</div>
          {!faqs.length && <p className="text-center text-[11px] text-muted-foreground">No FAQs found</p>}
        </section>}

        <section className={box}>
          <div className="mb-2 flex items-center justify-between"><p className="flex items-center gap-1.5 font-semibold"><Activity className="size-4" /> System Status</p><span className="rounded-full border border-success px-2 text-[10px] text-success">● All Systems Operational</span></div>
          <div className="grid grid-cols-[1fr_auto] items-center gap-2">
            <div className="space-y-1.5">{SYS.map((s) => (
              <p key={s} className="flex items-center justify-between rounded-xl border border-border px-2 py-1.5 text-[11px]"><span className="flex items-center gap-1.5"><CheckCircle2 className="size-4 text-success" />{s}</span><span className="text-success">Operational</span></p>
            ))}</div>
            <div className="w-24 text-center"><ShieldCheck className="mx-auto size-14 text-success" /><p className="text-xs font-bold">All Systems Running Smoothly</p></div>
          </div>
        </section>

        <section className={`${box} text-center`}>
          <Headphones className="mx-auto size-10 text-primary" />
          <p className="text-2xl font-black italic text-gold">24×7 Support</p>
          <div className="my-2 grid grid-cols-2 gap-1 text-left text-xs">{["Quick Response", "Issue Resolution", "Technical Help", "Account & Billing"].map((t) => <p key={t} className="flex items-center gap-1"><CheckCircle2 className="size-4 text-success" />{t}</p>)}</div>
          <button onClick={() => tgLink ? window.open(tgLink, "_blank", "noopener,noreferrer") : setNotice("Support contact is not set up yet")} className="w-full rounded-xl bg-gold py-2.5 text-sm font-bold text-black">Contact Now →</button>
        </section>
      </div>
    </main>
  );
}
