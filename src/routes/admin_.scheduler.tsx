import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CalendarPlus, Play, Pause, Square, Clock, Repeat, Bot, Send, Megaphone, FileText, Search, Pencil, Copy, Trash2, Plus, Settings, RotateCcw, AlertTriangle, CheckCircle2, Bell, Users, Layers } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { ACTION_LABEL, MODE_LABEL, STATUS_LABEL, TASK_ACTIONS, TASK_STATUSES, TRIGGER_LABEL, RULE_TRIGGERS, type RuleInput, type TaskInput } from "@/lib/backend/scheduler";
import { TIMEZONES, allLogsApi, controlTaskApi, createTaskApi, deleteRuleApi, deleteTaskApi, duplicateTaskApi, editTaskApi, fmtWhen, listTasksApi, newKey, rulesApi, saveRuleApi, sourcesApi, taskLogsApi, toggleRuleApi, type Task } from "@/lib/scheduler-api";

export const Route = createFileRoute("/admin_/scheduler")({ head: () => ({ meta: [
  { title: "Scheduler & Automation Manager — Yonic Forward Pro Admin" }, { name: "description", content: "Owner control of every scheduled task, automation rule, retry and execution log." },
  { property: "og:title", content: "Scheduler & Automation Manager — Yonic Forward Pro Admin" }, { property: "og:description", content: "Schedule forwarding, broadcasts, notifications and content delivery through the persistent worker." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
] }), component: SchedulerManager });

const tabs = [["Task Scheduler", CalendarClock], ["Recurring Tasks", Repeat], ["Forwarding", Send], ["Broadcasts", Megaphone], ["Notifications", Bell], ["Automation Rules", Bot], ["Task Logs", FileText]] as const;
type Tab = (typeof tabs)[number][0];
const tabAction: Partial<Record<Tab, string>> = { Forwarding: "forward", Broadcasts: "broadcast", Notifications: "notification" };
const field = "w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm outline-hidden focus:border-primary";
const stColor: Record<string, string> = { pending: "bg-primary/30", running: "bg-success/30 text-success", paused: "bg-gold/30 text-gold", completed: "bg-success/20", failed: "bg-destructive/50", cancelled: "bg-destructive/30 text-destructive" };
const pad = (n: number) => String(n).padStart(2, "0");
const soon = () => { const d = new Date(Date.now() + 15 * 60000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const blankTask = (): TaskInput => ({ name: "", action: "forward", sourceId: "", audience: "All Eligible Users", enabled: true, maxRetries: 3, retryDelaySec: 60, failureAction: "fail", schedule: { mode: "daily", startLocal: soon(), timezone: "Asia/Kolkata", expiresLocal: null } });
const blankRule = (): RuleInput => ({ name: "", trigger: "plan_expiring", days: 3, title: "", message: "", notificationType: "Subscription", repeatCondition: "once_per_user", enabled: true, maxRetries: 3, retryDelaySec: 60, failureAction: "fail", schedule: { mode: "daily", startLocal: soon(), timezone: "Asia/Kolkata", expiresLocal: null } });
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
function Box({ title, icon, extra, children }: { title: string; icon: ReactNode; extra?: ReactNode; children: ReactNode }) { return <section className="glass min-w-0 rounded-xl p-3"><header className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-bold">{icon}{title}</h2>{extra}</header>{children}</section>; }

function ScheduleFields({ value, onChange }: { value: TaskInput["schedule"]; onChange: (s: TaskInput["schedule"]) => void }) {
  return <>
    <div className="grid grid-cols-2 gap-2"><label>Repeat<select aria-label="Repeat" value={value.mode} onChange={e => onChange({ ...value, mode: e.target.value, ...(e.target.value === "interval" ? { intervalMinutes: value.intervalMinutes ?? 60 } : {}) })} className={field}>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>Timezone<select aria-label="Timezone" value={value.timezone} onChange={e => onChange({ ...value, timezone: e.target.value })} className={field}>{[...new Set([value.timezone, ...TIMEZONES])].map(z => <option key={z}>{z}</option>)}</select></label></div>
    {value.mode === "interval" && <label>Every (minutes)<input aria-label="Interval minutes" type="number" min={15} value={value.intervalMinutes ?? 60} onChange={e => onChange({ ...value, intervalMinutes: Number(e.target.value) })} className={field} /></label>}
    <div className="grid grid-cols-2 gap-2"><label>Start / Run at<input aria-label="Start date and time" type="datetime-local" value={value.startLocal} onChange={e => onChange({ ...value, startLocal: e.target.value })} className={field} /></label>
      <label>Expires (optional)<input aria-label="Expiry date and time" type="datetime-local" value={value.expiresLocal ?? ""} onChange={e => onChange({ ...value, expiresLocal: e.target.value || null })} className={field} /></label></div>
  </>;
}
function FailureFields<T extends { maxRetries: number; retryDelaySec: number; failureAction: "fail" | "pause" | "skip" }>({ value, onChange }: { value: T; onChange: (v: T) => void }) {
  return <div className="grid grid-cols-3 gap-2"><label>Retries<input aria-label="Max retries" type="number" min={0} max={5} value={value.maxRetries} onChange={e => onChange({ ...value, maxRetries: Number(e.target.value) })} className={field} /></label>
    <label>Retry delay (s)<input aria-label="Retry delay" type="number" min={30} max={3600} value={value.retryDelaySec} onChange={e => onChange({ ...value, retryDelaySec: Number(e.target.value) })} className={field} /></label>
    <label>On failure<select aria-label="Failure handling" value={value.failureAction} onChange={e => onChange({ ...value, failureAction: e.target.value as T["failureAction"] })} className={field}><option value="fail">Mark failed</option><option value="pause">Pause task</option><option value="skip">Skip to next run</option></select></label></div>;
}

function SchedulerManager() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("Task Scheduler");
  const [form, setForm] = useState<TaskInput>(blankTask);
  const [edit, setEdit] = useState<Task | null>(null);
  const [key, setKey] = useState(newKey);
  const [q, setQ] = useState(""); const [statusF, setStatusF] = useState("all");
  const [notice, setNotice] = useState("");
  const [logFor, setLogFor] = useState<string | null>(null);
  const [rule, setRule] = useState<RuleInput>(blankRule); const [ruleEdit, setRuleEdit] = useState<string | null>(null);
  const action = tabAction[tab] ?? "all";
  const listQ = useQuery({ queryKey: ["admin-sched", "tasks", q, statusF, action], queryFn: () => listTasksApi(true, { q, status: statusF, action }), refetchInterval: 10000, retry: false });
  const srcQ = useQuery({ queryKey: ["admin-sched", "sources"], queryFn: () => sourcesApi(true), retry: false });
  const rulesQ = useQuery({ queryKey: ["admin-sched", "rules"], queryFn: rulesApi, enabled: tab === "Automation Rules", retry: false });
  const logsQ = useQuery({ queryKey: ["admin-sched", "logs", logFor], queryFn: () => (logFor ? taskLogsApi(true, logFor) : allLogsApi()), enabled: tab === "Task Logs" || !!logFor, refetchInterval: 15000, retry: false });
  const st = listQ.data?.stats;
  const list = (listQ.data?.tasks ?? []).filter(t => tab !== "Recurring Tasks" || t.schedule.mode !== "once");
  const names = new Map((listQ.data?.tasks ?? []).map(t => [t.id, t.name]));
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-sched"] });
  const run = useMutation({ mutationFn: ({ fn }: { fn: () => Promise<unknown>; ok: string }) => fn(), onSuccess: (_d, v) => { setNotice(v.ok); refresh(); }, onError: e => setNotice(errText(e)) });
  const go = (fn: () => Promise<unknown>, ok: string) => run.mutate({ fn, ok });
  const stats = [["Total Tasks", st?.total, CalendarClock, "stat-blue"], ["Pending", st?.pending, Clock, "stat-purple"], ["Running", st?.running, Play, "stat-green"], ["Completed", st?.completed, CheckCircle2, "stat-green"], ["Failed", st?.failed, AlertTriangle, "stat-pink"], ["Paused", st?.paused, Pause, "stat-gold"]] as const;
  const sources = (srcQ.data ?? []).filter(s => s.action === form.action);
  const submit = () => { if (!form.sourceId) return setNotice("Choose what this task should send"); go(async () => { if (edit) await editTaskApi(true, edit.id, form, edit.revision); else await createTaskApi(true, form, key); setForm(blankTask()); setEdit(null); setKey(newKey()); }, edit ? "Task updated" : "Scheduled task created — the worker will run it at the next due time"); };
  const showTable = tab !== "Automation Rules" && tab !== "Task Logs";

  return (
    <AdminShell>
      <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4"><CalendarClock className="size-14 shrink-0 text-primary" /><div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold italic">Scheduler & Automation Manager</h1><p className="text-sm text-muted-foreground">Every run is handed to the existing forwarding, broadcast or notification engine on the Koyeb worker. Delivery is counted only from Telegram confirmations.</p></div></section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{stats.map(([l, v, I, k]) => <div key={l} className="glass flex items-center gap-3 rounded-xl p-3"><div className={`${k} grid size-11 shrink-0 place-items-center rounded-xl`}><I className="size-5" /></div><div className="min-w-0"><p className="truncate text-xs">{l}</p><p className="text-lg font-bold">{v ?? "—"}</p></div></div>)}</div>
      <p className="glass rounded-xl p-3 text-sm"><Clock className="mr-1 inline size-4" />Next scheduled execution: <b>{st?.nextRunAt ? `${fmtWhen(st.nextRunAt)} · ${st.nextTaskName}` : "—"}</b></p>
      <nav className="flex gap-2 overflow-x-auto">{tabs.map(([l, I]) => <button key={l} onClick={() => setTab(l)} className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm ${tab === l ? "btn-glow" : "glass"}`}><I className="size-4" />{l}</button>)}</nav>
      {listQ.isError && <p role="alert" className="rounded-lg border border-destructive p-2 text-sm">{errText(listQ.error)} — Owner sign-in through Telegram is required.</p>}
      {notice && <p role="status" className="rounded-lg border border-primary p-2 text-sm">{notice}</p>}

      {showTable && <div className="grid gap-3 xl:grid-cols-[1fr_2fr]">
        <Box title={edit ? `Edit: ${edit.name}` : "Create New Scheduled Task"} icon={<CalendarPlus className="size-5" />}>
          <div className="grid gap-2 text-sm">
            <label>Task Name<input aria-label="Task name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={field} /></label>
            <label>Action<select aria-label="Task action" value={form.action} onChange={e => setForm({ ...form, action: e.target.value, sourceId: "" })} className={field}>{TASK_ACTIONS.map(a => <option key={a} value={a}>{ACTION_LABEL[a]}</option>)}</select></label>
            <label>{form.action === "content" ? "Published content" : form.action === "broadcast" ? "Broadcast to repeat" : form.action === "notification" ? "Notification to repeat" : "Forwarding task to run"}<select aria-label="Task source" value={form.sourceId} onChange={e => setForm({ ...form, sourceId: e.target.value })} className={field}><option value="">Choose…</option>{sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            {!sources.length && srcQ.isSuccess && <p className="text-xs text-muted-foreground">Nothing to schedule yet — create it first in {form.action === "broadcast" ? <Link to="/admin/broadcasts" className="underline">Broadcasts</Link> : form.action === "notification" ? <Link to="/admin/notifications" className="underline">Notifications</Link> : form.action === "content" ? <Link to="/admin/content" className="underline">Content</Link> : <Link to="/admin/forwarding" className="underline">Forwarding Control</Link>}.</p>}
            {form.action === "content" && <label>Audience<select aria-label="Audience" value={form.audience ?? "All Eligible Users"} onChange={e => setForm({ ...form, audience: e.target.value })} className={field}>{["All Eligible Users", "Active Users", "Free Plan Users", "Pro Plan Users", "Premium Plan Users"].map(a => <option key={a}>{a}</option>)}</select></label>}
            <ScheduleFields value={form.schedule} onChange={schedule => setForm({ ...form, schedule })} />
            <FailureFields value={form} onChange={setForm} />
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />Enabled</label>
            <button onClick={submit} disabled={run.isPending} className="btn-glow rounded-lg py-2 font-semibold">{edit ? "Save Task" : "Add Scheduled Task"}</button>
            {edit && <button onClick={() => { setEdit(null); setForm(blankTask()); }} className="rounded-lg border border-border py-1.5">Cancel edit</button>}
          </div>
        </Box>
        <Box title={`Scheduled Tasks (${list.length})`} icon={<CalendarClock className="size-5" />}>
          <div className="mb-2 flex flex-wrap gap-2"><label className="flex min-w-48 flex-1 items-center gap-2 rounded-md border border-border px-2"><Search className="size-4" /><input aria-label="Search tasks" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, source or user ID…" className="w-full bg-transparent py-2 text-sm outline-hidden" /></label>
            <select aria-label="Filter status" value={statusF} onChange={e => setStatusF(e.target.value)} className={`${field} w-auto`}><option value="all">All statuses</option>{TASK_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-xs"><thead><tr className="border-b border-border text-left"><th className="py-1">Task</th><th>Action</th><th>User</th><th>Repeat</th><th>Next run</th><th>Runs</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{list.map(t => <tr key={t.id} className="border-b border-border/50 align-top"><td className="py-1.5"><button onClick={() => { setLogFor(t.id); setTab("Task Logs"); }} className="text-left font-semibold hover:underline">{t.name}</button><span className="block text-muted-foreground">{t.sourceName}</span>{t.lastError && <span className="block text-destructive">{t.lastError}</span>}</td><td>{ACTION_LABEL[t.action]}</td><td>{t.userId ?? "Owner"}</td><td>{MODE_LABEL[t.schedule.mode]}{t.schedule.mode === "interval" ? ` ${t.schedule.intervalMinutes}m` : ""}<span className="block text-muted-foreground">{t.schedule.timezone}</span></td><td className="whitespace-nowrap">{fmtWhen(t.nextRunAt)}</td><td>{t.runs}{t.failures ? ` / ${t.failures} failed` : ""}</td><td><span className={`whitespace-nowrap rounded-full px-2 ${stColor[t.status] ?? ""}`}>{STATUS_LABEL[t.status]}</span></td>
              <td className="py-1.5"><div className="flex gap-1.5">
                {t.status === "pending" ? <button aria-label={`Pause ${t.name}`} onClick={() => go(() => controlTaskApi(true, t.id, "pause"), "Task paused")}><Pause className="size-4 text-gold" /></button> : ["paused", "failed"].includes(t.status) ? <button aria-label={`Resume ${t.name}`} onClick={() => go(() => controlTaskApi(true, t.id, "resume"), "Task resumed")}><Play className="size-4 text-success" /></button> : null}
                {!["running", "cancelled"].includes(t.status) && <button aria-label={`Run now ${t.name}`} onClick={() => go(() => controlTaskApi(true, t.id, "run_now"), "Queued to run now")}><RotateCcw className="size-4" /></button>}
                {["pending", "paused", "failed"].includes(t.status) && <button aria-label={`Cancel ${t.name}`} onClick={() => go(() => controlTaskApi(true, t.id, "cancel"), "Task cancelled")}><Square className="size-4 text-destructive" /></button>}
                <button aria-label={`Edit ${t.name}`} onClick={() => { setEdit(t); setForm({ name: t.name, action: t.action, sourceId: t.sourceId, audience: t.audience ?? "All Eligible Users", enabled: t.enabled, maxRetries: t.maxRetries, retryDelaySec: t.retryDelaySec, failureAction: t.failureAction, schedule: t.schedule }); }}><Pencil className="size-4" /></button>
                <button aria-label={`Duplicate ${t.name}`} onClick={() => go(() => duplicateTaskApi(true, t.id), "Task duplicated (paused)")}><Copy className="size-4" /></button>
                <button aria-label={`Delete ${t.name}`} onClick={() => window.confirm(`Delete "${t.name}"?`) && go(() => deleteTaskApi(true, t.id), "Task deleted")}><Trash2 className="size-4 text-destructive" /></button>
              </div></td></tr>)}</tbody></table>{!list.length && <p className="p-3 text-center text-sm text-muted-foreground">{listQ.isLoading ? "Loading…" : "No tasks found"}</p>}</div>
        </Box>
      </div>}

      {tab === "Task Logs" && <Box title={logFor ? `History: ${names.get(logFor) ?? "task"}` : "Task History & Activity Logs"} icon={<FileText className="size-5" />} extra={logFor && <button onClick={() => setLogFor(null)} className="text-sm underline">Show all</button>}>
        <ul className="space-y-1.5 text-sm">{(logsQ.data?.logs ?? []).map((l, i) => <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-b border-border py-1"><span className="min-w-0"><b>{names.get(l.taskId) ?? (l.kind === "rule" ? "Automation rule" : l.taskId)}</b> · {l.outcome.replace(/_/g, " ")}{l.occurrence ? ` #${l.occurrence}` : ""}{l.targetType && ` → ${ACTION_LABEL[l.targetType] ?? l.targetType}`}<span className="block text-xs text-muted-foreground">{l.message}</span></span><span className="text-xs text-muted-foreground">{fmtWhen(l.createdAt)}</span></li>)}</ul>
        {logsQ.isSuccess && !logsQ.data.logs.length && <p className="p-3 text-center text-sm text-muted-foreground">No executions recorded yet</p>}
        {logsQ.isError && <p className="text-sm text-destructive">{errText(logsQ.error)}</p>}
      </Box>}

      {tab === "Automation Rules" && <div className="grid gap-3 lg:grid-cols-2">
        <Box title={ruleEdit ? "Edit Automation Rule" : "New Automation Rule"} icon={<Bot className="size-5" />}>
          <div className="grid gap-2 text-sm">
            <label>Rule name<input aria-label="Rule name" value={rule.name} onChange={e => setRule({ ...rule, name: e.target.value })} className={field} /></label>
            <div className="grid grid-cols-2 gap-2"><label>Trigger condition<select aria-label="Trigger" value={rule.trigger} onChange={e => setRule({ ...rule, trigger: e.target.value })} className={field}>{RULE_TRIGGERS.map(t => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}</select></label>
              <label>{rule.trigger === "plan_expiring" ? "Expires within (days)" : rule.trigger === "new_user" ? "Joined within (days)" : "Inactive for (days)"}<input aria-label="Trigger days" type="number" min={1} value={rule.days} onChange={e => setRule({ ...rule, days: Number(e.target.value) })} className={field} /></label></div>
            <label>Action: send notification — title<input aria-label="Notification title" value={rule.title} onChange={e => setRule({ ...rule, title: e.target.value })} className={field} /></label>
            <label>Message<textarea aria-label="Notification message" value={rule.message} onChange={e => setRule({ ...rule, message: e.target.value })} rows={3} className={field} /></label>
            <div className="grid grid-cols-2 gap-2"><label>Type<select aria-label="Notification type" value={rule.notificationType} onChange={e => setRule({ ...rule, notificationType: e.target.value as RuleInput["notificationType"] })} className={field}>{["General", "Subscription", "Account", "Important"].map(x => <option key={x}>{x}</option>)}</select></label>
              <label>Repeat condition<select aria-label="Repeat condition" value={rule.repeatCondition} onChange={e => setRule({ ...rule, repeatCondition: e.target.value as RuleInput["repeatCondition"] })} className={field}><option value="once_per_user">Once per user</option><option value="every_run">Every run</option></select></label></div>
            <p className="text-xs text-muted-foreground">Execution time — when the rule checks for matching users:</p>
            <ScheduleFields value={rule.schedule} onChange={schedule => setRule({ ...rule, schedule })} />
            <FailureFields value={rule} onChange={setRule} />
            <label className="flex items-center gap-2"><input type="checkbox" checked={rule.enabled} onChange={e => setRule({ ...rule, enabled: e.target.checked })} />Enabled</label>
            <button onClick={() => go(async () => { await saveRuleApi(rule, ruleEdit ?? undefined); setRule(blankRule()); setRuleEdit(null); }, "Automation rule saved")} className="btn-glow rounded-lg py-2 font-semibold"><Plus className="mr-1 inline size-4" />{ruleEdit ? "Save Rule" : "Add Rule"}</button>
            {ruleEdit && <button onClick={() => { setRuleEdit(null); setRule(blankRule()); }} className="rounded-lg border border-border py-1.5">Cancel edit</button>}
          </div>
        </Box>
        <Box title={`Automation Rules (${rulesQ.data?.length ?? 0})`} icon={<Layers className="size-5" />}>
          <ul className="space-y-1 text-sm">{(rulesQ.data ?? []).map(r => <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border py-1.5"><span className="min-w-0"><b>{r.name}</b><span className="block text-xs text-muted-foreground">{TRIGGER_LABEL[r.trigger]} ({r.days}d) · {MODE_LABEL[r.schedule.mode]} · next {fmtWhen(r.nextRunAt)} · {r.runs} runs{r.lastError ? ` · ${r.lastError}` : ""}</span></span>
            <span className="flex items-center gap-1.5"><button onClick={() => go(() => toggleRuleApi(r.id, !r.enabled), r.enabled ? "Rule disabled" : "Rule enabled")} className={`rounded-full px-2 text-xs ${r.enabled ? "bg-success/30 text-success" : "bg-muted"}`}>{r.enabled ? "On" : "Off"}</button>
              <button aria-label={`Edit rule ${r.name}`} onClick={() => { setRuleEdit(r.id); setRule({ name: r.name, trigger: r.trigger, days: r.days, title: r.title, message: r.message, notificationType: r.notificationType, repeatCondition: r.repeatCondition, enabled: r.enabled, maxRetries: r.maxRetries, retryDelaySec: r.retryDelaySec, failureAction: r.failureAction, schedule: r.schedule }); }}><Pencil className="size-4" /></button>
              <button aria-label={`Delete rule ${r.name}`} onClick={() => window.confirm("Delete this rule?") && go(() => deleteRuleApi(r.id), "Rule deleted")}><Trash2 className="size-4 text-destructive" /></button></span></li>)}</ul>
          {rulesQ.isSuccess && !rulesQ.data.length && <p className="p-3 text-center text-sm text-muted-foreground">No automation rules yet</p>}
          {rulesQ.isError && <p className="text-sm text-destructive">{errText(rulesQ.error)}</p>}
          <p className="mt-3 flex items-center gap-1 text-xs text-muted-foreground"><Settings className="size-3.5" />Turn the whole Scheduler on/off and set user limits in <Link to="/admin/app-settings" className="underline">App Settings</Link> (Feature Controls and Limits). <Users className="ml-1 size-3.5" />Plan scheduled-task limits are in Plans.</p>
        </Box>
      </div>}
    </AdminShell>
  );
}
