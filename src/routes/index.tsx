import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  Menu, Crown, Users, User, Send, Zap, ShieldCheck, Server, Mail, Clock, Timer,
  UsersRound, Bold, Italic, Underline, Link2, Unlink, Smile, FileText, Image,
  Video, File, BarChart3, Pencil, Check, Rocket, Bell,
} from "lucide-react";

import { AppMenu } from "@/components/AppMenu";
import { assetUrl, useAppearance, useBrand } from "@/lib/appearance-store";
import { useUnreadCount } from "@/lib/notifications-client";
import { Button } from "@/components/ui/button";
import { useGroupState } from "@/lib/group-store";
import { useContent, contentAt } from "@/lib/content-store";
import { useAppSettings, effectiveLimits } from "@/lib/app-settings-store";
import { usePlans } from "@/lib/plan-store";
import { MiniAppContent, MiniTemplatePicker } from "@/components/MiniAppContent";
import { useForwardingApi, blankForwardDraft } from '@/lib/forwarding-client';
import { useAccountsApi, accountForwardReason, accountStatus } from '@/lib/accounts-client';
import { useMe } from '@/lib/api-client';
import { useOwnDiscovery } from '@/lib/discovery-client';
import { unifyGroups, unifySources, senderFor, groupBlockReason, planSends, effectiveSelection } from '@/lib/forward-targets';
import { ForwardTaskControls } from '@/components/ForwardTaskControls';

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Yonic Forward Pro — Telegram Mass Forward" },
      { name: "description", content: "Telegram mini app to forward one message to all your groups." },
      { property: "og:title", content: "Yonic Forward Pro" },
      { property: "og:description", content: "Telegram mini app to forward one message to all your groups." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

const TABS = [
  { k: "Forward", Icon: Mail }, { k: "Schedule", Icon: Clock },
  { k: "Auto", Icon: Timer }, { k: "Accounts", Icon: UsersRound },
];
const TYPES = [
  { k: "Text", Icon: FileText }, { k: "Photo", Icon: Image }, { k: "Video", Icon: Video },
  { k: "File", Icon: File }, { k: "Poll", Icon: BarChart3 },
];

function Index() {
  const settings = useAppSettings();
  const { theme } = useAppearance();
  const brand = useBrand(settings); const unreadCount = useUnreadCount().data?.unread ?? 0; const appName = brand.name, tagline = brand.tagline;
  const plans = usePlans();
  const me = useMe(), forwardApi = useForwardingApi(), accountApi = useAccountsApi();
  const limits = { accounts: accountApi.accounts.length, groups: me.data?.user.forwarding_limits.groups ?? 0, daily: me.data?.user.forwarding_limits.daily ?? 0 };
  const [draft, setDraft] = useState(blankForwardDraft);
  const discovery = useOwnDiscovery();
  const scanAccounts = discovery.query.data?.accounts ?? [];
  // Every account the user connected is listed; only Active, authorized accounts with forwarding on can be chosen.
  const accountRows = accountApi.accounts.map(a => {
    const scan = scanAccounts.find(d => d.account_id === a.id);
    const status = accountStatus(a) === 'Unverified' ? 'Unauthorized' : accountStatus(a);
    const reason = accountForwardReason(a, me.data?.user.telegram_id) || (!scan ? 'This account is not available in your authorized discovery catalogue' : '');
    return { view: a, scan, status, reason, phone: a.record.phone_masked || scan?.phone_masked || '' };
  });
  const eligibleIds = accountRows.filter(r => !r.reason).map(r => r.view.id);
  const [chosenIds, setChosenIds] = useState<Set<string> | null>(null);
  const order = chosenIds ? eligibleIds.filter(id => chosenIds.has(id)) : eligibleIds;
  const label = (id: string) => { const r = accountRows.find(x => x.view.id === id); return r ? `${r.view.name}${r.phone ? ` · ${r.phone}` : ''}` : 'Unknown account'; };
  const [turningOn, setTurningOn] = useState('');
  const turnOnForwarding = async (id: string) => { setTurningOn(id); try { await accountApi.patch([id], { forwarding_enabled: true }); setNotice('Forwarding turned on for this account'); } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not turn on forwarding'); } finally { setTurningOn(''); } };
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  const startInFlight = useRef(false);
  const content = useContent(settings.language);
  const [tab, setTab] = useState("Forward");
  const [type, setType] = useState("Text");
  const [msg, setMsg] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [repeatEvery, setRepeatEvery] = useState(5);
  const [activeOnly, setActiveOnly] = useState(true);
  const groupState = useGroupState();
  const dialogs = discovery.query.data?.items ?? [];
  const allGroups = unifyGroups(dialogs);
  const sources = unifySources(dialogs);
  const [sourceChat, setSourceChat] = useState('');
  const groups = allGroups.filter(g => g.chatId !== sourceChat);
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState('');
  const visible = groups.filter(g => (!accountFilter || g.links.some(l => l.accountId === accountFilter)) && (!search.trim() || g.title.toLowerCase().includes(search.trim().toLowerCase())));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !discovery.query.data) return;
    restored.current = true;
    const saved = new Set(scanAccounts.flatMap(a => a.destination_ids));
    setSelected(new Set(dialogs.filter(d => saved.has(d.id)).map(d => d.telegram_chat_id)));
  }, [discovery.query.data, scanAccounts, dialogs]);
  const chosen = effectiveSelection(selected, groups, order);
  const selectedCount = chosen.length;
  const maxGroups = Math.max(0, Math.min(1000, forwardApi.settings.groupLimit, me.data ? limits.groups : 1000));
  const tooMany = selectedCount > maxGroups;
  const visibleSendable = visible.filter(g => senderFor(g, order));
  const allOn = visibleSendable.length > 0 && visibleSendable.every(g => selected.has(g.chatId));
  const selectAll = () => setSelected(s => { const next = new Set(effectiveSelection(s, groups, order)); for (const g of visibleSendable) { if (next.size >= maxGroups) break; next.add(g.chatId); } return next; });
  const deselectAll = () => setSelected(s => { const next = new Set(s); for (const g of visible) next.delete(g.chatId); return next; });
  const scannable = scanAccounts.filter(a => a.connection_status === 'connected' && a.account_status === 'active' && a.enabled);
  const scanning = scanAccounts.some(a => ['queued', 'running', 'retry'].includes(a.status));
  const discoveryAction = async (action: 'save' | 'sync') => {
    setDiscoveryBusy(true); setNotice('');
    try {
      if (action === 'sync') {
        const results = await Promise.allSettled(scannable.map(a => discovery.sync(a.account_id)));
        const failed = results.map((r, i) => r.status === 'rejected' ? `${scannable[i]?.label}: ${r.reason instanceof Error ? r.reason.message : 'scan failed'}` : '').filter(Boolean);
        setNotice(`Scan requested for ${results.length - failed.length} of ${scannable.length} account(s)${failed.length ? ` — ${failed.join('; ')}` : ''}`);
      } else {
        const { perAccount } = planSends(chosen, groups, order);
        const targets = scanAccounts.filter(a => a.connection_status === 'connected' && a.enabled);
        const results = await Promise.allSettled(targets.map(a => discovery.save(a.account_id, perAccount.get(a.account_id) ?? [])));
        const failed = results.map((r, i) => r.status === 'rejected' ? `${targets[i]?.label}: ${r.reason instanceof Error ? r.reason.message : 'save failed'}` : '').filter(Boolean);
        setNotice(failed.length ? `Saved for ${results.length - failed.length} account(s) — ${failed.join('; ')}` : `Selection saved (${selectedCount} groups)`);
      }
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Account operation failed'); }
    finally { setDiscoveryBusy(false); }
  };

  const sent = forwardApi.query.data?.stats['sent'] ?? 0, failed = forwardApi.query.data?.stats['failed'] ?? 0;
  const STATS = [
    { label: 'Total Groups', value: groupState.stats?.total?.toLocaleString() ?? '—', Icon: Users, tone: 'stat-purple' },
    { label: 'Total Accounts', value: accountApi.query.isSuccess ? String(accountApi.accounts.length) : '—', Icon: User, tone: 'stat-blue' },
    { label: 'Messages Sent', value: forwardApi.query.isSuccess ? sent.toLocaleString() : '—', Icon: Send, tone: 'stat-green' },
    { label: 'Min Delay', value: forwardApi.query.isSuccess ? `${forwardApi.settings.delay}s` : '—', Icon: Zap, tone: 'stat-gold' },
    { label: 'Acknowledgement Rate', value: forwardApi.query.isSuccess && sent+failed ? `${(100*sent/(sent+failed)).toFixed(1)}%` : '—', Icon: ShieldCheck, tone: 'stat-green' },
    { label: 'Worker', value: !forwardApi.query.isSuccess ? '—' : forwardApi.query.data?.health.some(h => h.alive) ? 'Heartbeat active' : 'Offline', Icon: Server, tone: 'stat-blue' },
  ];
  const start = async () => {
    if (startInFlight.current) return;
    startInFlight.current = true;
    setStarting(true); setNotice('Submitting forwarding task…');
    try {
      const { perAccount, unassigned } = planSends(chosen, groups, order, sourceChat);
      const lines: string[] = []; let failures = unassigned.length;
      if (unassigned.length) lines.push(`${unassigned.length} group(s) skipped: no selected account can send there`);
      for (const [accountId, targetIds] of perAccount) {
        const sourceId = sourceChat ? dialogs.find(d => d.telegram_chat_id === sourceChat && d.account_id === accountId && d.access_status === 'accessible')?.id ?? '' : '';
        if (sourceChat && !sourceId) { failures++; lines.push(`${label(accountId)}: this account cannot read the source group`); continue; }
        try {
          const task = await forwardApi.create({ ...draft, accountId, sourceId, idempotencyKey: `${draft.idempotencyKey}_${accountId}`, name: type === 'Text' ? msg.trim().slice(0,80) || 'Text forwarding' : 'Source message forwarding', targetIds, messageType: type === 'Text' ? 'Custom message' : 'Recent messages', message: type === 'Text' ? msg : '', media: type !== 'Text', delay: forwardApi.settings.delay, repeat: type === 'Text' && !sourceChat && repeat, repeatEverySec: Math.max(repeatEvery, forwardApi.settings.delay) }, true);
          lines.push(`${label(accountId)}: ${task.name} queued for ${targetIds.length} group(s)`);
        } catch (e) { failures++; lines.push(`${label(accountId)}: ${e instanceof Error ? e.message : 'Forwarding failed'}`); }
      }
      setNotice(`${lines.join(' · ')}${failures ? '' : ' — counters change only when Telegram confirms each message'}`);
      // Keep the same keys after a partial failure so a retry never creates a second task for the same account.
      if (!failures) setDraft(blankForwardDraft());
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Forwarding failed');
    } finally {
      startInFlight.current = false; setStarting(false);
    }
  };
  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          {theme.headerLogo && <img src={assetUrl(theme.headerLogo)} alt="" className="size-9 shrink-0 object-contain" />}
          <div className="min-w-0 flex-1">
            {theme.showName && <p className="break-words font-semibold">{appName}</p>}
            <p className="text-xs text-muted-foreground">{theme.dashboardTitle || "Mini App"}</p>
          </div>
          {theme.showBadge && <span className="flex items-center gap-1 rounded-full border border-gold px-3 py-1 text-sm font-bold"><Crown className="size-4 text-gold" /> PRO</span>}
          <Button asChild variant="outline" size="icon" className="relative"><Link to="/notifications" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}><Bell />{unreadCount > 0 && <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">{unreadCount > 99 ? "99+" : unreadCount}</span>}</Link></Button>
        </header>

        <div className="flex items-center justify-center gap-3 py-2">
          {theme.showLogo && (theme.logo ? <img src={assetUrl(theme.logo)} alt="App logo" className="size-12 shrink-0 object-contain" /> : <Crown className="size-12 shrink-0 text-gold drop-shadow-lg" fill="currentColor" />)}
          <div>
            {theme.showName && <h1 className="break-words text-2xl font-black italic">{appName}</h1>}
            <p className="brand-tagline break-words text-sm text-muted-foreground">{tagline}</p>
            {me.isError && !me.data && (theme.loginTitle || theme.loginSubtitle) && <div className="mt-1"><p className="break-words text-sm font-semibold">{theme.loginTitle}</p><p className="break-words text-xs text-muted-foreground">{theme.loginSubtitle}</p></div>}
          </div>
        </div>

        <MiniAppContent />
        <p className="text-xs text-muted-foreground">{accountApi.query.isSuccess ? limits.accounts : "—"} connected accounts · {me.data ? limits.groups : "—"} allowed groups · {me.data ? limits.daily : "—"} forwards/day · delay ≥ {forwardApi.query.isSuccess ? forwardApi.settings.delay : "—"}s</p>
        <p className="text-xs text-muted-foreground">Default: {settings.language === "hi" ? "Hindi" : "English"} · {settings.timezone} · New users: {plans.find(p => p.id === settings.defaultPlan)?.name}</p>
        {theme.components.links && <div className="flex flex-wrap gap-2">{[["Bot", `https://t.me/${settings.botUsername.slice(1)}`], ["Support", settings.supportLink], ["Channel", settings.channelLink], ["Group", settings.groupLink]].map(([label, url]) => url && <Button key={label} asChild size="sm" variant="outline"><a href={url} target="_blank" rel="noopener noreferrer"><Link2 />{label}</a></Button>)}</div>}
        {!settings.registration && <p className="text-xs text-gold">New user registration disabled by Owner.</p>}
        {me.data?.authorization.role === 'user' && me.data.authorization.status !== 'approved' && <p role="alert" className="rounded-md border border-gold/60 p-2 text-xs text-gold">Owner authorization: {me.data.authorization.status}. Account scanning and forwarding remain blocked until the Owner approves your profile.</p>}
        {forwardApi.query.error && <p role="alert" className="break-words text-xs text-destructive">{forwardApi.query.error.message}</p>}

        {theme.components.stats && <section className="grid grid-cols-3 gap-2">
          {STATS.map(({ label, value, Icon, tone }) => (
            <div key={label} className={`${tone} flex items-center gap-2 rounded-xl border p-2`}>
              <Icon className="size-6 shrink-0" />
              <div className="min-w-0">
                <p className="truncate text-[10px] text-muted-foreground">{label}</p>
                <p className="truncate text-sm font-bold">{label === "Total Groups" ? groupState.stats?.total?.toLocaleString() ?? "—" : value}</p>
              </div>
            </div>
          ))}
        </section>}

        {theme.components.tabs && <nav className="grid grid-cols-4 gap-2">
          {TABS.filter(t => t.k === "Accounts" ? settings.features.accounts : t.k === "Schedule" || t.k === "Auto" ? settings.features.scheduler : settings.features.forwarding).map(({ k, Icon }) => (
            k === "Schedule" || k === "Auto" ? (
              <Link key={k} to="/schedule" className="glass flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium"><Icon className="size-4" />{k}</Link>
            ) : k === "Accounts" ? (
              <Link key={k} to="/accounts" className="glass flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium"><Icon className="size-4" />{k}</Link>
            ) : (
            <Button key={k} onClick={() => setTab(k)} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium ${tab === k ? "btn-glow" : "glass"}`}>
              <Icon className="size-4" />{k}
            </Button>
            )
          ))}
        </nav>}

        <section className="glass space-y-3 rounded-2xl p-3">
          <p className="flex items-center gap-2 break-words font-semibold"><Pencil className="size-4 shrink-0" />{contentAt(content, "Compose Label")?.text ?? "Compose Message"}</p>
          <textarea maxLength={4096} aria-label="Forwarding message" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Write your message..." rows={2}
            className="w-full resize-none rounded-xl border border-border bg-input/40 p-3 text-sm outline-hidden focus:border-primary" />
          <div className="flex flex-wrap items-center gap-3">
            {[Bold, Italic, Underline, Link2, Unlink, Smile].map((I, i) => <Button key={i} variant="ghost" size="icon" disabled title="Formatting is not supported yet — messages are sent as plain text" aria-label="Formatting (not supported yet)" className="size-5 min-w-0 p-0 text-muted-foreground hover:text-foreground"><I className="size-5" /></Button>)}
            <Link to="/settings" className="glass ml-auto rounded-xl px-3 py-1.5 text-sm">Settings</Link>
            {settings.features.templates && <MiniTemplatePicker onChoose={text => setMsg(text)} />}
          </div>
          {type === 'Text' && !sourceChat && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={repeat} onChange={e => setRepeat(e.target.checked)} className="mt-0.5" /><span>Keep repeating this message in every selected group until I press Stop<span className="block text-xs text-muted-foreground">Telegram limits and FloodWait always pause sending; with many groups one account may need longer.</span></span></label>}
          {type === 'Text' && !sourceChat && repeat && <label className="block text-xs">Send again in each group every<select aria-label="Repeat interval" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={repeatEvery} onChange={e => setRepeatEvery(Number(e.target.value))}>{[5, 10, 60].filter(s => s >= forwardApi.settings.delay).map(s => <option key={s} value={s}>{s === 60 ? "1 minute" : `${s} seconds`}</option>)}</select></label>}
        </section>

        <div className="grid grid-cols-5 gap-1.5">
          {TYPES.filter(t => t.k === "Text" || settings.features.media).map(({ k, Icon }) => (
            <Button key={k} onClick={() => setType(k)} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-xs ${type === k ? "btn-glow" : "glass"}`}>
              <Icon className="size-4" />{k}
            </Button>
          ))}
        </div>

        <section className="space-y-3 border-y border-primary py-3">
          <label className="block text-xs">Source Group<select aria-label="Forwarding source group" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={sourceChat} onChange={e => setSourceChat(e.target.value)}><option value="">{type === 'Text' ? 'None — send my message to all selected groups' : 'Select source'}</option>{sources.map(g => <option key={g.chatId} value={g.chatId}>{g.title}</option>)}</select></label>
          <div className="space-y-2 text-xs">
            <p>Authorized Accounts ({order.length} of {accountRows.length} used for forwarding)</p>
            {accountApi.query.error && <p role="alert" className="break-words text-destructive">{accountApi.query.error.message}</p>}
            {accountApi.query.isPending && <p className="text-muted-foreground">Loading accounts…</p>}
            {accountRows.map(r => {
              const on = !r.reason && order.includes(r.view.id);
              return <div key={r.view.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-md border border-border bg-input/40 p-2">
                <Box on={on} disabled={Boolean(r.reason)} label={`Use ${r.view.name} for forwarding`} onClick={() => setChosenIds(() => { const next = new Set(order); next.has(r.view.id) ? next.delete(r.view.id) : next.add(r.view.id); return next; })} />
                <div className="min-w-0 space-y-0.5">
                  <p className="break-words text-sm font-semibold">{r.view.name}{r.phone && <span className="font-normal text-muted-foreground"> · {r.phone}</span>}{r.view.record.telegram_username && <span className="font-normal text-muted-foreground"> · @{r.view.record.telegram_username}</span>}</p>
                  <p className="text-muted-foreground"><span className={r.status === 'Active' ? 'text-success' : 'text-destructive'}>{r.status}</span> · Use for Forwarding: {r.view.forwarding ? 'On' : 'Off'} · Daily limit: {r.view.dailyLimit.toLocaleString('en-IN')} · Record …{r.view.id.slice(-6)} · {r.reason ? 'Not eligible' : 'Eligible'}{r.scan ? ` · ${r.scan.sendable} sendable groups` : ''}</p>
                  {r.reason && <p className="break-words text-destructive">{r.reason}</p>}
                  {r.reason === 'Forwarding is off for this Telegram account; turn it on' && <Button type="button" variant="outline" size="sm" disabled={turningOn === r.view.id} onClick={() => void turnOnForwarding(r.view.id)}>{turningOn === r.view.id ? 'Turning on…' : 'Turn on forwarding'}</Button>}
                  {r.scan && <p className="break-words text-muted-foreground">Scan: {r.scan.status.replaceAll('_', ' ')} · {r.scan.discovered} chats · {r.scan.pages} pages · {r.scan.unverified} unverified · Last: {r.scan.last_synced_at ? new Date(r.scan.last_synced_at).toLocaleString() : 'Never'}{r.scan.pagination_complete ? ' · all pages' : ''}</p>}
                  {r.scan?.error && <p className="break-words text-destructive">{r.scan.error}</p>}
                </div>
              </div>;
            })}
            {accountApi.query.isSuccess && !accountRows.length && <p className="text-sm text-muted-foreground">No Telegram account connected yet. <Link to="/accounts" className="text-primary underline">Connect Telegram account</Link></p>}
          </div>
          {discovery.query.error && <p role="alert" className="break-words text-xs text-destructive">{discovery.query.error.message}</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={discoveryBusy || !scannable.length || scanning} onClick={() => void discoveryAction('sync')}>{scanning ? 'Scanning…' : 'Scan All Accounts'}</Button>
            <Button variant="outline" size="sm" disabled={discoveryBusy || discovery.query.isFetching} onClick={() => { setNotice(''); void discovery.query.refetch(); void accountApi.refresh(); }}>Refresh</Button>
            <Button variant="outline" size="sm" disabled={discoveryBusy || !scanAccounts.length} onClick={() => void discoveryAction('save')}>Save Destinations</Button>
          </div>
          {type !== 'Text' && <label className="block text-xs">Source Message IDs<input aria-label="Source message IDs" value={draft.messageIds} onChange={e => setDraft({ ...draft, messageIds: e.target.value })} placeholder="101, 102 — existing Telegram source messages" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" /></label>}
        </section>
        <section className="glass overflow-hidden rounded-2xl">
          <Link to="/groups" className="flex items-center justify-between border-b border-border p-3 font-semibold">Select Groups ({groups.length}) <span className="text-xs text-primary">Manage →</span></Link>
          <div className="grid grid-cols-2 gap-2 border-b border-border p-3">
            <input aria-label="Search groups" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search groups…" className="min-w-0 rounded-md border border-border bg-input p-2 text-sm" />
            <select aria-label="Filter groups by account" value={accountFilter} onChange={e => setAccountFilter(e.target.value)} className="min-w-0 rounded-md border border-border bg-input p-2 text-sm"><option value="">All accounts</option>{accountRows.filter(r => r.scan).map(r => <option key={r.view.id} value={r.view.id}>{label(r.view.id)}</option>)}</select>
          </div>
          <div className="flex items-center gap-3 border-b border-border p-3 text-sm">
            <Box on={allOn} label={allOn ? 'Deselect all shown groups' : 'Select all shown groups'} onClick={() => allOn ? deselectAll() : selectAll()} />
            <span className="min-w-0 flex-1">Select All Groups ({visibleSendable.length} sendable shown)<span className={`block text-xs ${tooMany ? "text-destructive" : "text-muted-foreground"}`}>{selectedCount} selected · max {maxGroups} per task</span></span>
            <Button variant="outline" size="sm" disabled={!visibleSendable.length} onClick={selectAll}>Select All</Button>
            <Button variant="outline" size="sm" disabled={!selectedCount} onClick={deselectAll}>Deselect All</Button>
          </div>
          {visible.map((g) => {
            const sender = senderFor(g, order), why = groupBlockReason(g, order);
            return <div key={g.chatId} className="flex items-center gap-3 border-b border-border p-3 last:border-0">
              <Box on={Boolean(sender) && selected.has(g.chatId)} disabled={!sender} label={`Select ${g.title}`} onClick={() => setSelected(s => { const next = new Set(s); next.has(g.chatId) ? next.delete(g.chatId) : next.add(g.chatId); return next; })} />
              <div className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/30 font-bold">{g.title[0]}</div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{g.title}</p>
                <p className="break-words text-xs text-muted-foreground">ID {g.chatId} · {g.type === 'supergroup' ? 'Supergroup' : 'Group'} · {g.members?.toLocaleString() ?? "Unknown"} members</p>
                <p className="break-words text-xs text-accent-foreground">{sender ? `Sends via ${label(sender.accountId)} · Member` : why}{g.links.length > 1 ? ` · seen by ${g.links.length} accounts` : ''}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${sender ? 'bg-success text-success-foreground' : 'bg-muted text-muted-foreground'}`}>{sender ? 'Can send' : g.links.some(l => l.permission === 'allowed') ? 'Not selected' : 'Unverified'}</span>
            </div>;
          })}
          {!visible.length && <p className="p-3 text-sm text-muted-foreground">{discovery.query.isPending ? 'Loading groups…' : groups.length ? 'No groups match this search or account filter' : 'No sendable groups found yet — scan your accounts'}</p>}
        </section>

        {(() => { const why = !forwardApi.settings.enabled ? 'Forwarding is turned off right now' : limits.daily === 0 ? 'Your plan has no daily forwards left' : !accountRows.length ? 'Connect a Telegram account first' : !eligibleIds.length ? 'No eligible account: fix the reason shown under each account' : !order.length ? 'Select at least one account for forwarding' : type !== 'Text' && !sourceChat ? 'Select a Source Group first (needed for Photo/Video/File/Poll)' : groups.length === 0 ? 'No groups available for forwarding' : !selectedCount ? 'Select at least one group' : tooMany ? `${selectedCount} groups selected, but one task can send to at most ${maxGroups}. Unselect ${selectedCount - maxGroups} groups.` : type === 'Text' && !msg.trim() ? 'Write a message first' : ''; return why ? <p role="status" className="text-center text-sm text-destructive">{why}</p> : null; })()}
        {notice && <p role="status" aria-live="polite" aria-atomic="true" className="break-words text-center text-sm text-gold">{notice}</p>}
        <Button aria-busy={starting} disabled={starting || !forwardApi.settings.enabled || limits.daily === 0 || !order.length || (type !== 'Text' && !sourceChat) || !selectedCount || tooMany || (type === 'Text' && !msg.trim())} onClick={() => void start()} className="btn-glow flex h-auto min-h-20 w-full items-center justify-center gap-3 rounded-full py-4">
          <Rocket className="size-8" />
          <span className="min-w-0 break-words text-left"><span className="block text-xl font-bold">{starting ? 'Submitting…' : contentAt(content, "Forward Button")?.text ?? "Start Mass Forward"}</span><span className="text-sm opacity-80">(Authorized Forwarding)</span></span>
        </Button>
        <ForwardTaskControls api={forwardApi} />
      </div>
    </main>
  );
}

function Box({ on, onClick, disabled = false, label = "select" }: { on: boolean; onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <Button variant="ghost" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className={`grid size-6 min-w-0 shrink-0 p-0 place-items-center rounded-md border-2 ${on ? "border-primary bg-primary" : "border-muted-foreground"}`}>
      {on && <Check className="size-4 text-primary-foreground" />}
    </Button>
  );
}
