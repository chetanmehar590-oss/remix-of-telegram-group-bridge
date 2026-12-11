import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { telegramInitData } from "@/lib/api-client";
import { ACTION_LABEL, MODE_LABEL, STATUS_LABEL } from "@/lib/backend/scheduler";
import { TIMEZONES, controlTaskApi, createTaskApi, deleteTaskApi, duplicateTaskApi, editTaskApi, fmtWhen, listTasksApi, newKey, sourcesApi, taskLogsApi, type Task } from "@/lib/scheduler-api";
import { Crown, CalendarClock, Clock, Send, RefreshCw, CheckCircle2, CalendarDays, CalendarPlus, Repeat, Hourglass, Plus, Pencil, Pause, Play, Trash2, X, History, AlertTriangle, Copy, Square } from "lucide-react";

import { useAppSettings } from "@/lib/app-settings-store";
import { AppMenu } from "@/components/AppMenu";

export const Route = createFileRoute("/schedule")({
  head: () => ({
    meta: [
      { title: "Message Scheduler & Automation — Yonic Forward Pro" },
      { name: "description", content: "Schedule messages, auto forward, repeat and campaigns." },
      { property: "og:title", content: "Message Scheduler & Automation — Yonic Forward Pro" },
      { property: "og:description", content: "Schedule messages, auto forward, repeat and campaigns." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SchedulePage,
});

const TABS = [{ k: "Schedule", I: CalendarDays }, { k: "Running", I: RefreshCw }, { k: "Paused", I: Pause }, { k: "History", I: History }];
const TAB_STATUS: Record<string, string> = { Schedule: "all", Running: "pending", Paused: "paused", History: "completed" };
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const pad = (n: number) => String(n).padStart(2, "0");
const localNow = (mins = 10) => { const d = new Date(Date.now() + mins * 60000); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; };
const DURATIONS: Record<string, number | null> = { "No Limit": null, "1 Day": 1, "7 Days": 7, "30 Days": 30 };
const REPEAT_MODES: Record<string, string> = { Once: "once", Daily: "daily", Weekly: "weekly", Monthly: "monthly", "Every Hour": "interval" };
const plus = (date: string, time: string, days: number) => { const d = new Date(`${date}T${time}:00`); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function SchedulePage() {
  const settings = useAppSettings();
  const qc = useQueryClient();
  const [inTg, setInTg] = useState(false);
  useEffect(() => { setInTg(!!telegramInitData()); }, []);
  const [tab, setTab] = useState("Schedule");
  const init = localNow();
  const [name, setName] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [date, setDate] = useState(init.date);
  const [time, setTime] = useState(init.time);
  const [repeat, setRepeat] = useState("Daily");
  const [duration, setDuration] = useState("No Limit");
  const [tz, setTz] = useState(settings.timezone || "Asia/Kolkata");
  const [editing, setEditing] = useState<Task | null>(null);
  const [key, setKey] = useState(newKey);
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const listQ = useQuery({ queryKey: ["my-schedule", tab], queryFn: () => listTasksApi(false, { status: TAB_STATUS[tab] ?? "all" }), enabled: inTg, refetchInterval: 1000, retry: false });
  const srcQ = useQuery({ queryKey: ["my-schedule-sources"], queryFn: () => sourcesApi(false), enabled: inTg, retry: false });
  const logsQ = useQuery({ queryKey: ["my-schedule-logs", open], queryFn: () => taskLogsApi(false, open!), enabled: inTg && !!open, retry: false });
  const tasks = listQ.data?.tasks ?? [], st = listQ.data?.stats;
  const sources = (srcQ.data ?? []).filter(s => s.action === "forward");
  const refresh = () => qc.invalidateQueries({ queryKey: ["my-schedule"] });
  const reset = () => { setEditing(null); setName(""); setSourceId(""); setKey(newKey()); };
  const draft = () => {
    const mode = REPEAT_MODES[repeat] ?? "once", days = DURATIONS[duration];
    return { name: name.trim() || (sources.find(s => s.id === sourceId)?.name ?? "").slice(0, 60), action: "forward", sourceId, enabled: true, maxRetries: 3, retryDelaySec: 60, failureAction: "fail" as const,
      schedule: { mode, startLocal: `${date}T${time}`, timezone: tz, ...(mode === "interval" ? { intervalMinutes: 60 } : {}), expiresLocal: days ? plus(date, time, days) : null } };
  };
  const save = useMutation({ mutationFn: () => (editing ? editTaskApi(false, editing.id, draft(), editing.revision) : createTaskApi(false, draft(), key)), onSuccess: (t) => { setNote(`${editing ? "Updated" : "Scheduled"} "${t.name}" · next run ${fmtWhen(t.nextRunAt)}`); reset(); refresh(); }, onError: e => setNote(errText(e)) });
  const act = useMutation({ mutationFn: ({ id, a }: { id: string; a: "pause" | "resume" | "run_now" | "cancel" | "delete" | "duplicate" }) => (a === "delete" ? deleteTaskApi(false, id) : a === "duplicate" ? duplicateTaskApi(false, id) : controlTaskApi(false, id, a)), onSuccess: (_d, v) => { setNote(`Done: ${v.a.replace("_", " ")}`); refresh(); }, onError: e => setNote(errText(e)) });
  const startEdit = (t: Task) => { setEditing(t); setName(t.name); setSourceId(t.sourceId); const [d = "", tm = ""] = t.schedule.startLocal.split("T"); setDate(d); setTime(tm); setTz(t.schedule.timezone); setRepeat(Object.entries(REPEAT_MODES).find(([, v]) => v === t.schedule.mode)?.[0] ?? "Once"); setDuration("No Limit"); };
  const STATS = [
    { v: String(st?.pending ?? 0), l: "Scheduled", I: Clock, t: "stat-purple" }, { v: String(st?.paused ?? 0), l: "Paused", I: Pause, t: "stat-blue" },
    { v: String(st?.running ?? 0), l: "Running", I: RefreshCw, t: "stat-green" }, { v: String(st?.completed ?? 0), l: "Completed", I: CheckCircle2, t: "stat-blue" },
  ];
  const sel2 = "w-full rounded-full border border-border bg-input px-3 py-1.5 text-xs";
  const disabled = !settings.features.scheduler || !settings.features.forwarding;

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">{settings.name}</p><p className="text-xs text-muted-foreground">Mini App</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-3 py-1 text-sm font-bold"><Crown className="size-4 text-gold" /> PRO</span>
        </header>

        <div className="flex items-center justify-center gap-3">
          <CalendarClock className="size-12 shrink-0 text-primary" />
          <div><h1 className="text-lg font-bold">Message Scheduler & Automation</h1><p className="text-xs text-muted-foreground">Schedule, Auto Forward, Repeat & Smart Campaigns</p></div>
        </div>

        <p className="text-xs text-muted-foreground">Next run: {st?.nextRunAt ? `${fmtWhen(st.nextRunAt)} · ${st.nextTaskName}` : "—"} · plan limits apply · sending speed follows Telegram limits</p>
        <section className="grid grid-cols-4 gap-2">
          {STATS.map(({ v, l, I, t }) => (
            <div key={l} className={`${t} flex items-center gap-1.5 rounded-xl border p-2`}>
              <I className="size-5 shrink-0" /><div className="min-w-0"><p className="truncate text-sm font-bold leading-none">{v}</p><p className="truncate text-[9px] text-muted-foreground">{l}</p></div>
            </div>
          ))}
        </section>

        <nav className="grid grid-cols-4 gap-1.5">
          {TABS.map(({ k, I }) => <button key={k} onClick={() => setTab(k)} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[11px] ${tab === k ? "btn-glow" : "glass"}`}><I className="size-4" />{k}</button>)}
        </nav>

        {!inTg && <p className="glass rounded-2xl p-3 text-center text-xs">Open this Mini App inside Telegram to create and manage your schedules.</p>}
        {inTg && listQ.isError && <p className="glass rounded-2xl p-3 text-center text-xs text-destructive">{errText(listQ.error)}</p>}

        <section className="glass space-y-3 rounded-2xl p-3">
          <p className="flex items-center gap-2 font-semibold"><CalendarPlus className="size-5" /> {editing ? "Edit Schedule" : "Create Schedule"}</p>
          <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
            <div className="space-y-2">
              <p className="text-xs font-medium">Forwarding Task</p>
              <select aria-label="Forwarding task" value={sourceId} onChange={(e) => setSourceId(e.target.value)} className={sel2}>
                <option value="">Select a forwarding task…</option>
                {sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {inTg && srcQ.isSuccess && !sources.length && <p className="text-[10px] text-muted-foreground">Create a forwarding task first (<Link to="/settings" className="underline">Forward Settings</Link>); its accounts, groups and message are reused on every run.</p>}
              <input aria-label="Schedule name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Schedule name (optional)" className={sel2} />
              <label className="flex items-center gap-1 text-xs">Timezone<select aria-label="Timezone" value={tz} onChange={(e) => setTz(e.target.value)} className={sel2}>{[...new Set([tz, ...TIMEZONES])].map(z => <option key={z}>{z}</option>)}</select></label>
            </div>
            <div className="space-y-2">
              <p className="flex items-center gap-1 text-xs font-medium"><CalendarDays className="size-4" /> Schedule Time</p>
              <input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} className={sel2} />
              <input type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} className={sel2} />
              <label className="flex items-center gap-1 text-xs"><Repeat className="size-4 shrink-0" />
                <select aria-label="Repeat" value={repeat} onChange={(e) => setRepeat(e.target.value)} className={sel2}>{Object.keys(REPEAT_MODES).map((o) => <option key={o}>{o}</option>)}</select></label>
              <label className="flex items-center gap-1 text-xs"><Hourglass className="size-4 shrink-0" />
                <select aria-label="Duration" value={duration} onChange={(e) => setDuration(e.target.value)} className={sel2}>{Object.keys(DURATIONS).map((o) => <option key={o}>{o}</option>)}</select></label>
            </div>
          </div>
          <button onClick={() => (sourceId ? save.mutate() : setNote("Select a forwarding task"))} disabled={!inTg || disabled || save.isPending} className="btn-glow flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"><Plus className="size-4" />{editing ? "Save Changes" : "Add to Schedule"}</button>
          {editing && <button onClick={reset} className="w-full rounded-xl border border-border py-1.5 text-xs">Cancel edit</button>}
          {disabled && <p className="text-center text-xs text-destructive">Scheduler is turned off by the Owner.</p>}
          {note && <p role="status" className="text-center text-xs text-gold">{note}</p>}
        </section>

        <section className="glass overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between p-3"><p className="flex items-center gap-2 font-semibold"><CalendarDays className="size-5" /> Scheduled Messages ({tasks.length})</p></div>
          <table className="w-full text-[11px]">
            <thead className="text-muted-foreground"><tr className="border-y border-border"><th className="p-1.5">#</th><th className="text-left">Task</th><th>Next Run</th><th>Repeat</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {tasks.map((t, i) => (
                <tr key={t.id} className="border-b border-border last:border-0 align-top">
                  <td className="p-1.5 text-center">{i + 1}</td>
                  <td className="max-w-28"><button onClick={() => setOpen(open === t.id ? null : t.id)} className="block w-full truncate text-left underline-offset-2 hover:underline">{t.name}</button>{t.lastError && <span className="flex items-center gap-0.5 text-[9px] text-destructive"><AlertTriangle className="size-3" />{t.lastError.slice(0, 40)}</span>}</td>
                  <td className="text-center">{fmtWhen(t.nextRunAt)}</td>
                  <td className="text-center">{MODE_LABEL[t.schedule.mode]}</td>
                  <td className={`text-center ${t.status === "pending" ? "text-success" : t.status === "failed" ? "text-destructive" : "text-accent-foreground"}`}>● {STATUS_LABEL[t.status]}</td>
                  <td><div className="flex flex-wrap justify-center gap-1">
                    <button aria-label={`Edit ${t.name}`} onClick={() => startEdit(t)}><Pencil className="size-3.5" /></button>
                    {t.status === "pending" ? <button aria-label={`Pause ${t.name}`} onClick={() => act.mutate({ id: t.id, a: "pause" })}><Pause className="size-3.5" /></button> : ["paused", "failed"].includes(t.status) ? <button aria-label={`Resume ${t.name}`} onClick={() => act.mutate({ id: t.id, a: "resume" })}><Play className="size-3.5" /></button> : null}
                    {t.status !== "cancelled" && t.status !== "running" && <button aria-label={`Run now ${t.name}`} onClick={() => act.mutate({ id: t.id, a: "run_now" })}><Send className="size-3.5" /></button>}
                    {["pending", "paused", "failed"].includes(t.status) && <button aria-label={`Cancel ${t.name}`} onClick={() => act.mutate({ id: t.id, a: "cancel" })}><Square className="size-3.5" /></button>}
                    <button aria-label={`Duplicate ${t.name}`} onClick={() => act.mutate({ id: t.id, a: "duplicate" })}><Copy className="size-3.5" /></button>
                    <button aria-label={`Delete ${t.name}`} onClick={() => window.confirm("Delete this schedule?") && act.mutate({ id: t.id, a: "delete" })}><Trash2 className="size-3.5 text-destructive" /></button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!tasks.length && <p className="p-3 text-center text-xs text-muted-foreground">{listQ.isLoading ? "Loading…" : "No schedules yet"}</p>}
        </section>

        {open && <section className="glass space-y-1 rounded-2xl p-3" aria-label="Task history">
          <div className="flex items-center justify-between"><p className="flex items-center gap-1 text-sm font-semibold"><History className="size-4" /> Task History</p><button aria-label="Close history" onClick={() => setOpen(null)}><X className="size-4" /></button></div>
          {(logsQ.data?.logs ?? []).map((l, i) => <p key={i} className="border-b border-border/50 py-1 text-[10px]"><span className="text-muted-foreground">{fmtWhen(l.createdAt)}</span> · {l.outcome.replace(/_/g, " ")} {l.occurrence ? `#${l.occurrence}` : ""} {l.message && `— ${l.message}`}</p>)}
          {logsQ.isSuccess && !logsQ.data.logs.length && <p className="text-[10px] text-muted-foreground">No runs yet</p>}
          <p className="pt-1 text-[9px] text-muted-foreground">{ACTION_LABEL["forward"]}: each run creates a forwarding job; delivery counts come from Telegram confirmations.</p>
        </section>}

      </div>
    </main>
  );
}
