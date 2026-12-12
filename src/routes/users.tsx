import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Users, UserRound, Crown, ShieldCheck, Ban, Search, Plus, Pencil, Eye, Download, Upload, Wallet, CalendarDays, Send, Activity, Trash2, Check, KeyRound, Settings, Home, Headphones, BarChart3, Clock, LockKeyhole, Power, CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { AppMenu } from "@/components/AppMenu";
import { downloadFile } from "@/lib/admin-demo";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { UserAction } from "@/lib/backend/users";
import { AuthorizationPanel } from "@/components/admin/AuthorizationPanel";

type Row = { telegram_id: number; username: string | null; first_name: string | null; last_name: string | null; account_status: string; status: "active" | "inactive" | "banned";
  subscription_id: string; subscription_name: string | null; subscription_expires_at: string | null; wallet_balance: number; registration_date: string | null; last_active: string | null;
  forwarding_limits: { daily: number; groups: number; speed: number }; limits_overridden: boolean; forwarding_used: number; connected_accounts: number; joined_groups: number; referral_code: string | null;
  role: "owner" | "user"; authorization_status: "pending" | "approved" | "rejected" | "revoked"; authorization_reason: string; assigned_accounts: number };
type ListResp = { items: Row[]; total: number; stats: { total: number; active: number; inactive: number; banned: number; newToday: number; newMonth: number } };
type Doc = Record<string, unknown> & { _id?: string };
type Detail = { user: Row; wallet: { balance: number; held: number }; payments: Doc[]; withdrawals: Doc[]; transactions: Doc[]; forwarding: Doc[]; referrals: Doc[]; activity: Doc[] };
const planCodes = ["free", "basic", "pro", "ultra"] as const;
type Tab = "all" | "active" | "inactive" | "premium" | "banned" | "authorization" | "activity" | "export";
const searchSchema = z.object({ q: z.string().max(100).catch(""), tab: z.enum(["all", "active", "inactive", "premium", "banned", "authorization", "activity", "export"]).catch("all"), plan: z.enum(["All", ...planCodes]).catch("All") });
export const Route = createFileRoute("/users")({
  validateSearch: (input: Record<string, unknown>): { q?: string; tab?: Tab; plan?: "All" | typeof planCodes[number] } => searchSchema.parse(input),
  head: () => ({ meta: [
    { title: "User Management — Yonic Forward Pro" },
    { name: "description", content: "Yonic Forward Pro admin user management preview, profiles, wallet adjustments and security actions." },
    { property: "og:title", content: "User Management — Yonic Forward Pro" },
    { property: "og:description", content: "Admin user profiles, subscription controls and activity." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: UsersPage,
});
const nav = [
  { to: "/admin", label: "Admin Dashboard", icon: Home }, { to: "/users", label: "Users Management", icon: Users },
  { to: "/plans", label: "Plans & Subscription", icon: Crown }, { to: "/wallet", label: "Payments & Wallets", icon: Wallet },
  { to: "/settings", label: "Forwarding Control", icon: Send }, { to: "/accounts", label: "Accounts Manager", icon: UserRound },
  { to: "/groups", label: "Groups Manager", icon: Users }, { to: "/schedule", label: "Scheduler & Automation", icon: Clock },
  { to: "/support", label: "Support & Tickets", icon: Headphones }, { to: "/tools", label: "App Settings", icon: Settings },
  { to: "/analytics", label: "Logs & Reports", icon: BarChart3 },
] as const;
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
const inputClass = "w-full min-w-0 rounded-md border border-border bg-input/40 px-3 py-2 text-sm outline-hidden focus:border-primary";
const badge = (plan: string) => plan === "ultra" ? "stat-gold" : plan === "pro" ? "stat-purple" : plan === "basic" ? "stat-blue" : "bg-muted";
const date = (v: unknown) => v ? new Date(String(v)).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
const day = (v: unknown) => v ? new Date(String(v)).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—";
const label = (u: Row) => u.username ? `@${u.username}` : [u.first_name, u.last_name].filter(Boolean).join(" ") || String(u.telegram_id);
const fullName = (u: Row) => [u.first_name, u.last_name].filter(Boolean).join(" ") || "—";
const initials = (u: Row) => (fullName(u) === "—" ? label(u).replace("@", "") : fullName(u)).split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase();
const planName = (u: Row) => u.subscription_name ?? u.subscription_id.charAt(0).toUpperCase() + u.subscription_id.slice(1);
const errText = (e: unknown) => e instanceof ApiError ? (e.status === 403 ? "Owner only: open the Admin Panel from your Owner Telegram account" : e.message) : e instanceof Error ? e.message : "Request failed";
type Action = "edit" | "add" | "wallet" | "deduct" | "plan" | "limits" | "delete" | "sessions" | "password";
function Panel({ title, icon, children, extra }: { title: string; icon: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return <section className="min-w-0 rounded-lg border border-primary/60 bg-card/70"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/60 px-3 py-2"><h2 className="flex items-center gap-2 text-sm font-bold">{icon}{title}</h2>{extra}</header><div className="p-3">{children}</div></section>;
}
function csvRows(rows: Row[]) {
  const keys = ["telegram_id", "username", "first_name", "last_name", "status", "subscription_id", "wallet_balance", "forwarding_used", "registration_date", "last_active"] as const;
  const cell = (value: unknown) => { let text = value == null ? "" : String(value); if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; return `"${text.replace(/"/g, '""')}"`; };
  return [keys.join(","), ...rows.map(u => keys.map(k => cell(u[k])).join(","))].join("\r\n");
}
function HistoryList({ title, rows, render }: { title: string; rows: Doc[] | undefined; render: (d: Doc) => string }) {
  return <div><h3 className="mb-1 text-sm font-semibold">{title} ({rows?.length ?? 0})</h3>{rows?.length ? rows.map((d, i) => <p key={String(d._id ?? i)} className="border-b border-border/60 py-1 text-xs">{render(d)} <span className="text-muted-foreground">· {date(d["createdAt"])}</span></p>) : <p className="text-xs text-muted-foreground">No records</p>}</div>;
}
function UsersPage() {
  const { q = "", tab = "all", plan = "All" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const status = tab === "active" || tab === "inactive" || tab === "banned" ? tab : "all";
  const params = new URLSearchParams({ limit: "100", status, ...(q.trim() ? { q: q.trim() } : {}), ...(plan !== "All" ? { plan } : {}) });
  const list = useQuery({ queryKey: ["admin-users", status, q, plan], queryFn: () => apiFetch<ListResp>(`/api/admin/users?${params}`), refetchInterval: 20000, retry: false });
  const users = list.data?.items ?? [];
  const [focusId, setFocusId] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [dialog, setDialog] = useState<{ action: Action; ids: number[] } | null>(null);
  const [notice, setNotice] = useState("");
  const [preparedExcel, setPreparedExcel] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const filtered = tab === "premium" ? users.filter(u => u.subscription_id !== "free") : users;
  const focus = filtered.find(u => u.telegram_id === focusId) ?? filtered[0];
  const detail = useQuery({ queryKey: ["admin-user", focus?.telegram_id], queryFn: () => apiFetch<Detail>(`/api/admin/users/${focus?.telegram_id}`), enabled: !!focus, retry: false });
  const refresh = () => { setPreparedExcel(null); void qc.invalidateQueries({ queryKey: ["admin-users"] }); void qc.invalidateQueries({ queryKey: ["admin-user"] }); };
  const run = useMutation({
    mutationFn: async ({ ids, call, done }: { ids: number[]; call: (id: number) => Promise<unknown>; done: string }) => {
      const results = await Promise.allSettled(ids.map(call));
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      return { done, ok: results.length - failed.length, failed: failed.length, error: failed[0] ? errText(failed[0].reason) : "" };
    },
    onSuccess: ({ done, ok, failed, error }) => { refresh(); setNotice(failed ? `${done}: ${ok} saved, ${failed} failed — ${error}` : `${done} · saved to database${ok > 1 ? ` (${ok} users)` : ""}`); if (!failed) setDialog(null); },
  });
  const act = (ids: number[], body: UserAction, done: string) => run.mutate({ ids, done, call: id => apiFetch(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) }) });
  const open = (action: Action, ids = focus ? [focus.telegram_id] : []) => { if (!ids.length && action !== "add") { setNotice("Select at least one user"); return; } setDialog({ action, ids }); };
  const toggleBan = (ids: number[], banned: boolean) => act(ids, banned ? { action: "ban" } : { action: "unban" }, banned ? "User banned" : "User unbanned");
  const exportRows = selected.length ? filtered.filter(u => selected.includes(u.telegram_id)) : filtered;
  const prepareExcel = async () => {
    setBusy(true); setNotice("");
    try {
      const Excel = await import("exceljs"); const workbook = new Excel.Workbook();
      const sheet = workbook.addWorksheet("Users");
      const lines = csvRows(exportRows).split("\r\n").map(l => l.slice(1, -1).split('","').map(c => c.replace(/""/g, '"')));
      lines.forEach(l => sheet.addRow(l));
      sheet.getRow(1).font = { bold: true, name: "Arial" };
      sheet.views = [{ state: "frozen", ySplit: 1 }];
      const bytes = await workbook.xlsx.writeBuffer();
      setPreparedExcel(new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      setNotice("Excel file ready");
    } catch { setNotice("Could not prepare Excel file. Try CSV instead."); } finally { setBusy(false); }
  };
  const importUsers = async (file: File) => {
    setBusy(true);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("File must be under 2 MB");
      let rows: unknown[][] = [];
      if (/\.xlsx$/i.test(file.name)) {
        const Excel = await import("exceljs"); const workbook = new Excel.Workbook();
        await workbook.xlsx.load(await file.arrayBuffer());
        workbook.worksheets[0]?.eachRow(row => { rows.push(Array.isArray(row.values) ? row.values.slice(1) : []); });
      } else if (/\.csv$/i.test(file.name)) {
        const text = await file.text();
        rows = text.trim().split(/\r?\n/).map(line => {
          const fields: string[] = []; let value = "", quoted = false;
          for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (quoted && line[i + 1] === '"') { value += '"'; i++; } else quoted = !quoted; } else if (c === "," && !quoted) { fields.push(value); value = ""; } else value += c ?? ""; }
          if (quoted) throw new Error("Invalid CSV quoting"); fields.push(value); return fields;
        });
      } else throw new Error("Choose CSV or Excel (.xlsx)");
      if (rows.length < 2 || rows.length > 1001) throw new Error("Import 1–1,000 users at a time");
      const header = rows.shift()?.map(String) ?? [];
      const clean = (v: unknown) => { const t = v == null ? "" : String(v).replace(/^'(?=[=+\-@])/, "").trim(); return t || undefined; };
      const payload = rows.map(row => { const r: Record<string, unknown> = {}; header.forEach((k, i) => { r[k] = clean(row[i]); }); return { telegram_id: Number(r["telegram_id"]), username: r["username"], first_name: r["first_name"], last_name: r["last_name"] }; });
      const res = await apiFetch<{ inserted: number; skipped: number }>("/api/admin/users", { method: "POST", body: JSON.stringify({ users: payload }) });
      refresh(); setNotice(`${res.inserted} users imported${res.skipped ? `, ${res.skipped} already existed` : ""}`);
    } catch (e) { setNotice(errText(e)); } finally { setBusy(false); }
  };
  const switchTab = (value: Tab) => void navigate({ search: prev => ({ ...prev, tab: value }) });
  const stats = list.data?.stats;
  const d = detail.data;
  return <main className="min-h-screen bg-app text-foreground lg:flex">
    <aside className="hidden w-56 shrink-0 border-r border-border bg-background/80 p-3 lg:block">
      <div className="mb-4 flex items-center gap-2"><div className="grid size-11 place-items-center rounded-full bg-accent-foreground text-background"><Send /></div><div><Crown className="size-5 text-gold"/><p className="font-bold leading-tight">Yonic<br/>Forward Pro</p><p className="text-xs text-muted-foreground">Admin Panel</p></div></div>
      <p className="stat-gold mb-3 rounded-lg border px-2 py-2 text-center text-xs font-bold">OWNER · FULL CONTROL</p>
      <nav className="space-y-2">{nav.map(({ to, label, icon: Icon }) => <Button key={to} asChild variant="outline" className={`w-full justify-start px-2 text-xs ${to === "/users" ? "btn-glow" : "glass"}`}><Link to={to}><Icon/>{label}</Link></Button>)}</nav>
    </aside>
    <div className="mx-auto w-full min-w-0 max-w-[1500px] space-y-4 p-3 md:p-5">
      <header className="flex flex-wrap items-center gap-3"><div className="lg:hidden"><AppMenu/></div><ShieldCheck className="hidden size-9 shrink-0 text-primary sm:block"/><div className="min-w-0 flex-1"><h1 className="text-xl font-black italic md:text-2xl">User Management</h1><p className="mt-1 text-xs text-muted-foreground">Yonic Forward Pro · Admin Panel</p></div><span className={`rounded-md border px-2 py-1 text-xs font-bold ${list.isSuccess ? "border-success text-success" : "border-gold text-gold"}`}>{list.isSuccess ? "LIVE DATABASE" : list.isLoading ? "CONNECTING…" : "NOT CONNECTED"}</span></header>
      {list.isError && <p role="alert" className="rounded-md border border-destructive/60 bg-card p-3 text-sm text-destructive">Users could not load: {errText(list.error)}</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">{[
        { label: "Total Users", value: stats?.total, icon: Users, style: "stat-blue" }, { label: "Active Users", value: stats?.active, icon: UserRound, style: "stat-green" },
        { label: "Inactive Users", value: stats?.inactive, icon: Activity, style: "stat-purple" }, { label: "Banned Users", value: stats?.banned, icon: Ban, style: "stat-red" },
        { label: "New Today", value: stats?.newToday, icon: CalendarPlus, style: "stat-gold" }, { label: "New This Month", value: stats?.newMonth, icon: CalendarDays, style: "stat-blue" },
      ].map(({label,value,icon:Icon,style}) => <div key={label} className={`flex min-h-20 min-w-0 items-center gap-2 rounded-lg border p-3 ${style}`}><Icon className="size-7 shrink-0"/><div className="min-w-0"><p className="text-xs">{label}</p><p className="break-words text-lg font-black">{value ?? "—"}</p></div></div>)}</div>
      <nav className="flex flex-wrap gap-2" aria-label="User views">{([
        ["all", "All Users", Users], ["active", "Active Users", Check], ["inactive", "Inactive Users", Activity], ["premium", "Premium Users", Crown], ["banned", "Banned Users", Ban], ["authorization", "Authorization", ShieldCheck], ["activity", "User Activity", Activity], ["export", "Import / Export", Download],
      ] as const).map(([key,label,Icon]) => <Button key={key} size="sm" variant="outline" onClick={() => switchTab(key)} className={tab === key ? "btn-glow" : "glass"}><Icon/>{label}</Button>)}</nav>
      {notice && <p role="status" className="rounded-md border border-gold/50 bg-card p-3 text-sm text-gold">{notice}</p>}
      {!["activity", "export", "authorization"].includes(tab) && <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(320px,1fr)]">
        <Panel title={`All Users (${list.data ? (tab === "premium" ? filtered.length : list.data.total) : 0})`} icon={<Users className="size-5"/>} extra={<Button size="sm" className="btn-glow" onClick={() => open("add")}><Plus/>Add User</Button>}>
          <div className="mb-3 flex flex-wrap gap-2"><label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-input/40 px-2"><Search className="size-4 shrink-0"/><input aria-label="Search User" maxLength={100} className="w-full min-w-0 bg-transparent py-2 text-xs outline-hidden" placeholder="Telegram ID, Username, Name…" value={q} onChange={e => { setPreparedExcel(null); void navigate({ search: prev => ({...prev, q:e.target.value}) }); }}/></label><select aria-label="Filter by plan" className={`${inputClass} w-auto`} value={plan} onChange={e => { setPreparedExcel(null); void navigate({ search: prev => ({ ...prev, plan: z.enum(["All", ...planCodes]).parse(e.target.value) }) }); }}><option value="All">All Plans</option>{planCodes.map(p => <option key={p} value={p}>{p[0]?.toUpperCase() + p.slice(1)}</option>)}</select></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead><tr className="border-b border-border text-muted-foreground"><th className="p-2"><input aria-label="Select all users" type="checkbox" checked={filtered.length > 0 && filtered.every(u => selected.includes(u.telegram_id))} onChange={e => setSelected(e.target.checked ? filtered.map(u=>u.telegram_id) : [])}/></th><th className="py-2">User Info</th><th>Plan</th><th>Authorization</th><th>Balance</th><th>Forwards</th><th>Limits</th><th>Joined</th><th>Status</th><th>Actions</th></tr></thead><tbody>{filtered.map(u => <tr key={u.telegram_id} className={`border-b border-border/60 ${focus?.telegram_id === u.telegram_id ? "bg-primary/10" : ""}`}><td className="p-2"><input type="checkbox" aria-label={`Select ${label(u)}`} checked={selected.includes(u.telegram_id)} onChange={e => setSelected(prev => e.target.checked ? [...prev,u.telegram_id] : prev.filter(id => id !== u.telegram_id))}/></td><td className="py-3 pr-2"><Button variant="ghost" className="h-auto justify-start gap-2 p-0" onClick={() => setFocusId(u.telegram_id)}><span className="grid size-8 shrink-0 place-items-center rounded-full border border-accent-foreground bg-accent text-xs">{initials(u)}</span><span className="text-left text-xs"><span className="block">{label(u)}</span><span className="block text-[10px] text-muted-foreground">ID: {u.telegram_id}</span></span></Button></td><td><span className={`rounded-md border px-2 py-1 ${badge(u.subscription_id)}`}>{planName(u)}</span></td><td><span className={`rounded-md border px-2 py-1 ${u.role === "owner" || u.authorization_status === "approved" ? "border-success text-success" : u.authorization_status === "pending" ? "border-gold text-gold" : "border-destructive text-destructive"}`}>{u.role === "owner" ? "Owner" : u.authorization_status}</span></td><td className="pr-2 font-semibold text-success">{money(u.wallet_balance)}</td><td>{u.forwarding_used.toLocaleString()}</td><td><span className="block">{u.forwarding_limits.daily.toLocaleString()}/d</span><span className="text-muted-foreground">{u.forwarding_limits.groups} Groups</span></td><td className="text-[10px]">{day(u.registration_date)}</td><td><span className={`rounded-md px-2 py-1 ${u.status === "banned" ? "bg-destructive/20 text-destructive" : u.status === "inactive" ? "bg-gold/20 text-gold" : "bg-success/20 text-success"}`}>{u.status === "banned" ? "Banned" : u.account_status === "inactive" ? "Deactivated" : u.status === "inactive" ? "Inactive" : "Active"}</span></td><td><div className="flex gap-1"><Button title="Edit user" aria-label={`Edit ${label(u)}`} variant="outline" size="icon" className="size-7" onClick={()=>open("edit",[u.telegram_id])}><Pencil/></Button><Button title="User details" aria-label={`View ${label(u)}`} variant="outline" size="icon" className="size-7" onClick={()=>setFocusId(u.telegram_id)}><Eye/></Button><Button title={u.status === "banned" ? "Unban user" : "Ban user"} aria-label={`${u.status === "banned" ? "Unban" : "Ban"} ${label(u)}`} disabled={run.isPending} variant="outline" size="icon" className="size-7 text-destructive" onClick={()=>toggleBan([u.telegram_id],u.status !== "banned")}><Ban/></Button></div></td></tr>)}</tbody></table></div>
          {!filtered.length && <p className="py-8 text-center text-sm text-muted-foreground">{list.isLoading ? "Loading users…" : list.isError ? "No data — database or Owner sign-in not available" : "No users found"}</p>}<p className="mt-3 text-xs text-muted-foreground">{selected.length} selected · {filtered.length} users</p>
        </Panel>
        <Panel title="User Details" icon={<UserRound className="size-5"/>} extra={<Button size="sm" variant="outline" onClick={()=>switchTab("activity")}><Eye/>View Activity</Button>}>
          {focus ? <><div className="mb-4 flex items-center gap-3"><div className="grid size-16 shrink-0 place-items-center rounded-full border-2 border-accent-foreground bg-accent text-xl font-bold">{initials(focus)}</div><div className="min-w-0"><h3 className="break-all font-bold">{label(focus)}</h3><p className="text-xs text-muted-foreground">{fullName(focus)}</p><p className="text-xs text-muted-foreground">ID: {focus.telegram_id}</p><div className="mt-2 flex gap-2"><span className={`rounded-md border px-2 text-xs ${badge(focus.subscription_id)}`}>{planName(focus)} Plan</span><span className="rounded-md border px-2 text-xs">{focus.role === "owner" ? "Verified Owner" : `Authorization: ${focus.authorization_status}`}</span><span className={`text-xs ${focus.status === "banned" ? "text-destructive" : focus.status === "inactive" ? "text-gold" : "text-success"}`}>{focus.status === "banned" ? "Banned" : focus.account_status === "inactive" ? "Deactivated" : focus.status === "inactive" ? "Inactive" : "Active"}</span></div></div></div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 border-y border-border py-3 text-xs">{[["Wallet Balance",money(d?.wallet.balance ?? focus.wallet_balance)],["Held",money(d?.wallet.held ?? 0)],["Plan Expiry",day(focus.subscription_expires_at)],["Daily Limit",`${focus.forwarding_limits.daily.toLocaleString()} / day${focus.limits_overridden ? " (custom)" : ""}`],["Forwarding Used",focus.forwarding_used.toLocaleString()],["Group Limit",`${focus.forwarding_limits.groups} Groups`],["Speed Limit",`${focus.forwarding_limits.speed} msg / sec`],["Connected Accounts",String(d?.user.connected_accounts ?? focus.connected_accounts)],["Joined Groups",String(d?.user.joined_groups ?? focus.joined_groups)],["Registered",day(focus.registration_date)]].map(([k,v])=><div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="mt-1 font-bold">{v}</dd></div>)}</dl>
          <div className="mt-3 grid grid-cols-2 gap-2">{([["edit","Edit User",Pencil],["plan","Change / Extend Plan",Crown],["wallet","Add Balance",Plus],["deduct","Deduct Balance",Wallet],["limits","Edit Limits",Settings],["sessions","Reset Sessions",KeyRound],["password","Reset Password",LockKeyhole],["delete","Delete User",Trash2]] as const).map(([action,lbl,Icon])=><Button key={action} variant={action==="delete"?"destructive":"outline"} size="sm" className={action==="edit"?"btn-glow":""} onClick={()=>open(action)}><Icon/><span className="whitespace-normal text-[11px]">{lbl}</span></Button>)}</div><p className="mt-3 text-xs text-muted-foreground">Last active: {date(focus.last_active)} · Registered: {day(focus.registration_date)}</p><Button variant="outline" className="mt-2 w-full" disabled={run.isPending} onClick={()=>act([focus.telegram_id], { action: "reset_limits" }, "Limits reset to plan defaults")}><Settings/>Reset Limits</Button><Button variant="outline" className="mt-2 w-full" disabled={run.isPending} onClick={()=>act([focus.telegram_id], focus.account_status === "inactive" ? { action: "activate" } : { action: "deactivate" }, focus.account_status === "inactive" ? "User activated" : "User deactivated")}><Power/>{focus.account_status === "inactive" ? "Activate User" : "Deactivate User"}</Button><Button variant="outline" className="mt-2 w-full" disabled={run.isPending} onClick={()=>toggleBan([focus.telegram_id],focus.status !== "banned")}><Ban/>{focus.status === "banned" ? "Unban User" : "Ban User"}</Button>
          <div className="mt-4 border-t border-border pt-3"><h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Users className="size-4"/>Accounts & Groups</h3><p className="text-xs text-muted-foreground">{d?.user.connected_accounts ?? focus.connected_accounts} connected accounts · {focus.assigned_accounts} assigned · {d?.user.joined_groups ?? focus.joined_groups} groups</p><div className="mt-2 flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => switchTab("authorization")}><ShieldCheck/>Authorization</Button><Button asChild variant="outline" size="sm"><Link to="/admin/accounts">Accounts</Link></Button><Button asChild variant="outline" size="sm"><Link to="/admin/groups">Groups</Link></Button></div></div></> : <p className="text-sm text-muted-foreground">{list.isSuccess ? "No users yet — users appear after they open the Mini App" : "Select a user"}</p>}
        </Panel>
      </div>}
      {tab === "authorization" && <AuthorizationPanel users={users} onChanged={refresh} />}
      {(tab === "activity") && <Panel title="User Activity & History" icon={<Activity className="size-5"/>}><label className="mb-3 block text-xs">User<select className={`${inputClass} mt-1`} value={focus?.telegram_id ?? ""} onChange={e=>setFocusId(Number(e.target.value))}>{users.map(u=><option key={u.telegram_id} value={u.telegram_id}>{label(u)}</option>)}</select></label>
        {detail.isError ? <p className="text-sm text-destructive">{errText(detail.error)}</p> : !d ? <p className="text-sm text-muted-foreground">{focus ? "Loading…" : "No user selected"}</p> : <div className="grid gap-4 md:grid-cols-2">
          <HistoryList title="Payment History" rows={d.payments} render={x => `${money(Number(x["amount"] ?? 0))} · ${String(x["method"] ?? "")} · ${String(x["status"] ?? "")}`}/>
          <HistoryList title="Withdrawal History" rows={d.withdrawals} render={x => `${money(Number(x["amount"] ?? 0))} · ${String(x["method"] ?? "")} · ${String(x["status"] ?? "")}`}/>
          <HistoryList title="Wallet Transactions" rows={d.transactions} render={x => `${money(Number(x["amount"] ?? 0))} · ${String(x["type"] ?? "")} · ${String(x["reason"] ?? "")}`}/>
          <HistoryList title="Forwarding History" rows={d.forwarding} render={x => `${String(x["sourceChatId"] ?? "")} → ${Array.isArray(x["targetChatIds"]) ? x["targetChatIds"].length : 0} groups · ${String(x["status"] ?? "")}`}/>
          <HistoryList title="Referral History" rows={d.referrals} render={x => `Level ${String(x["level"] ?? "?")} · ${String(x["referrerTelegramId"] ?? "")} → ${String(x["referredTelegramId"] ?? "")}`}/>
          <HistoryList title="Activity Log" rows={d.activity} render={x => String(x["action"] ?? "")}/>
        </div>}</Panel>}
      <div className="grid gap-4">
        <Panel title={tab==="export" ? "Import / Export Users" : "Bulk Actions"} icon={<Download className="size-5"/>}>
          <div className="grid grid-cols-2 gap-2"><Button variant="outline" size="sm" disabled={busy} onClick={()=>fileRef.current?.click()}><Upload/>Import Users</Button><Button variant="outline" size="sm" disabled={!exportRows.length} onClick={()=>downloadFile(new Blob([csvRows(exportRows)],{type:"text/csv;charset=utf-8"}),"users.csv")}><Download/>Export CSV</Button><Button variant="outline" size="sm" disabled={busy || !exportRows.length} className="col-span-2" onClick={()=>preparedExcel?downloadFile(preparedExcel,"users.xlsx"):void prepareExcel()}><Download/>{busy?"Preparing…":preparedExcel?"Download Excel":"Prepare Excel"}</Button></div>
          <input ref={fileRef} type="file" accept=".csv,.xlsx" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void importUsers(file);e.target.value="";}}/>
          <p className="my-3 text-xs text-muted-foreground">CSV / Excel · {exportRows.length} users · Import columns: telegram_id, username, first_name, last_name (up to 1,000 rows)</p>
          <div className="grid grid-cols-2 gap-2">{([["wallet","Bulk Add Balance",Plus],["deduct","Bulk Deduct",Wallet],["plan","Bulk Change Plan",Crown],["limits","Bulk Edit Limits",Settings]] as const).map(([action,lbl,Icon])=><Button key={action} variant="outline" size="sm" disabled={!selected.length} onClick={()=>open(action,selected)}><Icon/><span className="whitespace-normal text-[11px]">{lbl}</span></Button>)}<Button variant="destructive" size="sm" disabled={!selected.length || run.isPending} onClick={()=>toggleBan(selected,true)}><Ban/>Bulk Ban</Button><Button variant="outline" size="sm" disabled={!selected.length || run.isPending} onClick={()=>toggleBan(selected,false)}><Check/>Bulk Unban</Button></div>
        </Panel>
      </div>
      <p className="text-xs text-muted-foreground">Data loads from MongoDB and refreshes every 20 seconds · Every Owner change is recorded in activity logs.</p>
    </div>
    {dialog && <ActionDialog key={`${dialog.action}-${dialog.ids.join()}`} action={dialog.action} user={users.find(u=>u.telegram_id===dialog.ids[0])} count={dialog.ids.length} pending={run.isPending} onClose={()=>setDialog(null)} onSubmit={(values)=>{
      const ids = dialog.ids;
      if (dialog.action==="add") { run.mutate({ ids: [0], done: "User added", call: () => apiFetch("/api/admin/users", { method: "POST", body: JSON.stringify({ users: [values] }) }).then(r => { if ((r as { inserted: number }).inserted === 0) throw new Error("A user with this Telegram ID already exists"); }) }); return; }
      if (dialog.action==="delete") { run.mutate({ ids, done: "User deleted", call: id => apiFetch(`/api/admin/users/${id}`, { method: "DELETE", body: JSON.stringify({ confirm: id }) }) }); setSelected(prev=>prev.filter(id=>!ids.includes(id))); return; }
      if (dialog.action==="sessions"||dialog.action==="password") { setDialog(null); return; }
      if (dialog.action==="wallet"||dialog.action==="deduct") { const amount = Number(values["amount"]) * (dialog.action==="deduct" ? -1 : 1); const batch = crypto.randomUUID(); run.mutate({ ids, done: dialog.action==="deduct" ? "Balance deducted" : "Balance added", call: id => apiFetch("/api/admin/wallet/adjust", { method: "POST", body: JSON.stringify({ telegramId: id, amount, reason: String(values["reason"] || "Owner adjustment"), idempotencyKey: `${batch}-${id}` }) }) }); return; }
      if (dialog.action==="plan") { act(ids, { action: "plan", subscription_id: String(values["plan"]), expires_at: new Date(String(values["expiry"])) }, "Subscription updated"); return; }
      if (dialog.action==="limits") { act(ids, { action: "limits", forwarding_limits: { daily: Number(values["daily"]), groups: Number(values["groups"]), speed: Number(values["speed"]) } }, "Limits updated"); return; }
      act(ids, { action: "edit", ...(values as { username?: string; first_name?: string; last_name?: string }) }, "User updated");
    }}/>}
  </main>;
}
const dialogSchemas = {
  add: z.object({ telegram_id: z.number().int().positive(), username: z.string().regex(/^@?[a-zA-Z0-9_]{3,32}$/, "Username: 3–32 letters, numbers or underscores").optional(), first_name: z.string().trim().min(1).max(128).optional(), last_name: z.string().trim().max(128).optional() }),
  edit: z.object({ username: z.string().regex(/^@?[a-zA-Z0-9_]{3,32}$/, "Username: 3–32 letters, numbers or underscores").optional(), first_name: z.string().trim().min(1).max(128).optional(), last_name: z.string().trim().max(128).optional() }),
  money: z.object({ amount: z.number().finite().positive().max(10000000), reason: z.string().trim().max(200) }),
  plan: z.object({ plan: z.enum(planCodes), expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose an expiry date") }),
  limits: z.object({ daily: z.number().int().min(0).max(1000000), groups: z.number().int().min(0).max(1000000), speed: z.number().int().min(1).max(100) }),
};
function ActionDialog({ action, user, count, pending, onClose, onSubmit }: { action: Action; user: Row | undefined; count: number; pending: boolean; onClose:()=>void; onSubmit:(values:Record<string,unknown>)=>void }) {
  const [form, setForm] = useState<Record<string,string>>({ telegram_id:"", first_name:user?.first_name??"", last_name:user?.last_name??"", username:user?.username??"", plan:user?.subscription_id??"free", expiry:(user?.subscription_expires_at ?? new Date(Date.now()+30*86400000).toISOString()).slice(0,10), daily:String(user?.forwarding_limits.daily??50), groups:String(user?.forwarding_limits.groups??10), speed:String(user?.forwarding_limits.speed??1), amount:"", reason:"" });
  const [error,setError]=useState("");
  const field=(key:string,lbl:string,type="text",maxLength=100,required=true)=><label className="block text-sm">{lbl}<input required={required} type={type} maxLength={maxLength} min={type==="number"?key==="speed"||key==="amount"?1:0:undefined} max={type==="number"?key==="speed"?100:10000000:undefined} step={key==="amount"?"0.01":type==="number"?"1":undefined} className={`${inputClass} mt-1`} value={form[key]??""} onChange={e=>setForm(prev=>({...prev,[key]:e.target.value}))}/></label>;
  const title = ({add:"Add User",edit:"Edit User",wallet:"Add Balance",deduct:"Deduct Balance",plan:"Change / Extend Subscription",limits:"Edit User Limits",delete:"Delete User",sessions:"Reset Sessions",password:"Reset Password"} as const)[action];
  const opt = (k: string) => form[k]?.trim() || undefined;
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg"><DialogTitle>{title}</DialogTitle><DialogDescription>{count>1?`${count} selected users`:user?label(user):"New user record"}</DialogDescription><form className="space-y-3" onSubmit={e=>{e.preventDefault();setError("");
    let values: Record<string, unknown> = {}; let schema: z.ZodTypeAny | null = null;
    if(action==="add"){values={telegram_id:Number(form["telegram_id"]),username:opt("username"),first_name:opt("first_name"),last_name:opt("last_name")};schema=dialogSchemas.add;}
    if(action==="edit"){values={username:opt("username"),first_name:opt("first_name"),last_name:opt("last_name")};schema=dialogSchemas.edit;}
    if(action==="wallet"||action==="deduct"){values={amount:Number(form["amount"]),reason:form["reason"]??""};schema=dialogSchemas.money;}
    if(action==="plan"){values={plan:form["plan"],expiry:form["expiry"]};schema=dialogSchemas.plan;}
    if(action==="limits"){values={daily:Number(form["daily"]),groups:Number(form["groups"]),speed:Number(form["speed"])};schema=dialogSchemas.limits;}
    if(schema){const parsed=schema.safeParse(values);if(!parsed.success){setError(parsed.error.issues[0]?.message??"Invalid value");return;}}
    onSubmit(values);}}>
    {(action==="add"||action==="edit")&&<>{action==="add"&&field("telegram_id","Telegram ID (numeric)","text",16)}{field("first_name","First Name","text",128,false)}{field("last_name","Last Name","text",128,false)}{field("username","Username","text",33,false)}</>}
    {(action==="wallet"||action==="deduct")&&<>{field("amount","Amount (₹)","number")}{field("reason","Reason","text",200,false)}</>}
    {action==="plan"&&<><label className="block text-sm">Plan<select className={`${inputClass} mt-1`} value={form["plan"]} onChange={e=>setForm(prev=>({...prev,plan:e.target.value}))}>{planCodes.map(p=><option key={p} value={p}>{p[0]?.toUpperCase()+p.slice(1)}</option>)}</select></label>{field("expiry","Expiry Date","date")}<Button type="button" variant="outline" size="sm" onClick={()=>setForm(prev=>({...prev,expiry:new Date(Date.now()-86400000).toISOString().slice(0,10)}))}><CalendarDays/>Expire Now</Button></>}
    {action==="limits"&&<>{field("daily","Daily Messages","number")}{field("groups","Group Limit","number")}{field("speed","Speed (messages / sec)","number")}</>}
    {action==="delete"&&<p className="text-sm text-destructive">Permanently delete {count>1?`${count} users`:"this user"} from the database? Users with money in their wallet cannot be deleted. This cannot be undone.</p>}
    {(action==="sessions"||action==="password")&&<p className="text-sm text-gold">Users sign in with Telegram, so there is no password or app session to reset here.</p>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={pending} className={action==="delete"?"":"btn-glow"} variant={action==="delete"?"destructive":"default"}>{pending?"Saving…":action==="delete"?"Delete":action==="sessions"||action==="password"?"Close":"Save"}</Button></div>
  </form></DialogContent></Dialog>;
}
