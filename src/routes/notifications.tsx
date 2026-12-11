import { PageContent } from "@/components/MiniAppContent";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, Megaphone, Gift, Layers, Settings, Shield, Info, User, CheckCheck, History, Share2, ArrowLeft, Crown, Trash2, Search, ExternalLink, Check } from "lucide-react";
import { AppMenu } from "@/components/AppMenu";
import { NotificationPrefsPanel } from "@/components/NotificationPrefsPanel";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/api-client";
import { deleteMyNotificationApi, markReadApi, typeCategory, useMyNotifications, type UserNotification } from "@/lib/notifications-client";

export const Route = createFileRoute("/notifications")({
  head: () => ({ meta: [
    { title: "Notifications & Announcements — Yonic Forward Pro" },
    { name: "description", content: "Your Yonic Forward Pro announcements, account updates, payment, subscription and forwarding notifications." },
    { property: "og:title", content: "Notifications Center — Yonic Forward Pro" },
    { property: "og:description", content: "Your announcements, notification history and important account updates in one place." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: NotificationsPage,
});

const notificationCategories = ["All", "Announcements", "Offers & Promotions", "Plan Updates", "System Updates", "Security Alerts", "General Information"] as const;
type NotificationCategory = typeof notificationCategories[number];
const categoryIcons = { All: Bell, Announcements: Megaphone, "Offers & Promotions": Gift, "Plan Updates": Layers, "System Updates": Settings, "Security Alerts": Shield, "General Information": Info };
const categoryTones = { All: "stat-purple", Announcements: "stat-purple", "Offers & Promotions": "stat-gold", "Plan Updates": "stat-blue", "System Updates": "stat-blue", "Security Alerts": "stat-green", "General Information": "stat-blue" };
const when = (iso: string) => { const d = new Date(iso); const m = Math.round((Date.now() - d.getTime()) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : d.toLocaleDateString(); };

function NotificationsPage() {
  const qc = useQueryClient(); const me = useMe();
  const [category, setCategory] = useState<NotificationCategory>("All");
  const [view, setView] = useState<"all" | "unread" | "read" | "history">("all");
  const [search, setSearch] = useState("");
  const list = useMyNotifications({ view, type: "All", q: search });
  const items = list.data?.items ?? []; const unread = list.data?.unread ?? 0;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const [notice, setNotice] = useState("");
  const filtered = category === "All" ? items : items.filter(i => typeCategory[i.type] === category);
  const selected = items.find(i => i.id === selectedId);
  const refresh = () => qc.invalidateQueries({ queryKey: ["notifications"] });
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); await refresh(); if (ok) setNotice(ok); } catch (e) { setNotice(e instanceof Error ? e.message : "Request failed"); } };
  const open = (item: UserNotification) => { setSelectedId(item.id); setMobileDetail(true); setNotice(""); if (!item.isRead) void run(() => markReadApi({ ids: [item.id] })); };
  const changeCategory = (value: NotificationCategory) => { setCategory(value); setSelectedId(null); setMobileDetail(false); setNotice(""); };
  const share = async () => {
    if (!selected) return;
    const text = `${selected.title}\n${selected.message}\nYonic Forward Pro`;
    try { if (navigator.share) { await navigator.share({ title: selected.title, text }); setNotice("Announcement shared"); } else { await navigator.clipboard.writeText(text); setNotice("Announcement copied — ready to share"); } }
    catch (error) { if (error instanceof DOMException && error.name === "AbortError") return; setNotice("Sharing is unavailable in this browser. Please copy the announcement text."); }
  };
  const DetailIcon = selected ? categoryIcons[typeCategory[selected.type]] : Bell;
  const status = list.isError ? (list.error instanceof Error ? list.error.message : "Notifications could not be loaded") : !list.isFetched && !list.isLoading ? "Open the Mini App from Telegram to see your notifications." : "";

  return <main className="min-h-screen bg-app px-3 py-4 text-foreground sm:px-6">
    <div className="mx-auto max-w-7xl space-y-4">
      <header className="flex items-center gap-3 border-b border-border pb-4"><AppMenu /><Bell className="hidden size-10 shrink-0 text-gold sm:block" /><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-gold">Yonic Forward Pro</p><h1 className="text-xl font-black italic sm:text-3xl">Notifications Center & Announcements</h1></div><Button asChild variant="outline" size="icon"><Link to="/profile" aria-label="My Profile"><User /></Link></Button></header><PageContent slot="Notification Center" />
      <div className="flex flex-wrap items-center justify-between gap-3"><label className="flex min-w-0 flex-1 basis-52 items-center gap-2 rounded-md border border-border px-2"><Search className="size-4 shrink-0" /><input aria-label="Search notifications" className="min-w-0 flex-1 bg-transparent py-2 text-sm" placeholder="Search notifications…" value={search} onChange={e => setSearch(e.target.value)} /></label><span aria-label={`${unread} unread notifications`} className="flex items-center gap-2 rounded-full border border-primary bg-primary/20 px-3 py-1 text-sm"><Bell className="size-4" /><b>{unread}</b> Unread</span></div>
      {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="min-w-0 lg:space-y-4">
          <div className="glass mb-4 hidden items-center gap-3 rounded-xl p-4 lg:flex"><User className="size-10 text-accent-foreground" /><div className="min-w-0"><p className="flex items-center gap-2 truncate font-bold"><Crown className="size-4 shrink-0 text-gold" />{me.data?.user.first_name ?? me.data?.user.username ?? "Not signed in"}</p><p className="text-xs text-muted-foreground">Mini App · {me.data?.user.subscription_id ?? "—"} plan</p></div></div>
          <nav aria-label="Notification categories" className="flex gap-2 overflow-x-auto pb-2 lg:flex-col">{notificationCategories.map(value => { const Icon = categoryIcons[value]; const count = value === "All" ? items.length : items.filter(i => typeCategory[i.type] === value).length; return <Button key={value} variant="outline" aria-pressed={category === value} onClick={() => changeCategory(value)} className={`h-11 shrink-0 justify-start rounded-xl ${category === value ? "btn-glow" : "glass"}`}><Icon />{value === "All" ? "All Notifications" : value}<span className="ml-auto rounded-full bg-primary/25 px-2 py-0.5 text-xs">{count}</span></Button>; })}</nav><NotificationPrefsPanel />
        </aside>
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><nav aria-label="Notification views" className="flex flex-wrap gap-1 rounded-lg border border-border bg-card p-1">{([{ value: "all", label: "All", Icon: Bell }, { value: "unread", label: "Unread", Icon: Bell }, { value: "read", label: "Read", Icon: Check }, { value: "history", label: "History", Icon: History }] as const).map(({ value, label, Icon }) => <Button key={value} size="sm" variant={view === value ? "default" : "ghost"} aria-pressed={view === value} onClick={() => { setView(value); setMobileDetail(false); setSelectedId(null); }}><Icon />{label}</Button>)}</nav><Button variant="outline" size="sm" disabled={!unread} onClick={() => run(() => markReadApi({ all: true }), "All notifications marked as read")}><CheckCheck />Mark all read</Button></div>
          {notice && <p role="status" className="rounded-lg border border-border bg-card p-3 text-sm text-gold">{notice}</p>}
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <section aria-label="Notification list" className={`${mobileDetail ? "hidden xl:block" : ""} min-w-0 space-y-3`}>
              {filtered.length ? filtered.map(item => { const cat = typeCategory[item.type]; const Icon = categoryIcons[cat]; return <Button variant="outline" key={item.id} aria-label={`Open ${item.title}`} aria-pressed={selectedId === item.id} onClick={() => open(item)} className={`glass h-auto w-full items-start justify-start gap-3 whitespace-normal rounded-xl p-3 text-left ${selectedId === item.id ? "border-primary bg-primary/15 ring-1 ring-primary" : ""}`}><span className={`${categoryTones[cat]} grid size-12 shrink-0 place-items-center rounded-lg border`}><Icon className="size-6!" /></span><span className="min-w-0 flex-1"><span className="mb-1 flex flex-wrap items-center justify-between gap-1"><span className="text-sm font-bold">{item.title}</span><span className="text-[11px] font-normal text-muted-foreground">{when(item.createdAt)}{item.expired ? " · expired" : ""}</span></span><span className="line-clamp-2 block text-xs font-normal leading-relaxed text-muted-foreground">{item.message}</span></span><span aria-label={item.isRead ? "Read" : "Unread"} className={`mt-2 size-2 shrink-0 rounded-full ${item.isRead ? "bg-muted" : "bg-primary"}`} /></Button>; }) : <div className="py-12 text-center"><CheckCheck className="mx-auto mb-3 size-10 text-success" /><h2 className="font-semibold">{list.isLoading ? "Loading notifications…" : view === "unread" ? "You're all caught up" : "No notifications here"}</h2><p className="mt-1 text-sm text-muted-foreground">{view === "history" ? "Your full history, including expired notifications, appears here." : "Try another category or search."}</p></div>}
            </section>
            <section aria-label="Announcement details" className={`${mobileDetail ? "" : "hidden xl:block"} glass min-w-0 rounded-xl p-4 xl:sticky xl:top-4`}>
              <Button variant="ghost" size="sm" onClick={() => setMobileDetail(false)} className="mb-3 xl:hidden"><ArrowLeft />Back to notifications</Button>
              {selected ? <><h2 className="flex items-start gap-2 border-b border-border pb-3 text-lg font-bold"><DetailIcon className="mt-1 size-6 shrink-0 text-primary" /><span className="min-w-0 break-words">{selected.title}</span></h2><div className="my-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span>{new Date(selected.createdAt).toLocaleString()} · {selected.priority}</span><span className="rounded-full border border-border px-2 py-1">{typeCategory[selected.type]}</span></div>
                {selected.image && <img src={selected.image} alt="" loading="lazy" className="mb-3 max-h-72 w-full rounded-lg border border-border object-contain" />}
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{selected.message}</p>
                {selected.description && <p className="mt-3 whitespace-pre-wrap break-words text-xs text-muted-foreground">{selected.description}</p>}
                {selected.expiresAt && <p className="mt-3 text-xs text-muted-foreground">{selected.expired ? "Expired" : "Expires"} {new Date(selected.expiresAt).toLocaleString()}</p>}
                <div className="mt-5 flex flex-wrap gap-2">{selected.button && <Button asChild className="btn-glow flex-1"><a href={selected.button.url} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink />{selected.button.text}</a></Button>}{(selected.type === "Subscription" || selected.type === "Payment") && <Button asChild><Link to="/plans">View Plans</Link></Button>}{selected.type === "Account" && <Button asChild><Link to="/accounts">Accounts</Link></Button>}<Button variant="outline" onClick={share}><Share2 />Share</Button><Button variant="outline" aria-label="Delete notification" onClick={() => { if (window.confirm("Delete this notification?")) void run(async () => { await deleteMyNotificationApi(selected.id); setSelectedId(null); setMobileDetail(false); }, "Notification deleted"); }}><Trash2 />Delete</Button></div>
              </> : <div className="py-16 text-center text-muted-foreground"><Bell className="mx-auto mb-3 size-10" /><p>Select a notification</p></div>}
            </section>
          </div>
        </div>
      </div>
    </div>
  </main>;
}
