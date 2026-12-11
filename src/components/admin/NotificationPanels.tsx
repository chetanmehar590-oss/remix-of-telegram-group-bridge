// Owner Notifications tabs backed by MongoDB settings/templates and real delivery counts.
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, RotateCcw, Save, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { AUTO_EVENTS, AUTO_EVENT_KEYS, NOTIFICATION_TYPES, PRIORITIES, deliveryReportApi, resetTemplateApi, saveNotificationSettingsApi, saveTemplateApi, typeLabels, useNotificationSettings, useNotificationTemplates, type AutoTemplate, type DeliveryReport, type NotificationSettings, type NotificationType, type OwnerNotification } from "@/lib/notifications-client";

const field = "mt-1 w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm";
const errMsg = (e: unknown) => e instanceof ApiError && e.status === 401 ? "Owner sign-in required — open the Owner panel from Telegram." : e instanceof Error ? e.message : "Request failed";
function Status({ ok, err }: { ok: string; err: string }) { return <>{ok && <p role="status" className="border-l-2 border-success p-2 text-sm">{ok}</p>}{err && <p role="alert" className="break-words border-l-2 border-destructive p-2 text-sm">{err}</p>}</>; }
function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border py-2 text-sm"><span className="min-w-0"><span className="block">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span><input type="checkbox" role="switch" aria-label={label} className="size-5 shrink-0" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /></label>;
}

/** Shared editable copy of the saved settings; only "Save" writes to MongoDB. */
function useSettingsEditor() {
  const qc = useQueryClient(); const q = useNotificationSettings();
  const [s, setS] = useState<NotificationSettings | null>(null); const [ok, setOk] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data) setS(q.data); }, [q.data]);
  const save = async () => { if (!s) return; setBusy(true); try { const v = await saveNotificationSettingsApi(s); qc.setQueryData(["notifications", "settings"], v); setErr(""); setOk("Saved to the database."); } catch (e) { setOk(""); setErr(errMsg(e)); } finally { setBusy(false); } };
  return { q, s, setS, ok, err: err || (q.isError ? `${errMsg(q.error)} Settings cannot load until the Owner is signed in and the database is reachable.` : ""), busy, save };
}
function SaveBar({ busy, disabled, onSave }: { busy: boolean; disabled: boolean; onSave: () => void }) { return <Button className="btn-glow" disabled={busy || disabled} onClick={onSave}><Save />Save Settings</Button>; }

export function TemplatesPanel() {
  const qc = useQueryClient(); const q = useNotificationTemplates();
  const [edit, setEdit] = useState<Record<string, AutoTemplate>>({}); const [ok, setOk] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const rows = q.data ?? [];
  const run = async (fn: () => Promise<AutoTemplate[]>, msg: string) => { setBusy(true); try { const r = await fn(); qc.setQueryData(["notifications", "templates"], r); setEdit({}); setErr(""); setOk(msg); } catch (e) { setOk(""); setErr(errMsg(e)); } finally { setBusy(false); } };
  return <section className="space-y-3 border-t border-primary pt-3">
    <h2 className="flex items-center gap-2 font-bold"><FileText className="size-5" />Notification Templates</h2>
    <p className="text-xs text-muted-foreground">Text used by automatic notices. Variables like {"{{name}}"} or {"{{plan}}"} are filled with real values when the event happens; unknown values stay blank.</p>
    <Status ok={ok} err={err || (q.isError ? errMsg(q.error) : "")} />
    {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
    <div className="grid gap-3 lg:grid-cols-2">{rows.map(t => { const e = edit[t.event] ?? t; const dirty = !!edit[t.event]; const set = (p: Partial<AutoTemplate>) => setEdit(m => ({ ...m, [t.event]: { ...e, ...p } }));
      return <article key={t.event} className="glass min-w-0 space-y-2 rounded-lg border border-border p-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><h3 className="truncate text-sm font-bold">{t.label}</h3><span className="text-xs text-muted-foreground">{t.custom ? "Customized" : "Default"}</span></div>
        <label className="block text-xs">Title<input aria-label={`${t.label} title`} maxLength={120} className={field} value={e.title} onChange={x => set({ title: x.target.value })} /></label>
        <label className="block text-xs">Message<textarea aria-label={`${t.label} message`} rows={3} maxLength={4096} className={field} value={e.message} onChange={x => set({ message: x.target.value })} /></label>
        <Toggle label="Template active" checked={e.active} onChange={v => set({ active: v })} />
        <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || !dirty} onClick={() => void run(() => saveTemplateApi({ event: t.event, title: e.title, message: e.message, active: e.active }), `${t.label} template saved.`)}><Save />Save</Button><Button size="sm" variant="outline" disabled={busy || (!t.custom && !dirty)} onClick={() => dirty && !t.custom ? setEdit(m => { const n = { ...m }; delete n[t.event]; return n; }) : void run(() => resetTemplateApi(t.event), `${t.label} reset to default.`)}><RotateCcw />Reset</Button></div>
      </article>; })}</div>
  </section>;
}

const eventLabels = AUTO_EVENT_KEYS.map(e => ({ event: e, label: AUTO_EVENTS[e]?.label ?? e }));
export function AutoAlertsPanel() {
  const { s, setS, ok, err, busy, save } = useSettingsEditor();
  return <section className="space-y-3 border-t border-primary pt-3">
    <h2 className="font-bold">Auto Alerts</h2>
    <p className="text-xs text-muted-foreground">Automatic notices are created only after the real event happens, once per event. Turning one off stops new notices for that event.</p>
    <Status ok={ok} err={err} />
    {s && <><Toggle label="Automatic notifications" hint="Master switch for all automatic notices below" checked={s.automatic} onChange={v => setS({ ...s, automatic: v })} />
      <Toggle label="Also send automatic notices by Telegram" hint="Only to users who started the bot and did not opt out; only Telegram-confirmed copies count as sent" checked={s.telegramForAuto} onChange={v => setS({ ...s, telegramForAuto: v })} />
      <div className="grid gap-x-6 md:grid-cols-2">{eventLabels.map(l => <Toggle key={l.event} label={l.label} disabled={!s.automatic} checked={s.events[l.event] !== false} onChange={v => setS({ ...s, events: { ...s.events, [l.event]: v } })} />)}</div>
      <SaveBar busy={busy} disabled={false} onSave={() => void save()} /></>}
  </section>;
}

export function GeneralSettingsPanel() {
  const { s, setS, ok, err, busy, save } = useSettingsEditor();
  const num = (k: "expiryDays" | "expiringSoonDays" | "maxScheduled" | "maxRecurring", label: string, min: number, max: number) => s && <label className="block text-xs">{label}<input aria-label={label} type="number" min={min} max={max} className={field} value={s[k]} onChange={e => setS({ ...s, [k]: Math.max(min, Math.min(max, Math.trunc(Number(e.target.value) || 0))) })} /></label>;
  return <section className="space-y-3 border-t border-primary pt-3">
    <h2 className="font-bold">Settings</h2>
    <Status ok={ok} err={err} />
    {s && <><Toggle label="Allow creating notifications" hint="When off, the Owner cannot create or send new notifications" checked={s.enabled} onChange={v => setS({ ...s, enabled: v })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs">Default Priority<select aria-label="Default Priority" className={field} value={s.defaultPriority} onChange={e => setS({ ...s, defaultPriority: e.target.value })}>{PRIORITIES.map(p => <option key={p}>{p}</option>)}</select></label>
        {num("expiryDays", "Default expiry (days)", 1, 365)}{num("expiringSoonDays", "Subscription expiring-soon notice (days before)", 1, 30)}
        {num("maxScheduled", "Max scheduled notifications", 0, 1000)}{num("maxRecurring", "Max recurring notifications", 0, 100)}
      </div>
      <SaveBar busy={busy} disabled={false} onSave={() => void save()} /></>}
  </section>;
}

export function NotificationSettingsPanel() {
  const { s, setS, ok, err, busy, save } = useSettingsEditor();
  return <section className="space-y-3 border-t border-primary pt-3">
    <h2 className="font-bold">Notification Settings</h2>
    <Status ok={ok} err={err} />
    {s && <><Toggle label="Telegram copies for Owner announcements" hint="Allows 'In-App + Telegram' sends; only to eligible bot contacts" checked={s.announcementsTelegram} onChange={v => setS({ ...s, announcementsTelegram: v })} />
      <Toggle label="Let users choose their notification preferences" hint="Important and Maintenance notices always reach the in-app inbox" checked={s.allowUserPreferences} onChange={v => setS({ ...s, allowUserPreferences: v })} />
      <h3 className="pt-2 text-sm font-bold">Notification types</h3><p className="text-xs text-muted-foreground">A turned-off type cannot be created and its automatic notices stop.</p>
      <div className="grid gap-x-6 md:grid-cols-2">{NOTIFICATION_TYPES.map(t => <Toggle key={t} label={typeLabels[t as NotificationType]} checked={s.types[t] !== false} onChange={v => setS({ ...s, types: { ...s.types, [t]: v } })} />)}</div>
      <SaveBar busy={busy} disabled={false} onSave={() => void save()} /></>}
  </section>;
}

const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
export function ReportsPanel({ rows }: { rows: OwnerNotification[] }) {
  const [detail, setDetail] = useState<DeliveryReport | null>(null); const [err, setErr] = useState("");
  const exportCsv = () => { const head = ["Title", "Type", "Source", "Audience", "Status", "Recipients", "Read", "Unread", "Telegram sent", "Telegram failed", "Telegram pending", "Telegram uncertain", "Sent at"]; const body = rows.map(n => [n.title, n.type, n.source, n.audience, n.status, n.recipients, n.read, n.recipients - n.read, n.telegram.sent, n.telegram.failed, n.telegram.pending, n.telegram.unknown, n.sentAt ?? ""].map(csv).join(",")); const url = URL.createObjectURL(new Blob([[head.map(csv).join(","), ...body].join("\n")], { type: "text/csv" })); const a = document.createElement("a"); a.href = url; a.download = `notification-report-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url); };
  return <section className="space-y-3 border-t border-primary pt-3">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><h2 className="truncate font-bold">Delivered / Failed Reports</h2><Button variant="outline" size="sm" disabled={!rows.length} onClick={exportCsv}><Download />Export Reports</Button></div>
    <p className="text-xs text-muted-foreground">Counts come from the database. Recipients are in-app inbox rows; Telegram columns count only copies Telegram confirmed or rejected. Uncertain copies are never re-sent automatically.</p>
    {err && <p role="alert" className="text-sm">{err}</p>}
    <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs"><thead className="bg-accent"><tr><th className="p-2">Notification</th><th>Status</th><th>Recipients</th><th>Read</th><th>Telegram sent</th><th>Failed</th><th>Pending</th><th>Uncertain</th><th></th></tr></thead>
      <tbody>{rows.map(n => <tr key={n.id} className="border-b border-border"><td className="max-w-48 truncate p-2">{n.title}</td><td>{n.status}</td><td>{n.recipients}</td><td>{n.read}</td><td>{n.telegram.sent}</td><td>{n.telegram.failed}</td><td>{n.telegram.pending}</td><td>{n.telegram.unknown}</td><td><Button size="sm" variant="ghost" onClick={() => void deliveryReportApi(n.id).then(r => { setErr(""); setDetail(r); }, e => setErr(errMsg(e)))}>Details</Button></td></tr>)}</tbody></table>
      {!rows.length && <p className="py-6 text-center text-sm">No reports yet</p>}</div>
    {detail && <div className="glass space-y-2 rounded-lg border border-border p-3 text-xs"><div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><h3 className="truncate text-sm font-bold">{detail.notification.title}</h3><Button size="sm" variant="ghost" onClick={() => setDetail(null)}>Close</Button></div>
      <p className="font-bold">Failed / uncertain Telegram copies ({detail.failures.length})</p>{detail.failures.length ? <ul className="space-y-1">{detail.failures.map(f => <li key={f.userId} className="break-words">User {f.userId} · {f.status} · {f.attempts} attempts{f.error ? ` · ${f.error}` : ""}</li>)}</ul> : <p className="text-muted-foreground">None</p>}
      <p className="font-bold">Activity log</p>{detail.logs.length ? <ul className="space-y-1">{detail.logs.map((l, i) => <li key={i}>{l.at?.replace("T", " ").slice(0, 16)} · {l.event}{l.detail ? ` · ${l.detail}` : ""}</li>)}</ul> : <p className="text-muted-foreground">No entries</p>}</div>}
  </section>;
}
