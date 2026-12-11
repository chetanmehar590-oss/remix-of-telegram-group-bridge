import { PageContent } from "@/components/MiniAppContent";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useEffect, useRef } from "react";
import { Menu, Crown, Zap, Layers, Users, Send, Infinity as Inf, Settings, Rocket, ShieldCheck, SlidersHorizontal, Gauge, RefreshCw, Copy, Image, Tag, PenLine, Shuffle, Clock, AlertTriangle, CalendarDays, Timer, Briefcase, Globe, BarChart3, FileText, Download, ChevronLeft, ChevronRight } from "lucide-react";

import { AppMenu } from "@/components/AppMenu";
import { Button } from '@/components/ui/button';
import { useForwardingApi, blankForwardDraft } from '@/lib/forwarding-client';
import { useGroupState, forwardingGroups, sourceGroups } from '@/lib/group-store';
import { useAccountsApi, accountForwardReason, accountStatus } from '@/lib/accounts-client';
import { useMe } from '@/lib/api-client';
import { ForwardTaskControls } from '@/components/ForwardTaskControls';

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Advanced Forward Settings — Yonic Forward Pro" },
      { name: "description", content: "Sending mode, speed, threads, forward options and limits." },
      { property: "og:title", content: "Advanced Forward Settings — Yonic Forward Pro" },
      { property: "og:description", content: "Sending mode, speed, threads, forward options and limits." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

const MODES = [
  { k: "Minimum Allowed Delay", d: "Owner limits and provider waits" },
  { k: "Fast Mode", d: "Safe interval with provider waits" },
  { k: "Safe Mode", d: "Longer interval; Telegram rules apply" },
  { k: "Custom Mode", d: "Set your own speed and threads" },
];
const FWD = [
  { k: "Forward as Copy (Not as Forwarded)", I: Copy, on: true }, { k: "Preserve Media (Photo/Video/File)", I: Image, on: true },
  { k: "Remove Forward Tag", I: Tag, on: true }, { k: "Add Custom Caption", I: PenLine, on: true }, { k: "Random Caption (From List)", I: Shuffle, on: false },
];
const SAFE = [
  { k: "Auto Delay Between Messages", I: Clock, on: true }, { k: "Random Extra Delay (0–5 Seconds)", I: Shuffle, on: true },
  { k: "Handle FloodWait (Auto Retry)", I: RefreshCw, on: true }, { k: "Account Rotation (Smart)", I: Users, on: true }, { k: "Stop on Permanent Error", I: AlertTriangle, on: false },
];
const TABS = [{ k: "Forward Settings", I: Settings }, { k: "Speed Control", I: Rocket }, { k: "Safety & Limits", I: ShieldCheck }, { k: "Message Control", I: SlidersHorizontal }];

function SettingsPage() {
  const [tab, setTab] = useState("Forward Settings");
  const api = useForwardingApi(), accountApi = useAccountsApi(), groupState = useGroupState(), me = useMe();
  const accounts = accountApi.accounts.filter(a => a.enabled && a.verified);
  const sources = sourceGroups(groupState.groups), targets = forwardingGroups(groupState.groups);
  const [draft, setDraft] = useState(blankForwardDraft);
  const chosen = accountApi.accounts.find(a => a.id === draft.accountId); const accountWhy = chosen ? accountForwardReason(chosen) : '';
  const initialized = useRef(false);
  useEffect(() => { const data = api.query.data; if (data && !initialized.current) { setSpeed(data.preferences.delay); setT(prev => ({ ...prev, 'Forward as Copy (Not as Forwarded)': data.preferences.asCopy, 'Preserve Media (Photo/Video/File)': data.preferences.media, 'Stop on Permanent Error': data.preferences.stopOnError, 'Random Extra Delay (0–5 Seconds)': data.preferences.randomDelay })); initialized.current = true; } }, [api.query.data]);
  const [mode, setMode] = useState('Custom Mode');
  const [speed, setSpeed] = useState(5);
  const [threads, setThreads] = useState(1);
  const [t, setT] = useState<Record<string, boolean>>(Object.fromEntries([...FWD, ...SAFE, { k: "Ultra Parallel", on: false }, { k: "Smart Distribution", on: false }].map((x) => [x.k, ["Add Custom Caption", "Random Caption (From List)", "Account Rotation (Smart)"].includes(x.k) ? false : x.on])));
  const [limits, setLimits] = useState({ per: "10", daily: "Plan limit", delay: "5" });
  const [notice, setNotice] = useState("");
  const editable = new Set(['Forward as Copy (Not as Forwarded)', 'Remove Forward Tag', 'Preserve Media (Photo/Video/File)', 'Random Extra Delay (0–5 Seconds)']);
  const flip = (k: string) => { if (k === 'Remove Forward Tag') { setT(prev => ({ ...prev, [k]: !prev[k], 'Forward as Copy (Not as Forwarded)': !prev[k] })); return; } if (k === 'Forward as Copy (Not as Forwarded)') { setT(prev => ({ ...prev, [k]: !prev[k], 'Remove Forward Tag': !prev[k] })); return; } if (!editable.has(k)) { setNotice('Provider safety cannot be disabled; unsupported options remain unavailable'); return; } setT(prev => ({ ...prev, [k]: !prev[k] })); };
  const run = (fn: () => Promise<unknown>) => { setNotice(''); void fn().catch(e => setNotice(e instanceof Error ? e.message : 'Forwarding request failed')); };
  const save = (start: boolean, test = false) => run(async () => { const task = await api.create({ ...draft, targetIds: test ? draft.targetIds.slice(0,1) : draft.targetIds, delay: Math.max(speed,api.settings.delay), media: !!t['Preserve Media (Photo/Video/File)'], asCopy: !!t['Forward as Copy (Not as Forwarded)'], messageLimit: Number(limits.per), randomDelay: !!t['Random Extra Delay (0–5 Seconds)'] },start); setNotice(`${task.name} ${start ? 'queued or scheduled' : 'saved as a draft'}; messages count only after Telegram acknowledgement`); setDraft(blankForwardDraft()); });
  const sel = "rounded-full border border-primary bg-input px-2 py-1 text-[11px]";
  const box = "glass min-w-0 space-y-2 rounded-2xl p-2.5";
  const head = "flex items-center gap-1.5 text-sm font-semibold";

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <Crown className="size-6 text-gold" fill="currentColor" />
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">Yonic Forward Pro</p><p className="text-xs text-muted-foreground">Mini App</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-3 py-1 text-sm font-bold"><Crown className="size-4 text-gold" /> PRO</span>
        </header><PageContent slot="Forwarding Page" />

        <div className="text-center">
          <h1 className="text-2xl font-black italic">Advanced Forward Settings</h1>
          <p className="text-sm text-accent-foreground">Speed • Control • Safety • Power</p>
        </div>

        <section className="grid grid-cols-4 gap-2">
          {[{ v: api.query.isSuccess ? `${Math.max(speed,api.settings.delay)}s` : "—", l: "Min Delay", I: Zap, c: "stat-purple" }, { v: accountApi.query.isSuccess ? String(accounts.filter(a => a.forwarding).length) : "—", l: "Active Accounts", I: Layers, c: "stat-blue" }, { v: groupState.loading || groupState.error ? "—" : String(targets.length), l: "Target Groups", I: Users, c: "stat-green" }, { v: api.query.isSuccess ? String(api.query.data?.stats["sent"] ?? 0) : "—", l: "Acknowledged", I: Send, c: "stat-purple" }].map(({ v, l, I, c }) => (
            <div key={l} className={`${c} flex items-center gap-1.5 rounded-xl border p-2`}><I className="size-5 shrink-0" /><div className="min-w-0"><p className="truncate text-xs font-bold">{v}</p><p className="truncate text-[9px] text-muted-foreground">{l}</p></div></div>
          ))}
        </section>

        <nav className="grid grid-cols-4 gap-1.5">
          {TABS.map(({ k, I }) => <Button key={k} onClick={() => setTab(k)} variant="ghost" className={`flex h-auto min-h-10 min-w-0 flex-wrap items-center justify-center gap-1 whitespace-normal rounded-xl px-1 py-2 text-[10px] ${tab === k ? "btn-glow" : "glass"}`}><I className="size-4 shrink-0" />{k}</Button>)}
        </nav>

        <div className="grid grid-cols-2 gap-2">
          <section className={box}>
            <p className={head}><Rocket className="size-4" /> Sending Mode</p>
            {MODES.map((m) => (
              <Button key={m.k} onClick={() => { setMode(m.k); setSpeed(Math.max(api.settings.delay,m.k === "Safe Mode" ? 30 : m.k === "Fast Mode" ? 10 : 5)); }} variant="ghost" className={`flex h-auto min-h-12 w-full min-w-0 items-start gap-2 whitespace-normal rounded-lg border p-1.5 text-left ${mode === m.k ? "border-primary bg-primary/20" : "border-border"}`}>
                <span className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2 ${mode === m.k ? "border-primary" : "border-muted-foreground"}`}>{mode === m.k && <span className="size-2 rounded-full bg-primary" />}</span>
                <span className="min-w-0"><span className="block text-[11px] font-semibold">{m.k}</span><span className="block text-[9px] text-muted-foreground">{m.d}</span></span>
              </Button>
            ))}
          </section>
          <section className={box}>
            <p className={head}><Zap className="size-4" /> Speed & Threads</p>
            <label className="block text-[11px]"><span className="flex items-center justify-between"><span className="flex items-center gap-1"><Gauge className="size-4" />Minimum Delay (Seconds)</span><b>{speed}</b></span>
              <input type="range" min={api.settings.delay} max={Math.min(600,api.settings.maxDelay)} step={1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="w-full accent-primary" /></label>
            <label className="block text-[11px]"><span className="flex items-center justify-between"><span className="flex items-center gap-1"><Layers className="size-4" />Parallel Threads</span><b>{threads}</b></span>
              <input type="range" disabled min={1} max={1} value={threads} onChange={(e) => setThreads(Number(e.target.value))} className="w-full accent-primary" /></label>
            {[{ k: "Ultra Parallel", d: "One leased account per task", I: Zap }, { k: "Smart Distribution", d: "Explicit authorized selection", I: RefreshCw }].map(({ k, d, I }) => (
              <div key={k} className="flex items-center gap-1.5 rounded-lg border border-success p-1.5"><I className="size-4 shrink-0 text-success" /><div className="min-w-0 flex-1"><p className="text-[11px] font-semibold">{k}</p><p className="text-[9px] text-muted-foreground">{d}</p></div><Toggle on={!!t[k]} label={k} onClick={() => flip(k)} /></div>
            ))}
          </section>

          <section className={box}>
            <p className={head}><Send className="size-4" /> Forward Options</p>
            {FWD.map(({ k, I }) => <Row key={k} k={k} I={I} on={!!t[k]} onClick={() => flip(k)} />)}
          </section>
          <section className={box}>
            <p className={head}><ShieldCheck className="size-4" /> Anti-Flood & Safety</p>
            {SAFE.map(({ k, I }) => <Row key={k} k={k} I={I} on={k === 'Stop on Permanent Error' ? api.query.isSuccess && api.settings.stopOnError : !!t[k]} onClick={() => flip(k)} />)}
          </section>

          <section className={box}>
            <p className={head}><Layers className="size-4" /> Message Limits</p>
            <label className="flex items-center justify-between gap-1 text-[10px]"><span className="flex items-center gap-1"><Inf className="size-4" />Per Account</span><select aria-label="Messages per Account" className={sel} value={limits.per} onChange={(e) => setLimits({ ...limits, per: e.target.value })}>{["1", "10", "50", "100"].filter(o => Number(o) <= api.settings.messageLimit).map((o) => <option key={o}>{o}</option>)}</select></label>
            <label className="flex items-center justify-between gap-1 text-[10px]"><span className="flex items-center gap-1"><CalendarDays className="size-4" />Daily Limit</span><select disabled aria-label="Daily Limit" className={sel} value={limits.daily} onChange={(e) => setLimits({ ...limits, daily: e.target.value })}>{["Plan limit"].map((o) => <option key={o}>{o}</option>)}</select></label>
            <label className="flex items-center justify-between gap-1 text-[10px]"><span className="flex items-center gap-1"><Timer className="size-4" />Account Delay</span><select aria-label="Delay Between Accounts" className={sel} value={String(speed)} onChange={(e) => setSpeed(Math.max(api.settings.delay,Number(e.target.value)))}>{Array.from(new Set([String(speed), String(api.settings.delay), "5", "10", "30"])).filter(o => Number(o)>=api.settings.delay).map((o) => <option key={o}>{o}</option>)}</select></label>
          </section>
          <section className={box}>
            <p className={head}><Briefcase className="size-4" /> Additional Tools</p>
            <div className="grid grid-cols-2 gap-1.5">
              {[{ k: "Test Send", d: "Send to 1 group", I: Globe }, { k: "Speed Test", d: "Check real speed", I: BarChart3 }, { k: "Drafts", d: "Save messages", I: FileText }, { k: "Import List", d: "Bulk messages", I: Download }].map(({ k, d, I }) => (
                <Button key={k} onClick={() => k === "Test Send" ? save(true,true) : k === "Drafts" ? save(false) : setNotice(k === "Speed Test" ? "No speed is fabricated; actual acknowledgements appear in task history" : "Use explicit source message IDs below; private session imports are not allowed")} variant="ghost" className="flex h-auto min-h-12 w-full min-w-0 flex-wrap items-center gap-1 whitespace-normal rounded-lg border border-border p-1.5 text-left"><I className="size-4 shrink-0" /><span className="min-w-0"><span className="block text-[10px] font-semibold">{k}</span><span className="block text-[8px] text-muted-foreground">{d}</span></span></Button>
              ))}
            </div>
          </section>
        </div>

        {api.query.error && <p role="alert" className="break-words text-xs text-destructive">{api.query.error.message}</p>}
        <section className="space-y-3 border-t border-primary pt-3">
          <label className="block text-xs">Task Name<input aria-label="Forwarding task name" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} maxLength={80} /></label>
          <label className="block text-xs">Source Group<select aria-label="Source group" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.sourceId} onChange={e => setDraft({ ...draft, sourceId: e.target.value, targetIds: draft.targetIds.filter(id => id !== e.target.value) })}><option value="">Select source</option>{sources.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
          <label className="block text-xs">Authorized Account<select aria-label="Authorized forwarding account" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.accountId} onChange={e => setDraft({ ...draft, accountId: e.target.value })}><option value="">Select account</option>{accountApi.accounts.map(a => { const why = accountForwardReason(a); return <option key={a.id} value={a.id} disabled={Boolean(why) && why !== 'Forwarding is off for this Telegram account; turn it on'}>{a.name} · {a.record.phone_masked || a.identifier} · {accountStatus(a) === 'Unverified' ? 'Unauthorized' : accountStatus(a)} · Forwarding {a.forwarding ? 'On' : 'Off'}{why ? ' · not eligible' : ''}</option>; })}</select></label>
          {accountWhy && <p role="status" className="text-xs text-destructive">{accountWhy}{accountWhy === 'Forwarding is off for this Telegram account; turn it on' && chosen && <Button type="button" variant="outline" size="sm" className="ml-2" onClick={() => run(async () => { await accountApi.patch([chosen.id], { forwarding_enabled: true }); setNotice('Forwarding turned on for this account'); })}>Turn on</Button>}</p>}
          <fieldset className="space-y-2"><legend className={`text-xs ${draft.targetIds.length > Math.min(1000, api.settings.groupLimit) ? "text-destructive" : ""}`}>Target Groups ({draft.targetIds.length} · max {Math.min(1000, api.settings.groupLimit)} per task)</legend><div className="max-h-40 space-y-2 overflow-y-auto border-y border-border py-2">{targets.filter(g => g.id !== draft.sourceId).map(g => <label key={g.id} className="flex items-center gap-2 text-xs"><input aria-label={`Target ${g.name}`} type="checkbox" checked={draft.targetIds.includes(g.id)} onChange={e => setDraft({ ...draft, targetIds: e.target.checked ? [...draft.targetIds,g.id] : draft.targetIds.filter(id => id !== g.id) })} />{g.name}</label>)}</div></fieldset>
          <select aria-label="Message type" className="w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.messageType} onChange={e => setDraft({ ...draft, messageType: e.target.value === 'Custom message' ? 'Custom message' : 'Recent messages' })}><option>Recent messages</option><option>Custom message</option></select>
          {draft.messageType === 'Custom message' ? <textarea aria-label="Forwarding text message" maxLength={4096} rows={3} value={draft.message} onChange={e => setDraft({ ...draft, message: e.target.value })} className="w-full rounded-md border border-border bg-input p-2 text-sm" /> : <input aria-label="Source message IDs" placeholder="Source message IDs, e.g. 101, 102 (optional)" value={draft.messageIds} onChange={e => setDraft({ ...draft, messageIds: e.target.value })} className="w-full rounded-md border border-border bg-input p-2 text-sm" />}
          <label className="block text-xs">Schedule (optional)<input type="datetime-local" aria-label="Forwarding schedule" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.runAt} onChange={e => setDraft({ ...draft, runAt: e.target.value })} /></label>
          <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => save(false)}><FileText />Save Draft</Button><Button variant="outline" onClick={() => run(async () => { await api.savePreferences({ delay:speed, asCopy:!!t['Forward as Copy (Not as Forwarded)'], media:!!t['Preserve Media (Photo/Video/File)'], stopOnError:true, randomDelay:!!t['Random Extra Delay (0–5 Seconds)'] }); setNotice('Forwarding preferences saved'); })}><Settings />Save Settings</Button></div>
        </section>
        {notice && <p role="status" className="glass rounded-xl p-2 text-center text-xs text-gold">{notice}</p>}
        <Button onClick={() => save(true)} className="btn-glow flex h-auto min-h-20 w-full items-center justify-center gap-3 rounded-full py-4">
          <Send className="size-7" /><span className="text-left"><span className="block text-xl font-bold">Start Mass Forward</span><span className="text-sm opacity-80">(Using Advanced Settings)</span></span>
        </Button>

        <ForwardTaskControls api={api} />
      </div>
    </main>
  );
}

function Row({ k, I, on, onClick }: { k: string; I: typeof Zap; on: boolean; onClick: () => void }) {
  return <div className="flex items-center gap-1.5 border-b border-border pb-1.5 last:border-0"><I className="size-4 shrink-0" /><span className="min-w-0 flex-1 text-[10px] leading-tight">{k}</span><Toggle on={on} label={k} onClick={onClick} /></div>;
}
function Toggle({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return <Button aria-label={label} onClick={onClick} className={`relative h-5 w-9 shrink-0 rounded-full ${on ? "bg-success" : "bg-muted"}`}><span className={`absolute top-0.5 size-4 rounded-full bg-primary-foreground transition-all ${on ? "left-4.5" : "left-0.5"}`} /></Button>;
}
