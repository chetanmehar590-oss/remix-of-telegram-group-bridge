import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Lock, Smartphone, History, Globe, Bell, Wrench, Siren, LogOut, AlertTriangle, Search, Ban, UserX, Check, Activity, Settings } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { apiFetch, ApiError } from "@/lib/api-client";
import { ALERT_KEYS, SECURITY_BOUNDS, type SecuritySettings } from "@/lib/backend/security";

export const Route = createFileRoute("/admin_/security")({ head: () => ({ meta: [
  { title: "System Security & Owner Control — Yonic Forward Pro Admin" }, { name: "description", content: "Owner-only security: sessions, login protection, blocked users, API security and security settings." },
  { property: "og:title", content: "System Security & Owner Control — Yonic Forward Pro Admin" }, { property: "og:description", content: "Owner-only security controls for the Admin Panel and Mini App." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
] }), component: SecurityPage });

type LogRow = { event: string; severity: string; user_id: number | null; ip: string | null; at: string; detail: string };
type Session = { sid: string; tg_id: number; is_owner: boolean; device: string; ip: string; created_at: string; last_seen_at: string; expires_at: string; current: boolean };
type Dash = { status: string; settings: SecuritySettings & { last_check_at: string | null }; sessions: Session[]; failedLogins24h: number; suspicious24h: number; blockedUsers: number; blockedIps: number;
  recentLogins: LogRow[]; suspiciousRequests: LogRow[]; apiChecks: { key: string; label: string; ok: boolean }[]; lastSecurityCheck: string | null };
type SecUser = { telegram_id: number; username: string | null; first_name: string | null; account_status: string; blocked_until: string | null; block_reason: string | null; warnings: number; last_active: string | null };
type Activity = { security: { event: string; severity: string; ip: string | null; at: string }[]; activity: { action: string; at: string }[]; sessions: { sid: string; device: string; created_at: string; revoked: boolean }[] };

const post = (body: unknown) => apiFetch<unknown>("/api/admin/security", { method: "POST", body: JSON.stringify(body) });
const when = (s: string | null) => s ? new Date(s).toLocaleString() : "—";
const errText = (e: unknown) => e instanceof ApiError && e.status === 401 ? "Sign in as the Owner inside Telegram to use Security." : e instanceof ApiError && e.status === 403 ? "Only the Owner can open Security." : e instanceof Error ? e.message : "Something went wrong";
const ALERT_LABELS: Record<(typeof ALERT_KEYS)[number], string> = { ownerLogin: "New Owner login", failedLogins: "Failed login attempts", suspicious: "Suspicious activity", userBlocked: "User blocked", securityChanges: "Account security changes", sessionRevoked: "Session revoked", unusualApi: "Unusual API activity" };
const NUM_LABELS: Record<keyof typeof SECURITY_BOUNDS, string> = { sessionTimeoutMinutes: "Session timeout (minutes)", maxLoginAttempts: "Maximum login attempts", loginWindowMinutes: "Failed-login window (minutes)", blockMinutes: "Temporary block (minutes)", apiRateLimitPerMinute: "API rate limit (requests/minute)" };

function Box({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) { return <section className="glass min-w-0 rounded-xl p-3"><h2 className="mb-2 flex items-center gap-2 font-bold">{icon}{title}</h2>{children}</section>; }
function Toggle({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) { return <label className="flex items-center justify-between gap-3 border-b border-border py-2 text-sm"><span className="min-w-0">{label}</span><input type="checkbox" role="switch" aria-label={label} checked={value} disabled={disabled} onChange={e => onChange(e.target.checked)} className="size-4 shrink-0 accent-primary" /></label>; }
const field = "w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm outline-hidden focus:border-primary";
function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) { return <div className="glass min-w-0 rounded-xl p-3"><p className="truncate text-xs text-muted-foreground">{label}</p><p className={`truncate text-lg font-extrabold ${tone ?? ""}`}>{value}</p></div>; }
function Logs({ rows, empty }: { rows: LogRow[]; empty: string }) { return rows.length ? <ul className="max-h-64 space-y-1 overflow-y-auto text-xs">{rows.map((r, i) => <li key={i} className="border-b border-border py-1"><span className={r.severity === "info" ? "" : r.severity === "critical" ? "text-destructive" : "text-gold"}>{r.event.replace(/_/g, " ")}</span>{r.user_id ? ` · ${r.user_id}` : ""}{r.ip ? ` · ${r.ip}` : ""}<span className="block text-muted-foreground">{when(r.at)}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">{empty}</p>; }

function SecurityPage() {
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const dash = useQuery({ queryKey: ["security"], queryFn: () => apiFetch<Dash>("/api/admin/security"), refetchInterval: 20000, retry: false });
  const act = useMutation({ mutationFn: post, onSuccess: () => { void qc.invalidateQueries({ queryKey: ["security"] }); void qc.invalidateQueries({ queryKey: ["security-users"] }); }, onError: e => setNotice(errText(e)) });
  const run = (body: Record<string, unknown>, ok: string) => act.mutate(body, { onSuccess: () => setNotice(ok) });
  const d = dash.data;

  const [draft, setDraft] = useState<SecuritySettings | null>(null);
  useEffect(() => { if (d && !draft) { const { last_check_at: _ignored, ...s } = d.settings; setDraft(s); } }, [d, draft]);
  const [q, setQ] = useState(""); const [term, setTerm] = useState("");
  const users = useQuery({ queryKey: ["security-users", term], queryFn: () => apiFetch<{ users: SecUser[] }>(`/api/admin/security/users?q=${encodeURIComponent(term)}`), enabled: !!term, retry: false });
  const [focus, setFocus] = useState<number | null>(null);
  const history = useQuery({ queryKey: ["security-users", "activity", focus], queryFn: () => apiFetch<Activity>(`/api/admin/security/users?user=${focus}`), enabled: focus !== null, retry: false });
  const [reason, setReason] = useState(""); const [minutes, setMinutes] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);
  const logout = async () => { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {}); setNotice("Logged out. Reopen the Mini App to sign in again."); void qc.invalidateQueries(); };

  return (
    <AdminShell>
      <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4"><ShieldCheck className="size-14 shrink-0 text-success" /><div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold italic">System Security & Owner Control</h1><p className="text-sm text-muted-foreground">Only the Owner controls the Admin Panel and Mini App — no other admins.</p></div>
        <button onClick={() => void logout()} className="flex items-center gap-2 rounded-md border border-destructive p-2 text-sm"><LogOut className="size-4" />Logout</button></section>
      {dash.isError && <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive p-2 text-sm"><AlertTriangle className="size-4 shrink-0 text-destructive" />{errText(dash.error)}</p>}
      {notice && <p role="status" className="rounded-lg border border-primary p-2 text-sm">{notice}</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Security Status" value={d?.status ?? "—"} tone={d?.status === "Protected" ? "text-success" : d ? "text-gold" : ""} />
        <Stat label="Active Sessions" value={d?.sessions.length ?? "—"} />
        <Stat label="Failed Logins (24h)" value={d?.failedLogins24h ?? "—"} />
        <Stat label="Suspicious Requests (24h)" value={d?.suspicious24h ?? "—"} />
        <Stat label="Blocked Users" value={d?.blockedUsers ?? "—"} />
        <Stat label="Blocked IPs (temporary)" value={d?.blockedIps ?? "—"} />
        <Stat label="API Security" value={d ? (d.apiChecks.every(c => c.ok) ? "Configured" : "Incomplete") : "—"} />
        <Stat label="Last Security Check" value={d ? when(d.lastSecurityCheck) : "—"} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <Box title="Active Sessions" icon={<Smartphone className="size-5" />}>
          {d?.sessions.length ? <ul className="max-h-72 space-y-2 overflow-y-auto text-xs">{d.sessions.map(s => <li key={s.sid} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border pb-2">
            <span className="min-w-0"><b>{s.is_owner ? "Owner" : `User ${s.tg_id}`}</b>{s.current && <span className="text-success"> · this device</span>}<span className="block truncate text-muted-foreground">{s.device} · {s.ip}</span><span className="block text-muted-foreground">Created {when(s.created_at)} · seen {when(s.last_seen_at)}</span></span>
            {!s.current && <button aria-label={`Revoke session ${s.sid.slice(0, 8)}`} disabled={act.isPending} onClick={() => run({ action: "revoke_session", sid: s.sid }, "Session revoked")} className="rounded-md border border-destructive px-2 py-1">Revoke</button>}</li>)}</ul>
            : <p className="text-sm text-muted-foreground">{d ? "No active sessions." : "—"}</p>}
          <button disabled={!d || act.isPending} onClick={() => run({ action: "revoke_others" }, "All other sessions revoked")} className="mt-2 w-full rounded-md border border-border p-2 text-sm">Revoke All Other Sessions</button>
          {!confirmAll ? <button disabled={!d} onClick={() => setConfirmAll(true)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-destructive p-2 text-sm"><LogOut className="size-4" />Force Logout Everyone</button>
            : <div className="mt-2 flex gap-2"><button onClick={() => { run({ action: "force_logout_all" }, "Every session was ended, including yours"); setConfirmAll(false); }} className="flex-1 rounded-md bg-destructive p-2 text-sm font-bold text-destructive-foreground">Confirm</button><button onClick={() => setConfirmAll(false)} className="flex-1 rounded-md border border-border p-2 text-sm">Cancel</button></div>}
        </Box>
        <Box title="Recent Login Activity" icon={<History className="size-5" />}><Logs rows={d?.recentLogins ?? []} empty="No logins recorded yet." /></Box>
        <Box title="Suspicious Requests" icon={<Siren className="size-5 text-destructive" />}><Logs rows={d?.suspiciousRequests ?? []} empty="Nothing suspicious recorded." /></Box>
        <Box title="User Security" icon={<Search className="size-5" />}>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setTerm(q.trim()); setFocus(null); }}><input aria-label="Telegram ID or username" value={q} onChange={e => setQ(e.target.value)} placeholder="Telegram ID or @username" className={field} /><button className="btn-glow rounded-md px-3 text-sm">Search</button></form>
          {users.isError && <p className="mt-2 text-sm text-destructive">{errText(users.error)}</p>}
          <ul className="mt-2 space-y-1 text-sm">{users.data?.users.map(u => <li key={u.telegram_id}><button onClick={() => setFocus(u.telegram_id)} className={`w-full rounded-md border p-2 text-left ${focus === u.telegram_id ? "border-primary" : "border-border"}`}><b>{u.username ? `@${u.username}` : u.first_name ?? "User"}</b> · {u.telegram_id}<span className="block text-xs text-muted-foreground">Status: {u.account_status}{u.blocked_until ? ` · blocked ${u.blocked_until === "permanent" ? "until unblocked" : `until ${when(u.blocked_until)}`}` : ""} · {u.warnings} warnings</span></button></li>)}
            {term && users.data && !users.data.users.length && <li className="text-muted-foreground">No users found.</li>}</ul>
          {focus !== null && (() => { const u = users.data?.users.find(x => x.telegram_id === focus); return <div className="mt-2 space-y-2 border-t border-border pt-2">
            <input aria-label="Reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason (required)" className={field} />
            <input aria-label="Block minutes" inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value.replace(/\D/g, ""))} placeholder="Block minutes (empty = until unblocked)" className={field} />
            <div className="grid grid-cols-3 gap-2 text-xs">
              <button disabled={act.isPending || u?.account_status === "disabled"} onClick={() => run({ action: "block_user", userId: focus, reason, ...(minutes ? { minutes: Number(minutes) } : {}) }, "User blocked and signed out")} className="flex items-center justify-center gap-1 rounded-md border border-destructive p-2"><Ban className="size-4" />Block</button>
              <button disabled={act.isPending || u?.account_status === "disabled"} onClick={() => run({ action: "unblock_user", userId: focus }, "User unblocked")} className="flex items-center justify-center gap-1 rounded-md border border-border p-2"><Check className="size-4" />Unblock</button>
              <button disabled={act.isPending || u?.account_status === "disabled"} onClick={() => { if (window.confirm("Permanently disable this account? This cannot be undone from Security.")) run({ action: "disable_user", userId: focus, reason, confirm: "DISABLE" }, "Account permanently disabled"); }} className="flex items-center justify-center gap-1 rounded-md bg-destructive p-2 text-destructive-foreground"><UserX className="size-4" />Disable</button>
            </div>
            <h3 className="flex items-center gap-1 pt-1 text-sm font-bold"><Activity className="size-4" />Activity history</h3>
            {history.isError ? <p className="text-xs text-destructive">{errText(history.error)}</p> : !history.data ? <p className="text-xs text-muted-foreground">Loading…</p> :
              <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">{[...history.data.security.map(x => ({ t: x.event.replace(/_/g, " "), at: x.at, warn: x.severity !== "info" })), ...history.data.activity.map(x => ({ t: x.action, at: x.at, warn: false }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40).map((x, i) => <li key={i} className={`border-b border-border py-1 ${x.warn ? "text-gold" : ""}`}>{x.t}<span className="block text-muted-foreground">{when(x.at)}</span></li>)}
                {!history.data.security.length && !history.data.activity.length && <li className="text-muted-foreground">No activity recorded.</li>}</ul>}
          </div>; })()}
        </Box>
        <Box title="Security Settings" icon={<Settings className="size-5" />}>
          {!draft ? <p className="text-sm text-muted-foreground">—</p> : <form onSubmit={e => { e.preventDefault(); run({ action: "save_settings", settings: draft }, "Security settings saved"); }} className="space-y-2">
            {(Object.keys(SECURITY_BOUNDS) as (keyof typeof SECURITY_BOUNDS)[]).map(k => <label key={k} className="block text-xs">{NUM_LABELS[k]} <span className="text-muted-foreground">({SECURITY_BOUNDS[k][0]}–{SECURITY_BOUNDS[k][1]})</span>
              <input type="number" min={SECURITY_BOUNDS[k][0]} max={SECURITY_BOUNDS[k][1]} value={draft[k]} onChange={e => setDraft({ ...draft, [k]: Number(e.target.value) })} className={field} /></label>)}
            <p className="pt-1 text-xs font-bold">Suspicious activity alerts</p>
            {ALERT_KEYS.map(k => <Toggle key={k} label={ALERT_LABELS[k]} value={draft.alerts[k]} onChange={v => setDraft({ ...draft, alerts: { ...draft.alerts, [k]: v } })} />)}
            <button disabled={act.isPending} className="btn-glow w-full rounded-md p-2 text-sm">Save Security Settings</button>
            <p className="text-xs text-muted-foreground">Signature checks, Owner-only access, session checks and rate limiting are always on and can only be tuned within these limits.</p>
          </form>}
        </Box>
        <Box title="API Security Status" icon={<Globe className="size-5" />}>
          <ul className="space-y-1 text-sm">{d?.apiChecks.map(c => <li key={c.key} className="flex items-start gap-2"><span className={c.ok ? "text-success" : "text-destructive"}>{c.ok ? "✓" : "✗"}</span><span className="min-w-0">{c.label}</span></li>)}</ul>
          <button disabled={!d || act.isPending} onClick={() => run({ action: "run_check" }, "Security check completed")} className="btn-glow mt-2 w-full rounded-md p-2 text-sm">Run Security Check</button>
          <p className="mt-2 text-xs text-muted-foreground">Secret values are never shown — only whether each one is set.</p>
        </Box>
        <Box title="Maintenance & Registration" icon={<Wrench className="size-5" />}>
          <MaintenanceToggles disabled={!d || act.isPending} onSet={(action, enabled) => run({ action, enabled }, action === "maintenance_mode" ? (enabled ? "Maintenance security mode on — Mini App closed, Owner still has access" : "Mini App is open again") : (enabled ? "New registrations opened" : "New registrations closed"))} />
        </Box>
        <Box title="Owner Account" icon={<Lock className="size-5" />}>
          <ul className="space-y-1 text-sm"><li>Role: Owner (full control, single account)</li><li>Sign-in: verified Telegram identity only</li><li className="flex items-center gap-1"><Bell className="size-4" />Alerts go to your Mini App notifications</li></ul>
        </Box>
      </div>
    </AdminShell>
  );
}

function MaintenanceToggles({ disabled, onSet }: { disabled: boolean; onSet: (a: "maintenance_mode" | "registration", v: boolean) => void }) {
  const cfg = useQuery({ queryKey: ["security", "app-settings"], queryFn: () => apiFetch<{ settings: { maintenance: boolean; registration: boolean } }>("/api/admin/app-settings"), retry: false });
  const s = cfg.data?.settings;
  return <>{!s ? <p className="text-sm text-muted-foreground">{cfg.isError ? errText(cfg.error) : "—"}</p> : <>
    <Toggle label="Maintenance security mode (Mini App closed, Owner open)" value={s.maintenance} disabled={disabled} onChange={v => onSet("maintenance_mode", v)} />
    <Toggle label="Allow new user registration" value={s.registration} disabled={disabled} onChange={v => onSet("registration", v)} /></>}</>;
}
