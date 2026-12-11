import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Home, Users, Crown, Wallet, Megaphone, Send, Database, Gift, Radio, Image, Settings, Palette, ShieldCheck, BarChart3, Link2, Menu, Bell, Headphones, CalendarClock } from "lucide-react";

const sections = [
  { l: "Dashboard", I: Home, to: "/admin" }, { l: "Users Management", I: Users, to: "/users" }, { l: "Plans & Subscription", I: Crown, to: "/admin/plans" },
  { l: "Wallet & Payments", I: Wallet, to: "/admin/wallet" }, { l: "Groups & Channels", I: Megaphone, to: "/admin/groups" }, { l: "Forwarding Control", I: Send, to: "/admin/forwarding" }, { l: "Accounts Management", I: Database, to: "/admin/accounts" },
  { l: "Referral & Rewards", I: Gift, to: "/admin/referrals" }, { l: "Broadcast & Messages", I: Radio, to: "/admin/broadcasts" }, { l: "Content & Templates", I: Image, to: "/admin/content" }, { l: "App Settings", I: Settings, to: "/admin/app-settings" },
  { l: "Appearance & Theme", I: Palette, to: "/admin/appearance" }, { l: "Notifications Center", I: Bell, to: "/admin/notifications" }, { l: "Support / Help Desk", I: Headphones, to: "/admin/support" }, { l: "Scheduler & Automation", I: CalendarClock, to: "/admin/scheduler" }, { l: "Security & Owner Control", I: ShieldCheck, to: "/admin/security" }, { l: "Logs & Reports", I: BarChart3, to: "/admin/logs" }, { l: "Database & Backup", I: Database, to: "/admin/database" }, { l: "API & Integrations", I: Link2, to: "/admin/integrations" },
] as const;

export function AdminShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const nav = <nav className="space-y-1.5">{sections.map(s => <Link key={s.l} to={s.to} onClick={() => setOpen(false)} activeOptions={{ exact: true }} activeProps={{ className: "btn-glow" }} className="glass flex items-center gap-3 rounded-lg px-3 py-2 text-sm"><s.I className="size-4" />{s.l}</Link>)}</nav>;
  const brand = <div className="mb-3 flex items-center gap-2"><Crown className="size-9 text-gold" fill="currentColor" /><div><p className="font-bold leading-tight text-gold">Yonic Forward Pro</p><p className="text-xs">Admin Panel (Owner)</p></div></div>;
  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-64 shrink-0 border-r border-border p-3 lg:block">{brand}{nav}</aside>
      {open && <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-label="Admin menu"><aside className="h-full w-72 overflow-y-auto bg-background p-3">{brand}{nav}</aside><button aria-label="Close" className="flex-1 bg-black/60" onClick={() => setOpen(false)} /></div>}
      <main className="min-w-0 flex-1 space-y-3 p-3">
        <header className="flex items-center gap-3">
          <button aria-label="Admin menu" onClick={() => setOpen(true)} className="glass grid size-10 shrink-0 place-items-center rounded-full lg:hidden"><Menu className="size-5" /></button>
          <div className="min-w-0 flex-1"><p className="truncate text-xl font-bold">Admin Panel</p><p className="truncate text-xs text-muted-foreground">Complete Control • Manage • Edit • Monitor</p></div>
          <Bell className="size-5 shrink-0" /><p className="text-sm font-bold">Owner</p>
        </header>
        {note && <p role="status" className="rounded-lg border border-primary p-2 text-sm">{note}</p>}
        {children}
      </main>
    </div>
  );
}
