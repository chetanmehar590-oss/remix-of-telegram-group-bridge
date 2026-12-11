import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState, useEffect } from "react";
import { Activity, Send, Clock, FileText, CalendarClock, ShieldCheck, Play, Pause, Square, RotateCcw, Check, XCircle, Users, Settings, Save, BarChart3, Search, Download, Plus, ArrowRight, Gauge, Trash2 } from "lucide-react";
import Papa from "papaparse";
import { AdminShell } from "@/components/AdminShell";
import { Button } from "@/components/ui/button";
import { downloadFile } from "@/lib/admin-demo";
import { useManagedGroups, forwardingGroups, sourceGroups } from "@/lib/group-store";
import { useForwardingApi, blankForwardDraft, availableActions, type TaskDraft, type TaskActionLabel as TaskAction } from '@/lib/forwarding-client';
import { type ForwardingSettings } from '@/lib/backend/forwarding';
import { useAccountsApi } from '@/lib/accounts-client';

export const Route = createFileRoute("/admin_/forwarding")({
  head: () => ({ meta: [
    { title: "Forwarding Control Center — Yonic Forward Pro Admin" },
    { name: "description", content: "Owner forwarding control, authenticated tasks, queue history, limits and Telegram safety." },
    { property: "og:title", content: "Forwarding Control Center — Yonic Forward Pro Admin" },
    { property: "og:description", content: "Manage authorized forwarding tasks, media, safe delays, reports and FloodWait handling." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }), component: ForwardingCenter,
});

const views = ["Live Forwarding", "Create Forward Task", "Task History", "Forward Logs", "Auto Forward", "Rules & Limits"] as const;
const icons = [Activity, Send, Clock, FileText, CalendarClock, ShieldCheck];
const inputClass = "mt-1 w-full min-w-0 rounded-md border border-border bg-input px-2 py-2 text-sm";
const statusTone = { Draft: "text-muted-foreground", Scheduled: "text-accent-foreground", Cancelled: "text-muted-foreground", Running: "text-success", Completed: "text-success", Paused: "text-gold", Queued: "text-accent-foreground", Failed: "text-destructive", Stopped: "text-muted-foreground", FloodWait: "text-gold" };
const actionIcons = { Pause, Start: Play, Resume: Play, Stop: Square, Retry: RotateCcw, Cancel: XCircle, Delete: Trash2 };
const terminal = new Set(["Completed", "Stopped", "Cancelled", "Failed"]);
const blank = blankForwardDraft;

function ForwardingCenter() {
  const api = useForwardingApi(true); const { tasks, logs, settings } = api;
  const accountsApi = useAccountsApi(true);
  const initialized = useRef(false);
  useEffect(() => { if (api.query.data && !initialized.current) { setGlobal(api.query.data.settings); initialized.current = true; } }, [api.query.data]);
  const catalogue = useManagedGroups(true); const groups = forwardingGroups(catalogue);
  const [view, setView] = useState<typeof views[number]>("Live Forwarding");
  const [draft, setDraft] = useState<TaskDraft>(blank);
  const [global, setGlobal] = useState<ForwardingSettings>(settings);
  const [q, setQ] = useState(""); const [status, setStatus] = useState("All");
  const [selected, setSelected] = useState<string[]>([]); const [bulk, setBulk] = useState<TaskAction>("Pause");
  const [detail, setDetail] = useState<string>(); const [notice, setNotice] = useState(""); const [error, setError] = useState("");
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { if (notice || error) feedback.current?.scrollIntoView({ block: 'nearest' }); }, [notice, error]);
  const [period, setPeriod] = useState("Last 7 Days"); const formRef = useRef<HTMLFormElement>(null);
  const attempt = (fn: () => unknown | Promise<unknown>) => { setError(''); void Promise.resolve().then(fn).catch(e => setError(e instanceof Error ? e.message : 'Forwarding request failed')); };
  const nameOf = (id: string) => catalogue.find(g => g.id === id)?.name ?? "Unavailable group";
  const selectedOwner = Number(draft.userId); const accountChoices = accountsApi.accounts.filter(a => !selectedOwner || a.record.user_id === selectedOwner || a.record.assigned_user_id === selectedOwner);
  const sources = sourceGroups(catalogue).filter(g => !selectedOwner || g.userId === selectedOwner); const source = sources.find(g => g.id === draft.sourceId);
  const targets = groups.filter(g => g.id !== draft.sourceId && (!selectedOwner || g.userId === selectedOwner));
  const targetIds = draft.targetIds.filter(id => targets.some(g => g.id === id));
  const visible = tasks.filter(t => (view === "Task History" ? terminal.has(t.status) : view === "Auto Forward" ? t.automatic : !terminal.has(t.status)) && (status === "All" || t.status === status) && `${t.name} ${t.id} ${t.ownerTelegramId} ${nameOf(t.sourceId)}`.toLowerCase().includes(q.toLowerCase()));
  const stats = [
    { label: "Acknowledged Messages", value: api.query.data?.stats["sent"] ?? 0, Icon: Send, tone: "stat-blue" },
    { label: "Running Tasks", value: tasks.filter(t => t.status === "Running").length, Icon: Play, tone: "stat-green" },
    { label: "Queued Tasks", value: tasks.filter(t => t.status === "Queued").length, Icon: Clock, tone: "stat-purple" },
    { label: "Completed", value: tasks.filter(t => t.status === "Completed").length, Icon: Check, tone: "stat-gold" },
    { label: "Failed Messages", value: api.query.data?.stats["failed"] ?? 0, Icon: XCircle, tone: "stat-red" },
    { label: "Target Groups", value: new Set(tasks.flatMap(t => t.targetIds)).size, Icon: Users, tone: "stat-blue" },
  ];
  const pickView = (next: typeof views[number]) => { setView(next); setStatus("All"); setQ(""); setSelected([]); if (next === "Create Forward Task") setTimeout(() => formRef.current?.querySelector<HTMLInputElement>("input")?.focus(), 0); };
  const control = (id: string, action: TaskAction) => attempt(async () => { await api.control(id, action); setNotice(`${action} recorded`); });
  const exportRows = (rows: object[], filename: string) => downloadFile(new Blob([Papa.unparse(rows, { escapeFormulae: true })], { type: "text/csv;charset=utf-8" }), filename);
  const current = tasks.find(t => t.id === detail);
  const toggles = [["enabled", "Forwarding Enabled"], ["autoForward", "Auto Forward"], ["media", "Media Forwarding"], ["skipDuplicates", "Duplicate Message Protection"], ["autoRetry", "Auto Retry on Temporary Errors"], ["stopOnError", "Stop on Permanent Error"]] as const;
  const numeric = [["delay", "Forward Delay (seconds)", 1, 86400], ["maxDelay", "Maximum Delay (seconds)", 1, 86400], ["messageLimit", "Message Limit / Task", 1, 100], ["groupLimit", "Group Limit / Task", 1, 1000], ["accountLimit", "Account Limit / Task", 1, 1], ["maxRetries", "Maximum Retries", 0, 10]] as const;
  const allSelected = visible.length > 0 && visible.every(t => selected.includes(t.id));
  const report = api.query.data?.report; const today = new Date().toISOString().slice(0,10); const chartRows = (report?.daily ?? []).filter(d => period !== 'Today' || d.day === today); const chart = chartRows.map(d => d.sent); const chartMax = Math.max(1,...chart);

  return <AdminShell>
    <header className="flex items-center gap-3 border-y border-primary py-4">
      <Send className="size-12 shrink-0 text-accent-foreground" />
      <div className="min-w-0"><h1 className="text-2xl font-extrabold italic">Forwarding Control Center</h1><p className="mt-1 text-xs text-muted-foreground">Authorized tasks · persistent queue and Telegram acknowledgements</p></div>
      <ShieldCheck className="ml-auto hidden size-12 shrink-0 text-success sm:block" />
    </header>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">{stats.map(s => <div key={s.label} className={`${s.tone} flex min-w-0 items-center gap-2 rounded-lg border p-3`}><s.Icon className="size-7 shrink-0" /><div className="min-w-0"><p className="text-xs">{s.label}</p><p className="text-xl font-bold">{api.query.isSuccess ? s.value.toLocaleString("en-IN") : "—"}</p></div></div>)}</div>
    <nav className="flex flex-wrap gap-2" aria-label="Forwarding views">{views.map((v, i) => { const Icon = icons[i] ?? Activity; return <Button key={v} variant="outline" className={view === v ? "btn-glow" : "glass"} onClick={() => pickView(v)}><Icon />{v}</Button>; })}</nav>
    {api.query.error && <p role="alert" className="break-words border-l-2 border-destructive px-3 py-2 text-sm">{api.query.error.message}</p>}
    <div ref={feedback}>
      {notice && <p role="status" className="border-l-2 border-success px-3 py-2 text-sm">{notice}</p>}
      {error && <p role="alert" className="break-words border-l-2 border-destructive px-3 py-2 text-sm">{error}</p>}
    </div>
    <div className={`grid items-start gap-5 ${view === "Create Forward Task" ? "lg:grid-cols-[minmax(0,1fr)_minmax(300px,1fr)]" : "xl:grid-cols-[minmax(0,1fr)_320px]"}`}>
      <section className="min-w-0 space-y-3 border-t border-primary pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-bold"><Activity className="size-5" />{view === "Forward Logs" ? "Forward Logs" : view === "Task History" ? "Task History" : view === "Auto Forward" ? "Auto Forward Tasks" : "Live Forward Monitor"}</h2><span className="text-xs text-gold">{api.query.isSuccess ? "MongoDB records" : "Unavailable"}</span></div>
        {view === "Rules & Limits" ? <dl className="space-y-3 text-sm">
          <div className="flex justify-between gap-3"><dt>Requested Speed Ceiling</dt><dd>{settings.speed} msg/s</dd></div>
          <div className="flex justify-between gap-3"><dt>Minimum Task Delay</dt><dd>{settings.delay} seconds</dd></div>
          <div className="flex justify-between gap-3"><dt>Messages / Task</dt><dd>{settings.messageLimit}</dd></div>
          <div className="flex justify-between gap-3"><dt>Groups / Task</dt><dd>{settings.groupLimit}</dd></div>
          <div className="flex justify-between gap-3"><dt>Accounts / Task</dt><dd>{settings.accountLimit}</dd></div>
          <div className="flex justify-between gap-3"><dt>Maximum Error Retries</dt><dd>{settings.maxRetries}</dd></div>
          <div className="flex justify-between gap-3"><dt>API Limits & FloodWait</dt><dd className="text-success">Always required</dd></div>
        </dl> : view === "Forward Logs" ? <>
          <Button variant="outline" onClick={() => exportRows(logs, "forward-logs.csv")} disabled={!logs.length}><Download />Export Logs</Button>
          <div className="space-y-2">{[...logs].reverse().map(l => <article key={l.id} className="rounded-lg border border-border p-3 text-sm"><p className="flex flex-wrap justify-between gap-2"><b>{l.taskName} · {l.taskId}</b><span className={l.level === "Error" ? "text-destructive" : "text-accent-foreground"}>{l.level}</span></p><p className="mt-1 break-words">{l.event}</p><time className="text-xs text-muted-foreground">{l.time.replace("T", " ").slice(0, 19)} UTC</time></article>)}</div>
        </> : <>
          <div className="flex flex-wrap gap-2"><label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-border px-2"><Search className="size-4 shrink-0" /><input aria-label="Search forwarding tasks" value={q} onChange={e => setQ(e.target.value)} placeholder="Search task, ID, user ID or source…" className="w-full min-w-0 bg-transparent py-2 text-sm outline-hidden" /></label><select aria-label="Task status filter" value={status} onChange={e => setStatus(e.target.value)} className="rounded-md border border-border bg-input p-2 text-sm">{["All", "Draft", "Scheduled", "Running", "Paused", "Queued", "Completed", "Failed", "Stopped", "Cancelled", "FloodWait"].map(s => <option key={s}>{s}</option>)}</select></div>
          <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[740px] text-left text-xs"><thead className="bg-accent"><tr><th className="p-3"><input type="checkbox" aria-label="Select all visible tasks" checked={allSelected} onChange={() => setSelected(allSelected ? [] : visible.map(t => t.id))} /></th><th>Task Name</th><th>From (Source)</th><th>To (Target)</th><th>Progress</th><th>Status</th><th>Action</th></tr></thead><tbody>{visible.map(t => <tr key={t.id} className="border-t border-border"><td className="p-3"><input type="checkbox" aria-label={`Select ${t.name}`} checked={selected.includes(t.id)} onChange={() => setSelected(s => s.includes(t.id) ? s.filter(id => id !== t.id) : [...s, t.id])} /></td><td className="max-w-40 py-2"><Button variant="link" className="h-auto max-w-40 justify-start whitespace-normal p-0 text-left text-xs" onClick={() => setDetail(t.id)}>{t.name}</Button><p className="text-muted-foreground">{t.id} · User {t.ownerTelegramId}</p></td><td className="max-w-32 pr-2"><span className="line-clamp-2">{nameOf(t.sourceId)}</span></td><td>{t.targetIds.length} Groups</td><td className="pr-3"><progress className="h-2 w-20 accent-primary" value={t.progress} max={100} aria-label={`${t.name} progress`} /><p>{t.progress}%</p></td><td className={`font-semibold ${statusTone[t.status]}`}>{t.status}</td><td><div className="flex gap-1">{availableActions(t).map(a => { const Icon = actionIcons[a]; return <Button key={a} size="icon" variant="outline" title={a} aria-label={`${a} ${t.name}`} className={a === "Stop" ? "text-destructive" : "text-accent-foreground"} onClick={() => control(t.id, a)}><Icon /></Button>; })}<Button size="icon" variant="ghost" title="Cancel" aria-label={`Cancel ${t.name}`} disabled={terminal.has(t.status)} onClick={() => control(t.id,"Cancel")}><XCircle /></Button><Button size="icon" variant="ghost" title="Delete" aria-label={`Delete ${t.name}`} disabled={["Queued","Scheduled","Running"].includes(t.status)} onClick={() => control(t.id,"Delete")}><Trash2 /></Button></div></td></tr>)}</tbody></table>{!visible.length && <p className="p-6 text-center text-muted-foreground">No matching tasks</p>}</div>
          <div className="flex flex-wrap items-center gap-2"><select aria-label="Bulk task action" value={bulk} onChange={e => { const value = e.target.value; if (value === "Pause" || value === "Resume" || value === "Stop" || value === "Retry") setBulk(value); }} className="rounded-md border border-border bg-input p-2 text-sm">{["Pause", "Resume", "Stop", "Retry"].map(a => <option key={a}>{a}</option>)}</select><Button variant="outline" disabled={!selected.length} onClick={() => {
            attempt(async () => { let changed = 0; const failures: string[] = []; for (const task of tasks.filter(t => selected.includes(t.id))) { try { await api.control(task.id,bulk); changed++; } catch(e) { failures.push(`${task.name}: ${e instanceof Error ? e.message : 'Unavailable'}`); } } setNotice(`${changed} task(s) updated`); setError(failures.join(' · ')); setSelected([]); });
          }}>Apply ({selected.length})</Button><Button variant="outline" disabled={!visible.length} onClick={() => exportRows(visible.map(t => ({ id: t.id, name: t.name, source: nameOf(t.sourceId), targets: t.targetIds.map(nameOf).join("; "), status: t.status, progress: t.progress, messageLimit: t.messageLimit, createdAt: t.createdAt })), "forward-tasks.csv")}><Download />CSV</Button><Button variant="ghost" onClick={() => pickView("Task History")}>View History <ArrowRight /></Button></div>
          {current && <section className="space-y-2 border-y border-border py-3 text-sm"><header className="flex items-center justify-between"><h3 className="font-bold">{current.name} · {current.id}</h3><Button size="icon" title="Close task details" aria-label="Close task details" variant="ghost" onClick={() => setDetail(undefined)}><XCircle /></Button></header><p>Source: {nameOf(current.sourceId)}</p><p className="break-words">Targets: {current.targetIds.map(nameOf).join(", ")}</p><p>Owner: {current.ownerTelegramId} · Account: {current.accountId}</p><p>{current.sent} acknowledged · {current.failed} failed · {current.unknown} uncertain</p><p>Messages: {current.messageLimit} · Accounts: {current.accountLimit} · Delay: {current.delay}s</p><p>Type: {current.messageType} · Media: {current.media ? "ON" : "OFF"} · Auto: {current.automatic ? "ON" : "OFF"}</p>{current.message && <p className="break-words">{current.message}</p>}{current.error && <p className="text-destructive">{current.error}</p>}<p className="text-xs text-muted-foreground">{current.createdAt.replace("T", " ").slice(0, 19)} UTC · Retries: {current.retries}</p></section>}
        </>}
      </section>
      <form ref={formRef} className="min-w-0 space-y-3 border-t border-primary pt-3" onSubmit={e => { e.preventDefault(); attempt(async () => { const task = await api.create({ ...draft, sourceId: source?.id ?? "", targetIds }, false); setNotice(`${task.name} saved as a draft; use Start to queue it`); setDraft(blank()); pickView("Live Forwarding"); }); }}>
        <h2 className="flex items-center gap-2 text-lg font-bold"><Send className="size-5" />Create New Forward Task</h2>
        <label className="block text-xs">Task Owner Telegram ID *<input required type="number" min={1} aria-label="Task owner Telegram ID" className={inputClass} value={draft.userId} onChange={e => setDraft({ ...draft, userId: e.target.value, accountId: '', sourceId: '', targetIds: [] })} /></label>
        <label className="block text-xs">Authorized Account *<select required aria-label="Forwarding account" className={inputClass} value={draft.accountId} onChange={e => setDraft({ ...draft, accountId: e.target.value })}><option value="">Select account</option>{accountChoices.map(a => <option key={a.id} value={a.id} disabled={!a.verified || !a.enabled || !a.forwarding}>{a.name} · {a.record.telegram_user_id ?? 'Not authorized'} · {a.session}</option>)}</select></label>
        <label className="block text-xs">Task Name *<input required maxLength={80} aria-label="Task Name" className={inputClass} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="block text-xs">Source (From) *<select required aria-label="Forward source" className={inputClass} value={source?.id ?? ""} onChange={e => setDraft({ ...draft, sourceId: e.target.value, targetIds: draft.targetIds.filter(id => id !== e.target.value) })}><option value="">Select source</option>{sources.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <fieldset className="space-y-2"><legend className={`text-xs ${targetIds.length > Math.min(1000, api.settings.groupLimit) ? "text-destructive" : ""}`}>Target Groups * ({targetIds.length} · max {Math.min(1000, api.settings.groupLimit)} per task)</legend><div className="max-h-40 space-y-2 overflow-y-auto rounded-md border border-border p-2">{targets.map(g => <label key={g.id} className="flex items-center gap-2 text-xs"><input aria-label={`Target ${g.name}`} type="checkbox" checked={targetIds.includes(g.id)} onChange={e => setDraft({ ...draft, targetIds: e.target.checked ? [...targetIds, g.id] : targetIds.filter(id => id !== g.id) })} /><span className="min-w-0 break-words">{g.name}</span></label>)}{!targets.length && <p className="text-xs text-muted-foreground">No enabled target groups</p>}</div></fieldset>
        <fieldset className="space-y-2"><legend className="text-xs">Message Type</legend>{(["Recent messages", "Custom message"] as const).map(type => <label key={type} className="flex items-center gap-2 text-sm"><input type="radio" name="messageType" checked={draft.messageType === type} onChange={() => setDraft({ ...draft, messageType: type })} />{type}</label>)}</fieldset>
        {draft.messageType === "Custom message" && <label className="block text-xs">Message *<textarea required maxLength={4096} aria-label="Custom message text" className={inputClass} rows={3} value={draft.message} onChange={e => setDraft({ ...draft, message: e.target.value })} /></label>}
        {draft.messageType === 'Recent messages' && <label className="block text-xs">Source Message IDs (optional)<input aria-label="Source message IDs" value={draft.messageIds} onChange={e => setDraft({ ...draft, messageIds: e.target.value })} className={inputClass} placeholder="101, 102 — empty uses actual recent messages" /></label>}
        <label className="block text-xs">Schedule (optional)<input aria-label="Forwarding schedule" type="datetime-local" value={draft.runAt} onChange={e => setDraft({ ...draft, runAt: e.target.value })} className={inputClass} /></label>
        <div className="grid grid-cols-2 gap-3"><label className="text-xs">Message Limit<input required type="number" min={1} max={settings.messageLimit} className={inputClass} value={draft.messageLimit} onChange={e => setDraft({ ...draft, messageLimit: Number(e.target.value) })} /></label><label className="text-xs">Delay (Seconds)<input required type="number" min={settings.delay} max={86400} className={inputClass} value={draft.delay} onChange={e => setDraft({ ...draft, delay: Number(e.target.value) })} /></label></div>
        <label className="block text-xs">Account Limit<input required type="number" min={1} max={settings.accountLimit} className={inputClass} value={draft.accountLimit} readOnly onChange={e => setDraft({ ...draft, accountLimit: Number(e.target.value) })} /></label>
        <div className="flex flex-wrap gap-3 text-xs"><label className="flex items-center gap-2"><input type="checkbox" checked={draft.media} onChange={e => setDraft({ ...draft, media: e.target.checked })} />Include Media</label><label className="flex items-center gap-2"><input type="checkbox" checked={draft.automatic} onChange={e => setDraft({ ...draft, automatic: e.target.checked })} />Auto Forward Task</label></div>
        <Button type="submit" className="btn-glow w-full"><Plus />Create Task</Button>
      </form>
    </div>
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <form className="space-y-3 border-t border-primary pt-3" onSubmit={e => { e.preventDefault(); attempt(async () => { await api.saveGlobal(global); setNotice("Owner forwarding settings saved"); }); }}>
        <header className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-bold"><Settings className="size-5" />Forwarding Settings (Global)</h2><Button type="submit" className="btn-glow"><Save />Save Settings</Button></header>
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-3"><label className="block text-xs"><span className="flex justify-between gap-2"><span className="flex items-center gap-1"><Gauge className="size-4" />Requested Speed</span><b>{global.speed} msg/s</b></span><input aria-label="Requested forwarding speed" type="range" min={0.01} max={1} step={0.01} className="mt-2 w-full accent-primary" value={global.speed} onChange={e => setGlobal({ ...global, speed: Number(e.target.value) })} /></label>{numeric.map(([key, label, min, max]) => <label key={key} className="block text-xs">{label}<input type="number" required min={min} max={max} className={inputClass} value={global[key]} onChange={e => setGlobal({ ...global, [key]: Number(e.target.value) })} /></label>)}</div>
          <div className="space-y-3">{toggles.map(([key, label]) => <label key={key} className="flex items-center justify-between gap-2 border-b border-border py-2 text-sm"><span>{label}</span><input role="switch" aria-label={label} type="checkbox" className="size-5 shrink-0 accent-primary" disabled={key === "skipDuplicates"} checked={global[key]} onChange={e => setGlobal({ ...global, [key]: e.target.checked })} /></label>)}<p className="flex items-center gap-2 text-sm text-success"><ShieldCheck className="size-5 shrink-0" />API Limits & FloodWait: Required</p><p className="text-xs text-muted-foreground">Actual speed is capped by Telegram permissions, API limits, group delay and FloodWait. No bypass or account rotation.</p><p className="text-xs text-muted-foreground">Requested speed is a ceiling, not a delivery guarantee.</p></div></div>
      </form>
      <section className="min-w-0 space-y-3 border-t border-primary pt-3"><header className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-bold"><BarChart3 className="size-5" />Forwarding Analytics</h2><select aria-label="Analytics period" className="rounded-md border border-border bg-input p-2 text-xs" value={period} onChange={e => setPeriod(e.target.value)}><option>Last 7 Days</option><option>Today</option></select></header>
        <p className="text-xs text-muted-foreground">Telegram-acknowledged messages from the queue</p>
        <svg viewBox="0 0 500 220" className="w-full text-primary" role="img" aria-label="Forwarding acknowledgements chart">{[0,0.5,1].map(n => <g key={n}><line x1="35" x2="480" y1={185-n*150} y2={185-n*150} stroke="currentColor" opacity="0.15" /><text x="25" y={190-n*150} textAnchor="end" fontSize="11" className="fill-muted-foreground">{Math.round(chartMax*n)}</text></g>)}<polyline fill="none" stroke="currentColor" strokeWidth="3" points={chart.map((v,i) => `${40+i*(430/Math.max(1,chart.length-1))},${185-v/chartMax*150}`).join(' ')} />{chartRows.map((d,i) => <text key={d.day} x={40+i*(430/Math.max(1,chart.length-1))} y="210" textAnchor="middle" fontSize="10" className="fill-foreground">{d.day.slice(5)}</text>)}</svg>
        {!chart.length && <p className="text-xs text-muted-foreground">{api.query.isSuccess ? 'No acknowledged messages in this period' : 'Reports unavailable'}</p>}
        <p className="break-words text-xs">Account usage: {(report?.accounts ?? []).map(a => `${a.id}: ${a.sent}`).join(' · ') || 'No acknowledged activity'}</p><p className="break-words text-xs">Group usage: {(report?.groups ?? []).map(g => `${g.id}: ${g.sent}`).join(' · ') || 'No acknowledged activity'}</p>
        <Button variant="outline" disabled={!api.query.isSuccess} onClick={() => exportRows(report?.daily ?? [], 'forwarding-report.csv')}><Download />Export Report</Button>
        <div className="grid grid-cols-3 gap-2 border-y border-border py-3 text-center text-xs"><div><p className="font-bold text-success">{api.query.isSuccess ? tasks.filter(t => t.status === "Completed").length : "—"}</p>Completed</div><div><p className="font-bold text-destructive">{api.query.isSuccess ? tasks.filter(t => t.status === "Failed").length : "—"}</p>Failed</div><div><p className="font-bold text-gold">{api.query.isSuccess ? tasks.filter(t => t.status === "Paused").length : "—"}</p>Paused</div></div>
        <h3 className="flex items-center gap-2 font-bold"><ShieldCheck className="size-4" />Service Status</h3><dl className="space-y-2 text-sm"><div className="flex justify-between gap-2"><dt>Telegram API</dt><dd className="text-gold">{api.query.data?.health.some(h => h.telegramVerifiedAt) ? "Previously verified — see worker heartbeat" : "Not verified"}</dd></div><div className="flex justify-between gap-2"><dt>Forwarding Worker</dt><dd className="text-gold">{api.query.data?.health.some(h => h.alive) ? "Heartbeat active" : "Offline / not configured"}</dd></div><div className="flex justify-between gap-2"><dt>FloodWait Handling</dt><dd>Always enforced</dd></div></dl>
      </section>
    </div>
  </AdminShell>;
}