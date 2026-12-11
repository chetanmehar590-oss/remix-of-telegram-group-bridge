import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Menu, Crown, Send, Users, CheckCircle2, PauseCircle, XCircle, Plus, QrCode, FileText, Settings, ChevronDown, ChevronLeft, ChevronRight, Zap, Signal, MoreVertical, Layers, RefreshCw, ShieldCheck, Gauge } from "lucide-react";

import { useAppSettings } from "@/lib/app-settings-store";
import { AppMenu } from "@/components/AppMenu";
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useAccountsApi } from '@/lib/accounts-client';
import { AccountAuthorization } from '@/components/AccountAuthorization';
import { apiFetch } from '@/lib/api-client';

export const Route = createFileRoute("/accounts")({
  head: () => ({
    meta: [
      { title: "Multi Account Manager — Yonic Forward Pro" },
      { name: "description", content: "Add, manage and switch multiple Telegram accounts." },
      { property: "og:title", content: "Multi Account Manager — Yonic Forward Pro" },
      { property: "og:description", content: "Add, manage and switch multiple Telegram accounts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AccountsPage,
});

type Status = "Active" | "Paused" | "Disconnected";
const PER_PAGE = 6;
type Tab = "All" | Status;

function AccountsPage() {
  const appSettings = useAppSettings();
  const api = useAccountsApi();
  const accs = api.accounts.map(a => ({ ...a, status: (!a.enabled ? 'Paused' : a.record.connection_status === 'connected' ? 'Active' : 'Disconnected') as Status, phone: `${a.identifier} · ${a.record.telegram_user_id ?? 'Not authorized'}`, speed: a.forwarded }));
  const [tab, setTab] = useState<Tab>('All'); const [page, setPage] = useState(1);
  const [notice, setNotice] = useState(''), [search, setSearch] = useState(''), [jobId, setJobId] = useState(''), [selected, setSelected] = useState('');
  const [details, setDetails] = useState<Awaited<ReturnType<typeof api.detail>>>();
  const settings = { parallel: false, rotate: false, health: false, speed: 'Provider limits' };
  const c = { All: accs.length, Active: accs.filter(a => a.status === 'Active').length, Paused: accs.filter(a => a.status === 'Paused').length, Disconnected: accs.filter(a => a.status === 'Disconnected').length };
  const list = accs.filter(a => (tab === 'All' || a.status === tab) && `${a.name} ${a.phone}`.toLowerCase().includes(search.toLowerCase()));
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE)), cur = Math.min(page, pages), rows = list.slice((cur - 1) * PER_PAGE, cur * PER_PAGE);
  const run = (fn: () => Promise<unknown>) => { setNotice(''); void fn().catch(e => setNotice(e instanceof Error ? e.message : 'Account request failed')); };
  const operate = (id: string, action: string) => run(async () => { const job = await api.action(id, action); setJobId(job.job_id); });
  const toggle = (id: string) => { const account = accs.find(a => a.id === id); if (account) run(async () => { await api.patch([id], { enabled: !account.enabled }); }); };
  const [phoneForm, setPhoneForm] = useState(false), [phone, setPhone] = useState(''), [busy, setBusy] = useState(false);
  const start = (method: 'qr' | 'phone', number = '') => { setBusy(true); setNotice(''); void (async () => { const a = await api.add(method === 'phone' ? number : `QR account ${new Date().toLocaleString()}`); const job = await api.action(a.id, 'connect', method === 'phone' ? { method, phone: number } : { method }); setJobId(job.job_id); setPhoneForm(false); setPhone(''); })().catch(e => setNotice(e instanceof Error ? e.message : 'Account request failed')).finally(() => setBusy(false)); };
  const add = () => { setPhoneForm(true); setJobId(''); };
  const soon = () => setNotice('Session imports and automatic account rotation are not enabled; connect accounts through Telegram QR authorization.');

  const STATS = [
    { v: c.All, l: "Total Accounts", I: Users, t: "stat-purple" },
    { v: c.Active, l: "Active Accounts", I: CheckCircle2, t: "stat-green" },
    { v: c.Paused, l: "Paused", I: PauseCircle, t: "stat-gold" },
    { v: c.Disconnected, l: "Disconnected", I: XCircle, t: "stat-red" },
  ];
  const dot = { All: "", Active: "bg-success", Paused: "bg-gold", Disconnected: "bg-destructive" };

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">{appSettings.name}</p><p className="text-xs text-muted-foreground">Mini App</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-3 py-1 text-sm font-bold"><Crown className="size-4 text-gold" /> PRO</span>
        </header>

        <div className="flex items-center justify-center gap-3">
          <div className="btn-glow grid size-14 shrink-0 place-items-center rounded-full"><Send className="size-7" /></div>
          <div><h1 className="text-xl font-bold">Multi Account Manager</h1><p className="text-xs text-muted-foreground">Add, Manage & Switch Multiple Telegram Accounts</p></div>
        </div>

        <section className="grid grid-cols-4 gap-2">
          {STATS.map(({ v, l, I, t }) => (
            <div key={l} className={`${t} flex items-center gap-1.5 rounded-xl border p-2`}>
              <I className="size-6 shrink-0" />
              <div className="min-w-0"><p className="font-bold leading-none">{api.query.isSuccess ? v : "—"}</p><p className="truncate text-[9px] text-muted-foreground">{l}</p></div>
            </div>
          ))}
        </section>

        <div className="grid grid-cols-4 gap-1.5">
          {(["All", "Active", "Paused", "Disconnected"] as Tab[]).map((t) => (
            <Button key={t} onClick={() => { setTab(t); setPage(1); }} className={`flex items-center justify-center gap-1 rounded-full py-2 text-[11px] ${tab === t ? "btn-glow" : "glass"}`}>
              {t !== "All" && <span className={`size-2 rounded-full ${dot[t]}`} />}{t === "All" ? "All Accounts" : t} ({api.query.isSuccess ? c[t] : '—'})
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-4 gap-1.5 text-[11px]">
          <Button onClick={add} className="btn-glow h-auto min-h-9 min-w-0 flex-wrap gap-1 rounded-xl px-1 py-2 text-[11px] whitespace-normal"><Plus className="size-4" />Add Account</Button>
          <Button disabled={busy} onClick={() => { setPhoneForm(false); start('qr'); }} className="glass h-auto min-h-9 min-w-0 flex-wrap gap-1 rounded-xl px-1 py-2 text-[11px] whitespace-normal"><QrCode className="size-4" />Add via QR</Button>
          <Button disabled title="Session imports are blocked; authorize with Telegram QR" onClick={soon} className="glass h-auto min-h-9 min-w-0 flex-wrap gap-1 rounded-xl px-1 py-2 text-[11px] whitespace-normal"><FileText className="size-4" />Import Session</Button>
          <Button onClick={() => run(async () => { for (const a of accs) { const job = await api.action(a.id, 'refresh'); setJobId(job.job_id); } })} className="glass h-auto min-h-9 min-w-0 flex-wrap gap-1 rounded-xl px-1 py-2 text-[11px] whitespace-normal"><Settings className="size-4" />Bulk<ChevronDown className="size-3" /></Button>
        </div>
        {phoneForm && <form className="space-y-2 border-y border-primary py-3" onSubmit={e => { e.preventDefault(); start('phone', phone.trim()); }}>
          <label htmlFor="tg-phone" className="block text-sm font-bold">Telegram phone number</label>
          <input id="tg-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" value={phone} onChange={e => setPhone(e.target.value)} required maxLength={20} className="w-full rounded-md border border-border bg-input p-2 text-sm" />
          <p className="text-xs text-muted-foreground">Telegram will send a login code to this number.</p>
          <div className="flex gap-2"><Button type="submit" disabled={busy} className="btn-glow flex-1">{busy ? 'Sending…' : 'Send code'}</Button><Button type="button" variant="ghost" onClick={() => setPhoneForm(false)}>Cancel</Button></div>
        </form>}
        {jobId && <AccountAuthorization jobId={jobId} onClose={() => setJobId('')} />}
        {api.query.error && <p role="alert" className="break-words text-xs text-destructive">{api.query.error.message}</p>}
        <input aria-label="Search Telegram accounts" placeholder="Search username, name or Telegram ID" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} className="w-full rounded-md border border-border bg-input p-2 text-sm" />
        {notice && <p role="status" className="glass rounded-xl p-2 text-center text-xs text-gold">{notice}</p>}

        <section className="space-y-2">
          {rows.map((a) => (
            <div key={a.id} className="glass flex items-center gap-2 rounded-xl p-2.5">
              <div className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-foreground"><Send className="size-5 text-primary-foreground" /></div>
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{a.name}</p><p className="truncate text-xs text-muted-foreground">{a.phone}</p><p className="text-xs text-muted-foreground sm:hidden">{a.speed.toLocaleString()} sent</p></div>
              <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${a.status === "Active" ? "border-success text-success" : a.status === "Paused" ? "border-gold text-gold" : "border-destructive text-destructive"}`}>● {a.status}</span>
              <span className={`hidden shrink-0 whitespace-nowrap items-center gap-0.5 text-xs sm:flex font-semibold ${a.speed ? "text-gold" : "text-muted-foreground"}`}><Zap className="size-4" fill="currentColor" />{a.speed.toLocaleString()} sent</span>
              <Signal className="hidden size-4 shrink-0 sm:block" />
              <Button aria-label={`Toggle ${a.name}`} onClick={() => toggle(a.id)} className={`relative h-6 w-11 min-w-0 shrink-0 rounded-full p-0 ${a.status === "Active" ? "bg-success" : "bg-muted"}`}>
                <span className={`absolute top-0.5 size-5 rounded-full bg-primary-foreground transition-all ${a.status === "Active" ? "left-5" : "left-0.5"}`} />
              </Button>
              <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`Actions ${a.name}`} className="size-6 shrink-0"><MoreVertical className="size-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => run(async () => { setDetails(await api.detail(a.id)); })}>Account details and history</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { setSelected(a.id); setNotice(`${a.name} selected for authorized task assignment`); }}>Select Account</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => operate(a.id, 'refresh')}>Refresh status</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => operate(a.id, 'connect')}>Reconnect through Telegram</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => run(async () => { await api.patch([a.id], { forwarding_enabled: !a.forwarding }); })}>{a.forwarding ? 'Disable' : 'Enable'} forwarding</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { const id = window.prompt('Telegram user ID to explicitly authorize'); if (id) run(async () => { await api.patch([a.id], { authorize_user_id: Number(id) }); setNotice('Access authorized; Owner can now assign this account'); }); }}>Authorize another user</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { const id = window.prompt('Telegram user ID to withdraw authorization'); if (id) run(async () => { await api.patch([a.id], { withdraw_authorization: Number(id) }); }); }}>Withdraw account authorization</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { if (window.confirm('Revoke this Telegram session?')) operate(a.id, 'revoke'); }}>Revoke Session</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { if (window.confirm('Revoke and remove this account?')) operate(a.id, 'remove'); }}>Remove Account</DropdownMenuItem>
              </DropdownMenuContent></DropdownMenu>
            </div>
          ))}
          {!rows.length && <p className="py-4 text-center text-sm text-muted-foreground">{api.query.isPending ? 'Loading accounts…' : api.query.isError ? 'Accounts unavailable' : 'No accounts found'}</p>}
          <div className="flex items-center justify-between"><Button size="icon" variant="ghost" aria-label="Previous accounts page" disabled={cur <= 1} onClick={() => setPage(cur - 1)}><ChevronLeft /></Button><span className="text-xs text-muted-foreground">{cur} / {pages}</span><Button size="icon" variant="ghost" aria-label="Next accounts page" disabled={cur >= pages} onClick={() => setPage(cur + 1)}><ChevronRight /></Button></div>
        </section>
        {details && <section className="space-y-2 border-y border-primary py-3"><div className="flex justify-between"><h2 className="font-bold">{details.account.label}</h2><Button size="icon" variant="ghost" aria-label="Close account details" onClick={() => setDetails(undefined)}><XCircle /></Button></div><p className="break-words text-xs">Telegram ID: {details.account.telegram_user_id ?? 'Not authorized'} · {details.account.connection_status}</p><p className="break-words text-xs">Created: {String(details.account.created_at ?? '—')} · Last active: {String(details.account.last_active_at ?? 'Never')}</p><p className="text-xs">{details.account.forwarded} sent · {details.account.failed} failed</p>{details.account.last_error && <p role="alert" className="break-words text-xs text-destructive">Last error: {details.account.last_error}</p>}{[...details.events.map(e => ({ id: e.id, text: e.action, time: e.time })), ...details.errors.map(e => ({ id: e.id, text: e.message, time: e.time }))].map(e => <p className="break-words text-xs" key={e.id}>{e.text} · {e.time}</p>)}</section>}
        {selected && <Button variant="outline" className="w-full" onClick={() => { const task = window.prompt('Existing forwarding task ID'); if (task) run(async () => { await apiFetch(`/api/me/tasks/${encodeURIComponent(task)}/account`, { method: 'PATCH', body: JSON.stringify({ account_id: selected }) }); setNotice('Authorized account assigned to task'); }); }}>Assign Selected Account to Task</Button>}

        <section className="glass space-y-3 rounded-2xl p-3">
          <p className="flex items-center gap-2 font-semibold"><Settings className="size-5" /> Account Settings</p>
          <div className="grid grid-cols-2 gap-2">
            <Setting I={Layers} t="Parallel Sending" d="Account leases prevent conflicts" on={settings.parallel} onClick={soon} />
            <Setting I={RefreshCw} t="Auto Rotate Accounts" d="Explicit task account selection" on={settings.rotate} onClick={soon} />
            <Setting I={ShieldCheck} t="Account Health Check" d="Refresh selected account status" on={settings.health} onClick={() => { if (selected) operate(selected, 'refresh'); else setNotice('Select an account to check its Telegram session'); }} />
            <div className="flex items-center gap-2 rounded-xl border border-border p-2">
              <Gauge className="size-6 shrink-0" />
              <div className="min-w-0 flex-1"><p className="text-xs font-semibold">Speed per Account</p>
                <select aria-label="Speed per Account" disabled value={settings.speed} className="mt-1 w-full rounded-full border border-primary bg-input px-2 py-0.5 text-[11px]">
                  {["Provider limits"].map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
            </div>
          </div>
        </section>

      </div>
    </main>
  );
}

function Setting({ I, t, d, on, onClick }: { I: typeof Layers; t: string; d: string; on: boolean; onClick: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border p-2">
      <I className="size-6 shrink-0" />
      <div className="min-w-0 flex-1"><p className="text-xs font-semibold">{t}</p><p className="text-[10px] text-muted-foreground">{d}</p></div>
      <Button aria-label={t} onClick={onClick} className={`relative h-6 w-11 min-w-0 shrink-0 rounded-full p-0 ${on ? "bg-success" : "bg-muted"}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-primary-foreground transition-all ${on ? "left-5" : "left-0.5"}`} />
      </Button>
    </div>
  );
}
