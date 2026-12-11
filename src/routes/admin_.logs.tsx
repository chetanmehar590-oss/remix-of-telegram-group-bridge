import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, FileDown, RotateCcw, Search, Users, Send, Terminal, ShieldCheck, CalendarClock, Megaphone, Archive } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { apiFetch, ApiError } from "@/lib/api-client";
import { downloadFile } from "@/lib/admin-demo";
import { LOG_KINDS, LOG_KIND_LABELS, type LogKind } from "@/lib/backend/logs";

export const Route = createFileRoute("/admin_/logs")({ head: () => ({ meta: [
  { title: "Logs & Reports Manager — Yonic Forward Pro Admin" }, { name: "description", content: "Owner view of activity, forwarding, broadcast, scheduler, security, error and transaction logs with CSV reports." },
  { property: "og:title", content: "Logs & Reports Manager — Yonic Forward Pro Admin" }, { property: "og:description", content: "Owner-only logs and reports from the live database." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
] }), component: LogsPage });

type Filter = { q: string; type: string; status: string; outcome: "" | "success" | "failure"; from: string; to: string; dir: "desc" | "asc" };
type ListRes = { kind: LogKind; columns: string[]; rows: Record<string, unknown>[]; total: number; page: number; size: number; pages: number };
type Summary = { activities: number; userActions: number; forwardingLogs: number; successfulMessages: number; failedMessages: number; broadcasts: number; scheduledTasks: number; schedulerRuns: number; logins: number; securityEvents: number; apiErrors: number; workerErrors: number;
  scheduler: Record<string, number>; broadcastTotals: { recipients: number; delivered: number; failed: number; pending: number; cancelled: number; deliveryPercent: number }; retention: Record<string, number> };
const blank: Filter = { q: "", type: "", status: "", outcome: "", from: "", to: "", dir: "desc" };
const field = "w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm outline-hidden focus:border-primary";
const errText = (e: unknown) => e instanceof ApiError && e.status === 401 ? "Sign in as the Owner inside Telegram to view logs." : e instanceof ApiError && e.status === 403 ? "Only the Owner can view Logs & Reports." : e instanceof Error ? e.message : "Something went wrong";
const fmt = (v: unknown) => v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? (v ? "yes" : "no") : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? new Date(String(v)).toLocaleString() : String(v);
const qs = (kind: LogKind, f: Filter, page: number) => new URLSearchParams({ kind, page: String(page), size: "25", ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }).toString();
const Box = ({ title, icon, children, right }: { title: string; icon: ReactNode; children: ReactNode; right?: ReactNode }) => <section className="glass min-w-0 rounded-xl p-3"><div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><h2 className="flex min-w-0 items-center gap-2 font-bold">{icon}<span className="truncate">{title}</span></h2>{right}</div>{children}</section>;
const STATUS_HINT: Partial<Record<LogKind, string[]>> = { forwarding: ["sent", "failed", "retry", "unknown"], broadcasts: ["Draft", "Queued", "Scheduled", "Running", "Paused", "Completed", "Cancelled"], scheduler: ["success", "failed", "retry_scheduled", "recovered"], security: ["info", "warning", "critical"], transactions: ["success", "failed", "pending"], worker_errors: ["error"] };

function LogsPage() {
  const qc = useQueryClient();
  const [kind, setKind] = useState<LogKind>("activity");
  const [draft, setDraft] = useState(blank); const [filter, setFilter] = useState(blank); const [page, setPage] = useState(1);
  const [auto, setAuto] = useState(true); const [notice, setNotice] = useState(""); const [userView, setUserView] = useState<number | null>(null);
  const summary = useQuery({ queryKey: ["logs", "summary"], queryFn: () => apiFetch<Summary>("/api/admin/logs/summary"), refetchInterval: auto ? 20000 : false, retry: false });
  const list = useQuery({ queryKey: ["logs", "list", kind, filter, page], queryFn: () => apiFetch<ListRes>(`/api/admin/logs?${qs(kind, filter, page)}`), refetchInterval: auto ? 10000 : false, retry: false });
  const userLogs = useQuery({ queryKey: ["logs", "user", userView], queryFn: () => apiFetch<ListRes>(`/api/admin/logs?${qs("activity", { ...blank, q: String(userView) }, 1)}`), enabled: userView !== null, retry: false });
  const s = summary.data;
  const [ret, setRet] = useState<Record<string, number> | null>(null);
  useEffect(() => { if (s && !ret) setRet(s.retention); }, [s, ret]);
  const saveRet = useMutation({ mutationFn: (v: Record<string, number>) => apiFetch("/api/admin/logs/summary", { method: "PUT", body: JSON.stringify(v) }), onSuccess: () => { setNotice("Retention saved"); void qc.invalidateQueries({ queryKey: ["logs", "summary"] }); }, onError: e => setNotice(errText(e)) });
  const [exporting, setExporting] = useState<LogKind | null>(null);
  const exportCsv = async (k: LogKind) => { setExporting(k); try { const blob = await apiFetch<Blob>(`/api/admin/logs/export?${qs(k, k === kind ? filter : blank, 1)}`, { headers: { accept: "application/octet-stream" } }); downloadFile(blob, `yonic-${k}.csv`); setNotice(`${LOG_KIND_LABELS[k]} CSV downloaded`); } catch (e) { setNotice(errText(e)); } finally { setExporting(null); } };
  const pick = (k: LogKind) => { setKind(k); setPage(1); setDraft(blank); setFilter(blank); };
  const d = list.data;
  const tiles: [typeof Users, string, number | undefined][] = [[Terminal, "Total Activities", s?.activities], [Users, "Total User Actions", s?.userActions], [Send, "Forwarding Logs", s?.forwardingLogs], [Send, "Successful Messages", s?.successfulMessages], [Send, "Failed Messages", s?.failedMessages],
    [Megaphone, "Broadcast History", s?.broadcasts], [CalendarClock, "Scheduled Tasks", s?.scheduledTasks], [Users, "Login Activities", s?.logins], [ShieldCheck, "Security Events", s?.securityEvents], [Terminal, "API Errors", s?.apiErrors]];

  return (
    <AdminShell>
      <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4"><BarChart3 className="size-14 shrink-0 text-primary" /><div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold italic">Logs & Reports Manager</h1><p className="text-sm text-muted-foreground">View, track and analyze all activities, logs and performance reports of your Mini App.</p></div></section>
      {(summary.isError || list.isError) && <p role="alert" className="rounded-lg border border-destructive p-2 text-sm text-destructive">{errText(summary.error ?? list.error)}</p>}
      {notice && <p role="status" className="rounded-lg border border-primary p-2 text-sm">{notice}</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{tiles.map(([Icon, l, v]) => <div key={l} className="glass min-w-0 rounded-xl p-3"><Icon className="size-5 text-primary" /><p className="truncate text-xs text-muted-foreground">{l}</p><p className="text-lg font-extrabold">{v === undefined ? "—" : v.toLocaleString()}</p></div>)}</div>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Box title={`${LOG_KIND_LABELS[kind]} Logs`} icon={<Terminal className="size-5" />} right={<label className="flex items-center gap-2 text-xs">Auto Refresh<input type="checkbox" role="switch" aria-label="Auto Refresh" checked={auto} onChange={e => setAuto(e.target.checked)} className="size-4 accent-primary" /></label>}>
          <div className="mb-2 flex flex-wrap gap-1.5">{LOG_KINDS.map(k => <button key={k} onClick={() => pick(k)} className={`rounded-md px-2.5 py-1 text-xs ${kind === k ? "btn-glow" : "glass"}`}>{LOG_KIND_LABELS[k]}</button>)}</div>
          <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="text-muted-foreground"><tr>{(d?.columns ?? []).map(c => <th key={c} className="p-1.5 capitalize">{c.replace(/_/g, " ")}</th>)}</tr></thead>
            <tbody>{d?.rows.map((r, i) => <tr key={i} className="border-t border-border align-top">{d.columns.map(c => <td key={c} className="max-w-[260px] break-words p-1.5">{c === "telegram_id" && typeof r[c] === "number" ? <button className="text-primary underline" onClick={() => setUserView(r[c] as number)}>{String(r[c])}</button> : fmt(r[c])}</td>)}</tr>)}
              {d && !d.rows.length && <tr><td colSpan={d.columns.length} className="p-3 text-center text-muted-foreground">No logs match these filters</td></tr>}
              {!d && <tr><td className="p-3 text-center text-muted-foreground">{list.isLoading ? "Loading…" : "—"}</td></tr>}</tbody></table></div>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs text-muted-foreground"><span className="min-w-0">{d ? `${d.total.toLocaleString()} records · page ${d.page} of ${d.pages}` : ""}</span>
            <span className="flex gap-1"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="glass rounded-md px-2 py-1 disabled:opacity-40">Previous</button><button disabled={!d || page >= d.pages} onClick={() => setPage(page + 1)} className="glass rounded-md px-2 py-1 disabled:opacity-40">Next</button></span></div>
        </Box>
        <Box title="Filters & Search" icon={<Search className="size-5" />} right={<button onClick={() => { setDraft(blank); setFilter(blank); setPage(1); }} className="glass flex items-center gap-1 rounded-md px-2 py-1 text-xs"><RotateCcw className="size-3" />Reset</button>}>
          <form className="grid gap-2 text-sm" onSubmit={e => { e.preventDefault(); setFilter(draft); setPage(1); }}>
            <input aria-label="Search by Telegram ID or Username" placeholder="Telegram ID or @username" value={draft.q} onChange={e => setDraft({ ...draft, q: e.target.value })} className={field} />
            <input aria-label="Activity type" placeholder="Activity type (e.g. login, group_add)" value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value })} className={field} />
            <label>Status<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })} className={field}><option value="">All</option>{(STATUS_HINT[kind] ?? []).map(x => <option key={x}>{x}</option>)}</select></label>
            <label>Result<select value={draft.outcome} onChange={e => setDraft({ ...draft, outcome: e.target.value as Filter["outcome"] })} className={field}><option value="">All</option><option value="success">Success</option><option value="failure">Failure</option></select></label>
            <div className="grid grid-cols-2 gap-2"><label>From<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} className={field} /></label><label>To<input type="date" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} className={field} /></label></div>
            <label>Sort<select value={draft.dir} onChange={e => setDraft({ ...draft, dir: e.target.value as Filter["dir"] })} className={field}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></label>
            <button className="btn-glow rounded-md p-2 font-bold">Apply Filter</button>
          </form>
        </Box>
      </div>

      {userView !== null && <Box title={`Full history: user ${userView}`} icon={<Users className="size-5" />} right={<button onClick={() => setUserView(null)} className="glass rounded-md px-2 py-1 text-xs">Close</button>}>
        {userLogs.isError ? <p className="text-sm text-destructive">{errText(userLogs.error)}</p> : <ul className="space-y-1 text-sm">{userLogs.data?.rows.map((l, i) => <li key={i} className="border-b border-border py-1">{fmt(l["time"])} · {String(l["action"])}</li>)}{userLogs.data && !userLogs.data.rows.length && <li className="text-muted-foreground">No activity recorded.</li>}</ul>}
      </Box>}

      <div className="grid gap-3 lg:grid-cols-2">
        <Box title="Broadcast Report" icon={<Megaphone className="size-5" />}><ul className="space-y-1 text-sm">{s ? ([["Total recipients", s.broadcastTotals.recipients], ["Successfully delivered", s.broadcastTotals.delivered], ["Failed deliveries", s.broadcastTotals.failed], ["Pending deliveries", s.broadcastTotals.pending], ["Cancelled broadcasts", s.broadcastTotals.cancelled], ["Delivery percentage", `${s.broadcastTotals.deliveryPercent}%`]] as const).map(([n, v]) => <li key={n} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-b border-border py-1.5"><b className="min-w-0">{n}</b><span>{typeof v === "number" ? v.toLocaleString() : v}</span></li>) : <li className="text-muted-foreground">—</li>}</ul>
          <p className="mt-2 text-xs text-muted-foreground">Start and completion times per broadcast are in the Broadcasts logs tab.</p></Box>
        <Box title="Scheduler Report" icon={<CalendarClock className="size-5" />}><ul className="space-y-1 text-sm">{s ? (["pending", "running", "completed", "failed", "paused", "cancelled"] as const).map(k => <li key={k} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-b border-border py-1.5"><b className="min-w-0 capitalize">{k}</b><span>{(s.scheduler[k] ?? 0).toLocaleString()}</span></li>) : <li className="text-muted-foreground">—</li>}
          {s && <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-1.5"><b>Execution history entries</b><span>{s.schedulerRuns.toLocaleString()}</span></li>}</ul></Box>
        <Box title="Log Retention (days)" icon={<Archive className="size-5" />}>{!ret ? <p className="text-sm text-muted-foreground">—</p> : <form className="grid gap-2 text-sm" onSubmit={e => { e.preventDefault(); saveRet.mutate(ret); }}>
          {Object.entries(ret).map(([k, v]) => <label key={k} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-2"><span className="min-w-0 truncate">{k.replace(/_/g, " ")}</span><input type="number" min={7} max={730} value={v} onChange={e => setRet({ ...ret, [k]: Number(e.target.value) })} className={field} /></label>)}
          <button disabled={saveRet.isPending} className="btn-glow rounded-md p-2 font-bold">Save Retention</button><p className="text-xs text-muted-foreground">7–730 days. The background worker removes older entries hourly; money records are never deleted.</p></form>}</Box>
        <Box title="Export & Download Reports" icon={<FileDown className="size-5" />}><div className="grid grid-cols-2 gap-2 text-sm">
          {(["activity", "forwarding", "broadcasts", "scheduler", "security", "transactions"] as const).map(k => <button key={k} disabled={exporting !== null} onClick={() => void exportCsv(k)} className="btn-glow flex items-center justify-center gap-1 rounded-md p-2 text-xs font-bold"><FileDown className="size-4 shrink-0" />{exporting === k ? "Preparing…" : `${LOG_KIND_LABELS[k]} CSV`}</button>)}</div>
          <p className="mt-2 text-xs text-muted-foreground">Exports use your current filters for the open tab (up to 10,000 rows). Tokens, secrets, sessions and credentials are removed.</p></Box>
      </div>
    </AdminShell>
  );
}
