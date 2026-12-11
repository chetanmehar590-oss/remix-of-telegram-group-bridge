import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import type { dashboardStats } from "@/lib/backend/dashboard.server";
import { useState, type ReactNode } from "react";
import { Home, Users, Crown, Wallet, Megaphone, Send, Database, Gift, Radio, Image, Settings, Palette, ShieldCheck, BarChart3, Link2, Menu, Search, Bell, UserPlus, Wrench, Activity, CheckSquare, IndianRupee, Zap, ClipboardList, ArrowRight, Headphones, CalendarClock } from "lucide-react";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [
    { title: "Owner Admin Panel — Yonic Forward Pro" },
    { name: "description", content: "Owner control panel preview for Yonic Forward Pro." },
    { property: "og:title", content: "Owner Admin Panel — Yonic Forward Pro" },
    { property: "og:description", content: "Manage users, plans, payments, forwarding and settings." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: AdminDashboard,
});

const sections = [
  { l: "Dashboard", I: Home, to: "/admin" }, { l: "Users Management", I: Users, to: "/users" },
  { l: "Plans & Subscription", I: Crown, to: "/admin/plans" }, { l: "Wallet & Payments", I: Wallet, to: "/admin/wallet" }, { l: "Groups & Channels", I: Megaphone, to: "/admin/groups" },
  { l: "Forwarding Control", I: Send, to: "/admin/forwarding" }, { l: "Accounts Management", I: Database, to: "/admin/accounts" }, { l: "Referral & Rewards", I: Gift, to: "/admin/referrals" },
  { l: "Broadcast & Messages", I: Radio, to: "/admin/broadcasts" }, { l: "Content & Templates", I: Image, to: "/admin/content" }, { l: "App Settings", I: Settings, to: "/admin/app-settings" },
  { l: "Appearance & Theme", I: Palette, to: "/admin/appearance" }, { l: "Notifications Center", I: Bell, to: "/admin/notifications" }, { l: "Support / Help Desk", I: Headphones, to: "/admin/support" }, { l: "Scheduler & Automation", I: CalendarClock, to: "/admin/scheduler" }, { l: "Security & Owner Control", I: ShieldCheck, to: "/admin/security" }, { l: "Logs & Reports", I: BarChart3, to: "/admin/logs" },
  { l: "Database & Backup", I: Database, to: "/admin/database" }, { l: "API & Integrations", I: Link2, to: "/admin/integrations" },
] as const;
const actions = [
  { l: "Add User", I: UserPlus, to: "/users" }, { l: "Add Plan", I: Crown, to: "/admin/plans" }, { l: "Add Balance", I: Wallet, to: "/users" }, { l: "Broadcast", I: Send, to: "/admin/broadcasts" },
  { l: "Edit Settings", I: Settings, to: "/admin/app-settings" }, { l: "Manage Groups", I: Users, to: "/admin/groups" }, { l: "Push Notice", I: Bell, to: "/admin/notifications" }, { l: "System Tools", I: Wrench, to: "/admin/database" },
] as const;

function Box({ title, icon, extra, children }: { title: string; icon: ReactNode; extra?: ReactNode; children: ReactNode }) {
  return <section className="glass min-w-0 rounded-xl p-3"><header className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-bold">{icon}{title}</h2>{extra}</header>{children}</section>;
}

function AdminDashboard() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const query = useQuery({ queryKey: ['owner-dashboard'], queryFn: () => apiFetch<Awaited<ReturnType<typeof dashboardStats>>>('/api/admin/stats'), retry: false, refetchInterval: 30000 });
  const hydrated = useHydrated();
  const d = hydrated ? query.data : undefined;
  const value = (n: number | undefined, money = false) => n === undefined ? '—' : `${money ? '₹' : ''}${n.toLocaleString()}`;
  const stats = [
    { l: 'Total Users', v: value(d?.users), I: Users, k: 'stat-blue' }, { l: 'Active Users', v: value(d?.activeUsers), I: Users, k: 'stat-green' },
    { l: 'Total Forwards', v: value(d?.totalForwards), I: Send, k: 'stat-purple' }, { l: 'Premium Users', v: value(d?.premiumUsers), I: Crown, k: 'stat-gold' }, { l: 'Total Revenue', v: value(d?.revenue, true), I: Wallet, k: 'stat-pink' },
  ];
  const days = d?.days ?? [];
  const series = [{ n: 'Forwards', c: '#d946ef', d: d?.series[0] ?? [] }, { n: 'Users', c: '#38bdf8', d: d?.series[1] ?? [] }, { n: 'Revenue (₹)', c: '#22c55e', d: d?.series[2] ?? [] }];
  const scale = Math.max(1, ...series.flatMap(s => s.d));
  const pt = (v: number, i: number) => `${40 + i * 60},${170 - v / scale * 140}`;
  const activities = d?.activities.map(a => [a.action, new Date(a.time).toLocaleString()]) ?? [];
  const status = [['Mini App (Frontend)', 'Page loaded'], ['API Server', d ? 'Responding' : 'Not verified'], ['Database', d?.system.database ?? 'Not verified'], ['Forwarding Service', d?.system.worker ?? 'Not verified'], ['Payment Gateway', 'Not verified']];
  const quick = [['New Users (Today)', value(d?.newToday)], ['Forwards (Today)', value(d?.forwardsToday)], ['Deposits (Today)', value(d?.depositsToday, true)], ['Referral Earnings', value(d?.referralEarnings, true)]];
  const nav = (
    <nav className="space-y-1.5">
      {sections.filter(s => s.l.toLowerCase().includes(search.toLowerCase())).map(s => <Link key={s.l} to={s.to} onClick={() => setOpen(false)} activeOptions={{ exact: true }} activeProps={{ className: "btn-glow" }} className="glass flex items-center gap-3 rounded-lg px-3 py-2 text-sm"><s.I className="size-4" />{s.l}</Link>)}
    </nav>
  );
  const brand = <div className="mb-3 flex items-center gap-2"><Crown className="size-9 text-gold" fill="currentColor" /><div><p className="font-bold text-gold leading-tight">Yonic Forward Pro</p><p className="text-xs">Admin Panel (Owner)</p></div></div>;
  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-64 shrink-0 border-r border-border p-3 lg:block">{brand}{nav}</aside>
      {open && <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-label="Admin menu"><aside className="h-full w-72 overflow-y-auto bg-background p-3">{brand}{nav}</aside><button aria-label="Close" className="flex-1 bg-black/60" onClick={() => setOpen(false)} /></div>}
      <main className="min-w-0 flex-1 space-y-3 p-3">
        <header className="flex items-center gap-3">
          <button aria-label="Admin menu" onClick={() => setOpen(true)} className="glass grid size-10 shrink-0 place-items-center rounded-full lg:hidden"><Menu className="size-5" /></button>
          <div className="min-w-0 flex-1"><h1 className="truncate text-xl font-bold">Admin Panel</h1><p className="truncate text-xs text-muted-foreground">Complete Control • Manage • Edit • Monitor</p></div>
          <label className="glass hidden items-center gap-2 rounded-full px-3 py-2 md:flex"><Search className="size-4" /><input aria-label="Search" placeholder="Search sections…" value={search} onChange={e => setSearch(e.target.value)} className="bg-transparent text-sm outline-hidden" /></label>
          <Bell className="size-5 shrink-0" /><div className="hidden text-right text-sm sm:block"><p className="font-bold">Owner</p><p className="text-xs text-muted-foreground">Verified Owner access required</p></div>
        </header>
        {query.error && <p role="alert" className="rounded-lg border border-primary p-2 text-sm">{query.error.message}</p>}
        {query.isPending && <p role="status" className="text-xs">Loading real database readings…</p>}
        <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4">
          <Crown className="size-14 shrink-0 text-gold" fill="currentColor" />
          <div className="min-w-0 flex-1 basis-48"><h2 className="text-2xl font-extrabold italic">Owner Control Panel</h2><p className="text-sm text-muted-foreground">Manage your entire Mini App from here. Users, Plans, Payments, Forwarding, Settings and more…</p></div>
          <ul className="space-y-1 text-sm">{["Full App Control", "Real-time Monitoring", "Edit / Add / Delete Everything", "Manage Users, Plans, Payments, Limits"].map(t => <li key={t} className="flex items-center gap-2"><CheckSquare className="size-4 text-success" />{t}</li>)}</ul>
        </section>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {stats.map(s => <div key={s.l} className="glass flex items-center gap-3 rounded-xl p-3"><div className={`${s.k} grid size-12 shrink-0 place-items-center rounded-xl`}><s.I className="size-6" /></div><div className="min-w-0"><p className="truncate text-xs">{s.l}</p><p className="truncate text-lg font-bold">{s.v}</p><p className="text-xs text-success">{d ? "MongoDB reading" : "Not verified"}</p></div></div>)}
        </div>
        <div className="grid gap-3 xl:grid-cols-[2fr_1fr]">
          <Box title="User Growth & Forwarding Analytics" icon={<BarChart3 className="size-5" />} extra={<span className="rounded-full border border-success px-2 text-xs">Last 7 Days</span>}>
            <svg viewBox="0 0 440 200" className="w-full" role="img" aria-label="Growth chart">
              {series.map(s => <g key={s.n}><polyline fill="none" stroke={s.c} strokeWidth="3" points={s.d.map(pt).join(" ")} />{s.d.map((v, i) => <circle key={i} cx={40 + i * 60} cy={170 - v / scale * 140} r="4" fill={s.c} />)}</g>)}
              {days.map((d, i) => <text key={d} x={40 + i * 60} y="195" fontSize="10" textAnchor="middle" fill="currentColor">{d.slice(5)}</text>)}
            </svg>
            <p className="flex gap-3 text-xs">{series.map(s => <span key={s.n} style={{ color: s.c }}>● {s.n}</span>)}</p>
            {!d && <p className="text-xs text-muted-foreground">No verified chart readings</p>}
          </Box>
          <Box title="Quick Actions" icon={<Zap className="size-5 text-gold" />}>
            <div className="grid grid-cols-4 gap-2">{actions.map(a => <Link key={a.l} to={a.to} className="glass grid place-items-center gap-1 rounded-lg p-2 text-center text-xs"><a.I className="size-5" />{a.l}</Link>)}</div>
          </Box>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <Box title="Recent Admin Activities" icon={<ClipboardList className="size-5" />} extra={<Link to="/admin/logs" className="flex items-center gap-1 rounded-full border border-success px-2 text-xs">View All <ArrowRight className="size-3" /></Link>}>
            {!activities.length && <p className="text-xs text-muted-foreground">{d ? "No recorded Owner activities" : "Activities not verified"}</p>}<ul className="space-y-2 text-sm">{activities.map(([t, w]) => <li key={t} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"><span className="truncate">{t}</span><span className="text-xs text-muted-foreground">{w}</span></li>)}</ul>
          </Box>
          <Box title="System Status" icon={<Activity className="size-5" />}>
            <ul className="space-y-2 text-sm">{status.map(([n, s]) => <li key={n} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><span className="truncate">{n}</span><span className={`rounded-full px-2 text-xs ${s === "Online" ? "bg-success/30 text-success" : "bg-muted text-muted-foreground"}`}>{s}</span></li>)}</ul>
          </Box>
          <Box title="Quick Stats" icon={<IndianRupee className="size-5" />}>
            <ul className="space-y-2 text-sm">{quick.map(([n, v]) => <li key={n} className="flex justify-between gap-2"><span>{n}</span><b>{v}</b></li>)}</ul>
          </Box>
        </div>
      </main>
    </div>
  );
}
