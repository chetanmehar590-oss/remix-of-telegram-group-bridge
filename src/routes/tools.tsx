import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Settings, Crown, Bell, User, Lock, CalendarDays, Code, Palette, Rocket, RefreshCw, Zap, Send, Layers, Clock, Languages, Type, ShieldCheck, KeyRound, Database, CloudUpload, Download, Upload, FileText, Globe, XCircle, AlertTriangle, BarChart3, Briefcase, UserPlus, Trash2, RotateCcw, ArrowUpCircle, ChevronLeft, ChevronRight, Check } from "lucide-react";
import { AppMenu } from "@/components/AppMenu";

export const Route = createFileRoute("/tools")({
  head: () => ({
    meta: [
      { title: "Settings & Tools — Yonic Forward Pro" },
      { name: "description", content: "App settings, security, backup, API, notifications and tools." },
      { property: "og:title", content: "Settings & Tools — Yonic Forward Pro" },
      { property: "og:description", content: "App settings, security, backup, API, notifications and tools." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ToolsPage,
});

const DEFAULTS = {
  autoStart: false, background: false, highSpeed: false, successNote: false,
  mode: "Ultra Fast", threads: "50 Threads", delay: "2 Seconds", lang: "English", caption: "Sent via Yonic Forward Pro 🚀",
  twoFA: false, ipOnly: false, antiAbuse: false, autoBackup: false,
  nComplete: false, nFailed: false, nBan: false, nDaily: false, theme: "Purple Neon",
};
type S = typeof DEFAULTS;
type BoolKey = { [K in keyof S]: S[K] extends boolean ? K : never }[keyof S];
const TABS = [{ k: "General", I: Settings }, { k: "Security", I: Lock }, { k: "Backup", I: CalendarDays }, { k: "API", I: Code }, { k: "Theme", I: Palette }];

function ToolsPage() {
  const [s] = useState<S>(DEFAULTS);
  const panels = useRef<Record<string, HTMLElement | null>>({});
  const [tab, setTab] = useState("General");
  const [notice, setNotice] = useState("");
  const say = (m: string) => setNotice(m);
  const unavailable = 'Information only: these controls do not change server settings. Use Forward Settings and Notification Preferences; backups and security are managed by the Owner.';
  const flip = (_k: BoolKey) => say(unavailable);
  const set = <K extends keyof S>(_k: K, _v: S[K]) => say(unavailable);
  const save = () => say(unavailable);
  const backup = () => say('Database backups are Owner-only. No browser settings file is a database backup.');
  const restore = () => say('Database restore is Owner-only and requires a verified safety backup and explicit confirmation.');
  const box = "glass space-y-1.5 rounded-2xl p-2.5";
  const head = "flex items-center gap-1.5 text-sm font-semibold";
  const sel = "max-w-28 rounded-lg border border-border bg-input px-1.5 py-1 text-[10px]";

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <Settings className="size-9 shrink-0" />
          <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-black italic">Settings & Tools</h1><p className="truncate text-[10px] text-muted-foreground">App Settings, Security, Backup, API & More</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-2 py-1 text-xs font-bold"><Crown className="size-4 text-gold" /> Info</span>
          <Bell className="size-5 shrink-0" />
          <User className="size-5 shrink-0" />
        </header>

        <nav className="grid grid-cols-5 gap-1.5">
          {TABS.map(({ k, I }) => <button key={k} onClick={() => { setTab(k); panels.current[k]?.scrollIntoView({ block: "start", behavior: "smooth" }); }} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[11px] ${tab === k ? "btn-glow" : "glass"}`}><I className="size-4" />{k}</button>)}
        </nav>

        <p className="text-xs text-muted-foreground">Information only · Controls below are unavailable, not active server settings.</p>
        <div className="flex gap-3 text-xs"><Link to="/settings">Forward Settings</Link><Link to="/notifications">Notification Preferences</Link></div>
        <section ref={el => { panels.current["General"] = el; }} className={box}>
          <p className={head}><Settings className="size-4" /> General Settings</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Row I={Rocket} t="Auto Start Forwarding" d="App open होते ही auto resume" on={s.autoStart} onClick={() => flip("autoStart")} />
              <Row I={RefreshCw} t="Background Running" d="App बंद होने पर भी task चलता रहे" on={s.background} onClick={() => flip("background")} />
              <Row I={Zap} t="High Speed Mode" d="Maximum speed & performance" on={s.highSpeed} onClick={() => flip("highSpeed")} />
              <Row I={Bell} t="Success Notification" d="Forward complete होने पर alert" on={s.successNote} onClick={() => flip("successNote")} />
            </div>
            <div className="space-y-2 text-[10px]">
              <Pick I={Send} l="Sending Mode" v={s.mode} o={["Ultra Fast", "Fast", "Safe", "Custom"]} on={(v) => set("mode", v)} c={sel} />
              <Pick I={Layers} l="Threads" v={s.threads} o={["10 Threads", "25 Threads", "50 Threads"]} on={(v) => set("threads", v)} c={sel} />
              <Pick I={Clock} l="Delay" v={s.delay} o={["1 Second", "2 Seconds", "5 Seconds"]} on={(v) => set("delay", v)} c={sel} />
              <Pick I={Languages} l="Language" v={s.lang} o={["English", "हिंदी"]} on={(v) => set("lang", v)} c={sel} />
              {/* Telegram adds an inline caret style to disabled inputs before hydration. */}
              <label className="flex items-center gap-1"><Type className="size-4 shrink-0" /><input disabled suppressHydrationWarning aria-label="Default Caption" value={s.caption} onChange={(e) => set("caption", e.target.value)} className="w-full rounded-lg border border-border bg-input px-1.5 py-1 text-[10px]" /></label>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-2">
          <section ref={el => { panels.current["Security"] = el; }} className={box}>
            <p className={head}><ShieldCheck className="size-4" /> Security & Access</p>
            <div className="flex items-center gap-1.5 border-b border-border pb-1.5"><Lock className="size-4" /><span className="flex-1 text-[10px]">Login Password</span><button onClick={() => say("Password login is not set up yet")} className="rounded-full border border-border px-2 text-[10px]">Change ›</button></div>
            <Row I={KeyRound} t="2-Step Verification (2FA)" on={s.twoFA} onClick={() => flip("twoFA")} />
            <Row I={User} t="Allowed IPs Only" on={s.ipOnly} onClick={() => flip("ipOnly")} />
            <Row I={ShieldCheck} t="Anti Abuse / Auto Ban" on={s.antiAbuse} onClick={() => flip("antiAbuse")} />
          </section>
          <section ref={el => { panels.current["Backup"] = el; }} className={box}>
            <p className={head}><Database className="size-4" /> Backup & Restore</p>
            <Row I={CloudUpload} t="Auto Backup (Cloud)" on={s.autoBackup} onClick={() => flip("autoBackup")} />
            <Btn I={Download} t="Backup Now" onClick={backup} />
            <Btn I={Upload} t="Restore Data" onClick={restore} />
            <Btn I={FileText} t="Export Data" onClick={backup} />
          </section>

          <section ref={el => { panels.current["API"] = el; }} className={box}>
            <p className={head}><Code className="size-4" /> API & Integration</p>
            {[{ I: FileText, l: "Bot API Token" }, { I: Send, l: "Telegram API (User)" }, { I: Globe, l: "Webhook URL" }].map(({ I, l }) => (
              <div key={l} className="flex items-center gap-1.5 text-[10px]"><I className="size-4 shrink-0" /><span className="w-16 shrink-0">{l}</span><span className="flex-1 truncate rounded-lg border border-border px-1.5 py-1 text-muted-foreground">Server-only · Not verified</span></div>
            ))}
            <p className="flex items-center gap-1 rounded-full border border-gold px-2 py-0.5 text-[9px] text-gold"><span className="size-1.5 rounded-full bg-gold" /> Credentials stay server-side</p>
          </section>
          <section className={box}>
            <p className={head}><Bell className="size-4" /> Notifications</p>
            <Row I={Send} t="Forward Complete Alert" on={s.nComplete} onClick={() => flip("nComplete")} />
            <Row I={XCircle} t="Failed Message Alert" on={s.nFailed} onClick={() => flip("nFailed")} />
            <Row I={AlertTriangle} t="Account Ban Alert" on={s.nBan} onClick={() => flip("nBan")} />
            <Row I={BarChart3} t="Daily Report (Summary)" on={s.nDaily} onClick={() => flip("nDaily")} />
          </section>
        </div>

        <section ref={el => { panels.current["Theme"] = el; }} className={box}>
          <p className={head}><Palette className="size-4" /> App Theme</p>
          <div className="grid grid-cols-3 gap-1.5">{["Purple Neon", "Blue Ocean", "Dark Gold"].map((t) => (
            <button key={t} onClick={() => set("theme", t)} className={`flex items-center justify-center gap-1 rounded-lg py-2 text-[11px] ${s.theme === t ? "btn-glow" : "border border-border"}`}>{s.theme === t && <Check className="size-3" />}{t}</button>
          ))}</div>
        </section>

        <section className={box}>
          <p className={head}><Briefcase className="size-4" /> App Tools</p>
          <div className="grid grid-cols-5 gap-1.5">
            {[{ I: Download, t: "Bulk Import Groups", to: "/groups" as const }, { I: UserPlus, t: "Bulk Add Accounts", to: "/accounts" as const }].map(({ I, t, to }) => (
              <Link key={t} to={to} className="flex flex-col items-center gap-1 rounded-xl border border-border p-2 text-center text-[9px]"><I className="size-5" />{t}</Link>
            ))}
            <button onClick={() => { say("No local cache is managed by this page. Server records are unchanged."); }} className="flex flex-col items-center gap-1 rounded-xl border border-border p-2 text-[9px]"><Trash2 className="size-5 text-destructive" />Clear Cache</button>
            <button onClick={() => { say("Reset is unavailable here. Server settings are unchanged."); }} className="flex flex-col items-center gap-1 rounded-xl border border-border p-2 text-[9px]"><RotateCcw className="size-5" />Reset App</button>
            <button onClick={() => say("Version status is not checked by this page")} className="flex flex-col items-center gap-1 rounded-xl border border-border p-2 text-[9px]"><ArrowUpCircle className="size-5" />Update Check</button>
          </div>
        </section>

        {notice && <p role="status" className="glass rounded-xl p-2 text-center text-xs text-success">{notice}</p>}

        <button onClick={save} className="btn-glow flex w-full items-center justify-center gap-1 rounded-xl px-4 py-3 text-sm font-semibold">Save Settings <Check className="size-4" /></button>
      </div>
    </main>
  );
}

function Row({ I, t, d, on, onClick }: { I: typeof Zap; t: string; d?: string; on: boolean; onClick: () => void }) {
  return (
    <div className="flex items-center gap-1.5 border-b border-border pb-1.5 last:border-0">
      <I className="size-4 shrink-0" />
      <div className="min-w-0 flex-1"><p className="text-[10px] font-medium leading-tight">{t}</p>{d && <p className="text-[8px] text-muted-foreground">{d}</p>}</div>
      <button aria-label={t} aria-disabled="true" onClick={onClick} className={`relative h-5 w-9 shrink-0 rounded-full ${on ? "bg-success" : "bg-muted"}`}><span className={`absolute top-0.5 size-4 rounded-full bg-white transition-all ${on ? "left-4.5" : "left-0.5"}`} /></button>
    </div>
  );
}
function Pick({ I, l, v, o, on, c }: { I: typeof Zap; l: string; v: string; o: string[]; on: (v: string) => void; c: string }) {
  return <label className="flex items-center justify-between gap-1"><span className="flex items-center gap-1"><I className="size-4 shrink-0" />{l}</span><select disabled aria-label={l} value={v} onChange={(e) => on(e.target.value)} className={c}>{o.map((x) => <option key={x}>{x}</option>)}</select></label>;
}
function Btn({ I, t, onClick }: { I: typeof Zap; t: string; onClick: () => void }) {
  return <button onClick={onClick} className="flex w-full items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-[11px]"><I className="size-4" />{t}</button>;
}
