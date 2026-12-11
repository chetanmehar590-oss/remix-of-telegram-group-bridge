import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Bell, User, Crown, Wallet, Pencil, Copy, Check, ChevronRight, Zap, Settings, Shield, History, Headphones, LogOut, Lock, Monitor, Ticket, Users, Send, Camera, X, Save } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, useMe } from "@/lib/api-client";
import { useForwardingApi } from "@/lib/forwarding-client";
import { AppMenu } from "@/components/AppMenu";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export const Route = createFileRoute("/profile")({
  head: () => ({ meta: [
    { title: "My Profile & Account Settings — Yonic Forward Pro" },
    { name: "description", content: "Your Yonic Forward Pro profile, subscription, wallet, usage and account preferences." },
    { property: "og:title", content: "My Profile — Yonic Forward Pro" },
    { property: "og:description", content: "Manage your profile and explore subscription, wallet and account settings." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: ProfilePage,
});


function Panel({ title, icon: Icon, children }: { title: string; icon: typeof User; children: ReactNode }) {
  return <section className="profile-panel min-w-0 p-4"><h2 className="mb-3 flex items-center gap-2 border-b border-border pb-3 text-lg font-bold"><Icon className="size-6 shrink-0 text-primary" />{title}</h2>{children}</section>;
}

function ProfilePage() {
  const hydrated = useHydrated();
  const me = useMe();
  const meData = hydrated ? me.data : undefined;
  const fwd = useForwardingApi();
  const u = meData?.user;
  const profile = { name: u?.first_name ?? '—', username: u?.username ?? '—', telegramId: u ? String(u.telegram_id) : '—', email: 'Not provided by Telegram', phone: 'Not provided by Telegram' };
  const [dialog, setDialog] = useState("");
  const [notice, setNotice] = useState("");
  const activity = useQuery({ queryKey: ['my-activity'], queryFn: () => apiFetch<{ rows: { action: string; time: string | null }[] }>('/api/me/activity'), enabled: dialog === 'My Activity Logs', retry: false });
  const theme = 'neon', language = 'English', autoDelete = false, privacy = false;
  const unavailable = (action: string) => setNotice(`${action} is unavailable on this page. Telegram manages your identity and account security; no change was made.`);
  const edit = () => unavailable('Profile editing');
  const linkRow = (label: string, to: "/plans" | "/wallet" | "/support" | "/notifications", Icon: typeof User) => <Button asChild variant="ghost" className="h-11 w-full justify-start border-b border-border rounded-none"><Link to={to}><Icon />{label}<ChevronRight className="ml-auto" /></Link></Button>;
  const actionRow = (label: string, Icon: typeof User, action: () => void) => <Button variant="ghost" onClick={action} className="h-11 w-full justify-start border-b border-border rounded-none"><Icon />{label}<ChevronRight className="ml-auto" /></Button>;
  const toggleRow = (label: string, checked: boolean, change: (value: boolean) => void) => <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border"><span className="text-sm">{label}</span><Switch aria-label={label} checked={checked} disabled onCheckedChange={change} /></div>;

  return <main data-theme={theme} className="profile-page min-h-screen bg-app px-3 py-4 text-foreground sm:px-6">
    <div className="mx-auto max-w-7xl space-y-4">
      <header className="flex items-center gap-3 border-b border-border pb-4">
        <AppMenu /><div className="hidden size-14 shrink-0 items-center justify-center rounded-full bg-primary sm:flex"><User className="size-8 text-primary-foreground" /></div>
        <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-gold">Yonic Forward Pro</p><h1 className="text-xl font-black italic sm:text-3xl">My Profile & Account Settings</h1></div>
        <Button size="icon" variant="outline" aria-label="Notifications" asChild><Link to="/notifications"><Bell /></Link></Button>
      </header>
      <p className="text-xs text-muted-foreground">{u ? "Verified Telegram profile · Owner changes sync automatically. Profile editing and security controls are unavailable here." : (hydrated ? me.error?.message : undefined) ?? "Open this app inside Telegram to view your profile."}</p>
      {notice && <div role="status" className="flex items-center gap-2 rounded-lg border border-border bg-card p-3 text-sm"><span className="flex-1">{notice}</span><Button variant="ghost" size="icon" aria-label="Dismiss notice" onClick={() => setNotice("")}><X /></Button></div>}
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr_1fr]">
        <section className="profile-panel relative flex min-w-0 items-center gap-4 p-5">
          <Button variant="ghost" aria-label="Change profile photo" className="profile-avatar relative h-24 w-24 shrink-0 overflow-hidden rounded-full p-0 sm:h-28 sm:w-28" onClick={() => unavailable('Photo editing')}><User className="size-12! text-accent-foreground" /><Camera className="absolute bottom-2 right-2" /></Button>
          <div className="min-w-0 space-y-2"><h2 className="break-all text-lg font-bold">@{profile.username}</h2><p className="flex items-center gap-1 text-xs">ID: {profile.telegramId}<Button variant="ghost" size="icon" className="size-7" aria-label="Copy Telegram ID" onClick={async () => { try { await navigator.clipboard.writeText(profile.telegramId); setNotice("Telegram ID copied"); } catch { setNotice("Copy unavailable in this browser"); } }}><Copy /></Button></p><p className="text-xs text-muted-foreground">Joined: {u?.registration_date ? new Date(u.registration_date).toLocaleDateString() : "—"}</p><span className="inline-flex items-center gap-1 rounded-full border border-gold px-2 py-1 text-xs text-gold"><Crown className="size-3" />{u?.subscription_name ?? u?.subscription_id ?? "—"}</span></div>
          <Button variant="outline" size="icon" aria-label="Edit profile" className="absolute right-2 top-2" onClick={edit}><Pencil /></Button>
        </section>
        <Panel title="My Subscription" icon={Crown}><div className="mb-4 flex items-center justify-between gap-2"><span className="text-xl font-bold text-primary">{u?.subscription_name ?? u?.subscription_id ?? "—"}</span><span className="rounded-full border border-success px-2 py-1 text-xs text-success">{u?.account_status ?? "—"}</span></div><p className="mb-5 text-sm text-muted-foreground">Valid Till: {u ? u.subscription_expires_at ? new Date(u.subscription_expires_at).toLocaleString() : "No recorded expiry" : "—"}</p><Button asChild className="w-full"><Link to="/plans"><Zap />Upgrade Plan</Link></Button></Panel>
        <Panel title="My Wallet" icon={Wallet}><p className="text-sm text-muted-foreground">Balance</p><div className="my-2 flex flex-wrap items-center justify-between gap-3"><p className="text-3xl font-black text-gold">{meData ? `₹${meData.wallet.balance.toFixed(2)}` : "—"}</p><Button asChild size="sm"><Link to="/wallet">+ Add Balance</Link></Button></div><p className="mt-3 text-sm">Held: {meData ? `₹${meData.wallet.held.toFixed(2)}` : "—"}</p><p className="mt-2 text-sm"><Link to="/wallet">View complete transaction history</Link></p></Panel>
        <Panel title="Account Information" icon={User}><dl>{([ ["Name", "name"], ["Username", "username"], ["Telegram ID", "telegramId"], ["Email", "email"], ["Phone", "phone"] ] as const).map(([label, key]) => <div key={key} className="flex items-center gap-2 border-b border-border py-2 text-sm"><dt className="w-24 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 flex-1 break-all">{privacy && (key === "email" || key === "phone") ? "Hidden" : profile[key]}</dd>{key !== "telegramId" && <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Edit ${label}`} onClick={edit}><Pencil /></Button>}</div>)}</dl></Panel>
        <Panel title="Usage & Limits" icon={Zap}>{[{ label: "Groups", value: u ? `${u.joined_groups ?? 0} / ${u.forwarding_limits.groups}` : '—', Icon: Users }, { label: "Connected Accounts", value: u ? String(u.connected_accounts ?? 0) : '—', Icon: User }, { label: "Acknowledged Messages", value: hydrated && fwd.query.data ? String(fwd.query.data.stats['sent'] ?? 0) : '—', Icon: Send }].map(({ label, value, Icon }) => <div key={label} className="mb-5"><div className="mb-2 flex items-center justify-between text-sm"><span className="flex items-center gap-2"><Icon className="size-4" />{label}</span><b>{value}</b></div><div className="h-2 rounded-full bg-muted"><div className="h-2 w-0 rounded-full bg-success" /></div></div>)}<p className="text-xs text-muted-foreground">{fwd.query.error?.message ?? "Limits and activity come from your records."}</p></Panel>
        <Panel title="Quick Actions" icon={Zap}>{linkRow("Change Plan", "/plans", Crown)}{linkRow("Renew Subscription", "/plans", History)}{linkRow("Enter Promo Code", "/plans", Ticket)}{linkRow("View Transactions", "/wallet", Wallet)}</Panel>
        <Panel title="App Settings" icon={Settings}><div className="flex items-center justify-between gap-3 py-2"><span className="text-sm">Theme</span><div className="flex gap-2">{["neon", "cyan", "midnight"].map((value) => <Button key={value} size="icon" variant="outline" title={`${value} theme`} aria-label={`${value} theme`} aria-pressed={theme === value} onClick={() => { unavailable("Theme editing"); }} className={`profile-theme-${value} size-8 rounded-full`}>{theme === value && <Check />}</Button>)}</div></div><label className="flex items-center justify-between gap-3 border-b border-border py-3 text-sm">Language<select disabled aria-label="Language" className="rounded-md border border-border bg-input px-2 py-1" value={language} onChange={() => unavailable("Language editing")}><option>English</option><option>हिन्दी</option></select></label>{linkRow("Notification Preferences", "/notifications", Bell)}{toggleRow("Auto Delete Logs", autoDelete, () => unavailable("Log deletion"))}</Panel>
        <Panel title="Security & Privacy" icon={Shield}>{actionRow("Two-Step Verification", Shield, () => unavailable("Two-step verification"))}{actionRow("Login Sessions", Monitor, () => setDialog("Login Sessions"))}{actionRow("Change Password", Lock, () => unavailable("Password changes"))}{actionRow("Privacy Settings", Shield, () => setDialog("Privacy Settings"))}</Panel>
        <Panel title="Other" icon={History}>{actionRow("My Activity Logs", History, () => setDialog("My Activity Logs"))}{linkRow("Help & FAQs", "/support", Headphones)}{linkRow("Contact Support", "/support", Headphones)}<Button variant="destructive" className="mt-3 w-full justify-start" onClick={() => setDialog("Logout")}><LogOut />Logout<ChevronRight className="ml-auto" /></Button></Panel>
      </div>
    </div>
    <Dialog open={!!dialog} onOpenChange={(open) => { if (!open) setDialog(""); }}><DialogContent className="max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{dialog}</DialogTitle><DialogDescription>{"Your own account records. Unavailable controls do not change account security."}</DialogDescription></DialogHeader>
      {dialog === "Login Sessions" && <div className="space-y-3"><p className="text-sm">Session management is unavailable on this page. Telegram device sessions can be managed in Telegram.</p><Button variant="outline" onClick={() => unavailable("Session reset")}>Reset Sessions</Button></div>}
      {dialog === "My Activity Logs" && <ul className="space-y-2 text-sm">{activity.data?.rows.map((item, i) => <li key={i} className="border-b border-border py-2">{item.action} · {item.time ? new Date(item.time).toLocaleString() : '—'}</li>)}{!activity.data?.rows.length && <li>{activity.error?.message ?? (activity.isPending ? 'Loading activity…' : 'No recorded activity.')}</li>}</ul>}
      {dialog === "Privacy Settings" && <p className="text-sm">Privacy editing is unavailable here. No contact details are stored by this page.</p>}
      {dialog === "Logout" && <><p className="text-sm">Logout is unavailable on this page. No session has been ended. Return to the dashboard?</p><Button asChild><Link to="/">Return to Dashboard</Link></Button></>}
    </DialogContent></Dialog>
  </main>;
}