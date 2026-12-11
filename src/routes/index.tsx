import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  Menu, Crown, Users, User, Send, Zap, ShieldCheck, Server, Mail, Clock, Timer,
  UsersRound, Bold, Italic, Underline, Link2, Unlink, Smile, FileText, Image,
  Video, File, BarChart3, Pencil, ChevronRight, Check, Rocket, Bell,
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
import { useAccountsApi } from '@/lib/accounts-client';
import { accountBlockReason } from '@/lib/backend/accounts';
import { useMe } from '@/lib/api-client';
import { accountDestinations, useOwnDiscovery } from '@/lib/discovery-client';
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
  const accounts = accountApi.accounts.filter(a => a.enabled && a.verified && discovery.query.data?.accounts.some(d => d.account_id === a.id));
  const syncStatus = discovery.query.data?.accounts.find(a => a.account_id === draft.accountId);
  const chosenAccount = accountApi.accounts.find(a => a.id === draft.accountId);
  const accountWhy = !chosenAccount ? '' : accountBlockReason(chosenAccount.record, chosenAccount.record.user_id, { requireFresh: false }) || (chosenAccount.record.daily_limit <= 0 ? 'The Owner must set a daily sending limit above 0 for this Telegram account (Owner Panel → Accounts)' : '');
  const canTurnOnForwarding = chosenAccount !== undefined && accountWhy === 'Forwarding is off for this Telegram account; turn it on';
  const [turningOn, setTurningOn] = useState(false);
  const turnOnForwarding = async () => { if (!chosenAccount) return; setTurningOn(true); try { await accountApi.patch([chosenAccount.id], { forwarding_enabled: true }); setNotice('Forwarding turned on for this account'); } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not turn on forwarding'); } finally { setTurningOn(false); } };
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  const startInFlight = useRef(false);
  const content = useContent(settings.language);
  const [tab, setTab] = useState("Forward");
  const [type, setType] = useState("Text");
  const [msg, setMsg] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);
  const groupState = useGroupState();
  const dialogs = discovery.query.data?.items ?? [];
  const discoveredGroups = accountDestinations(dialogs, draft.accountId).map(d => ({ id: d.id, name: d.title, members: d.member_count }));
  const sources = discoveredGroups;
  const groups = discoveredGroups.filter(g => g.id !== draft.sourceId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const restored = useRef('');
  useEffect(() => {
    if (!syncStatus || restored.current === syncStatus.account_id) return;
    restored.current = syncStatus.account_id;
    setSelected(new Set(syncStatus.destination_ids));
  }, [syncStatus]);
  const discoveryAction = async (action: 'save' | 'sync') => {
    setDiscoveryBusy(true); setNotice('');
    try {
      if (action === 'sync') { await discovery.sync(draft.accountId); setNotice('Telegram discovery queued'); }
      else { await discovery.save(draft.accountId, groups.filter(g => selected.has(g.id)).map(g => g.id)); setNotice('Destinations saved for this Telegram account'); }
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Account operation failed'); }
    finally { setDiscoveryBusy(false); }
  };
  const selectedCount = groups.filter(g => selected.has(g.id)).length;
  const maxGroups = Math.max(0, Math.min(500, forwardApi.settings.groupLimit, me.data ? limits.groups : 500));
  const tooMany = selectedCount > maxGroups;
  const allOn = groups.length > 0 && selectedCount >= Math.min(groups.length, maxGroups) && selectedCount > 0;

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
      const task = await forwardApi.create({ ...draft, name: type === 'Text' ? msg.trim().slice(0,80) || 'Text forwarding' : 'Source message forwarding', targetIds: groups.filter(g => selected.has(g.id)).map(g => g.id), messageType: type === 'Text' ? 'Custom message' : 'Recent messages', message: type === 'Text' ? msg : '', media: type !== 'Text', delay: forwardApi.settings.delay }, true);
      setNotice(`${task.name} queued; counters require Telegram acknowledgement`);
      setDraft(blankForwardDraft());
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
            {[Bold, Italic, Underline, Link2, Unlink, Smile].map((I, i) => <Button key={i} variant="ghost" size="icon" title="Plain text forwarding" aria-label="format" className="size-5 min-w-0 p-0 text-muted-foreground hover:text-foreground"><I className="size-5" /></Button>)}
            <Link to="/settings" className="glass ml-auto rounded-xl px-3 py-1.5 text-sm">Settings</Link>
            {settings.features.templates && <MiniTemplatePicker onChoose={text => setMsg(text)} />}
          </div>
        </section>

        <div className="grid grid-cols-5 gap-1.5">
          {TYPES.filter(t => t.k === "Text" || settings.features.media).map(({ k, Icon }) => (
            <Button key={k} onClick={() => setType(k)} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-xs ${type === k ? "btn-glow" : "glass"}`}>
              <Icon className="size-4" />{k}
            </Button>
          ))}
        </div>

        <section className="space-y-3 border-y border-primary py-3">
          <label className="block text-xs">Source Group<select aria-label="Forwarding source group" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.sourceId} onChange={e => setDraft({ ...draft, sourceId: e.target.value })}><option value="">{type === 'Text' ? 'None — send my message to all selected groups' : 'Select source'}</option>{sources.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
          <label className="block text-xs">Authorized Account<select aria-label="Forwarding account" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" value={draft.accountId} onChange={e => { restored.current = ''; setSelected(new Set()); setDraft({ ...draft, accountId: e.target.value, sourceId: '' }); }}><option value="">Select account</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name} · {a.identifier}</option>)}</select></label>
          {discovery.query.error && <p role="alert" className="break-words text-xs text-destructive">{discovery.query.error.message}</p>}
          {discovery.query.isSuccess && !accounts.length && <p className="text-sm text-muted-foreground">Connect the same Telegram account you used to open this Mini App before scanning. <Link to="/accounts" className="text-primary underline">Connect Telegram account</Link></p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={discoveryBusy || !syncStatus || ['queued', 'running', 'retry'].includes(syncStatus.status)} onClick={() => void discoveryAction('sync')}>Sync Now</Button>
            <Button variant="outline" size="sm" disabled={discoveryBusy || !syncStatus} onClick={() => void discoveryAction('save')}>Save Destinations</Button>
          </div>
          {syncStatus && <div role="status" className="text-xs text-muted-foreground"><p>{syncStatus.status.replaceAll('_', ' ')} · Discovered {syncStatus.discovered} · Synced {syncStatus.synced} · Failed {syncStatus.failed} · {syncStatus.pages} pages</p><p>Last sync: {syncStatus.last_synced_at ? new Date(syncStatus.last_synced_at).toLocaleString() : 'Never'}{syncStatus.pagination_complete ? ' · All dialog pages processed' : ''}</p>{syncStatus.error && <p className="break-words text-destructive">{syncStatus.error}</p>}</div>}
          {type !== 'Text' && <label className="block text-xs">Source Message IDs<input aria-label="Source message IDs" value={draft.messageIds} onChange={e => setDraft({ ...draft, messageIds: e.target.value })} placeholder="101, 102 — existing Telegram source messages" className="mt-1 w-full rounded-md border border-border bg-input p-2 text-sm" /></label>}
        </section>
        <section className="glass overflow-hidden rounded-2xl">
          <Link to="/groups" className="flex items-center justify-between border-b border-border p-3 font-semibold">Select Groups ({groups.length}) <span className="text-xs text-primary">Manage →</span></Link>
          <div className="flex items-center gap-3 border-b border-border p-3 text-sm">
            <Box on={allOn} onClick={() => setSelected(allOn ? new Set() : new Set(groups.slice(0, maxGroups).map(g => g.id)))} />
            <span className="min-w-0 flex-1">Select All Groups ({groups.length})<span className={`block text-xs ${tooMany ? "text-destructive" : "text-muted-foreground"}`}>{selectedCount} selected · max {maxGroups} per task</span></span>
            <Check className="size-4 text-success" /> Active Only
            <Button disabled title="Only authorized active groups may receive forwarding" aria-label="Active only" className={`relative h-6 w-11 p-0 rounded-full transition ${activeOnly ? "bg-success" : "bg-muted"}`}>
              <span className={`absolute top-0.5 size-5 rounded-full bg-primary-foreground transition ${activeOnly ? "left-5" : "left-0.5"}`} />
            </Button>
          </div>
          {groups.map((g) => (
            <div key={g.id} className="flex items-center gap-3 border-b border-border p-3 last:border-0">
              <Box on={selected.has(g.id)} onClick={() => setSelected(s => { const next = new Set(s); next.has(g.id) ? next.delete(g.id) : next.add(g.id); return next; })} />
              <div className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/30 font-bold">{g.name[0]}</div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{g.name}</p>
                <p className="text-xs text-accent-foreground">{g.members?.toLocaleString() ?? "Unknown"} members</p>
              </div>
              <span className="rounded-full bg-success px-2.5 py-0.5 text-xs font-semibold text-success-foreground">Visible</span>
              <Pencil className="size-4 text-muted-foreground" />
              <ChevronRight className="size-4 text-muted-foreground" />
            </div>
          ))}
          {!groups.length && <p className="p-3 text-sm text-muted-foreground">No groups available for forwarding</p>}
        </section>

        {(() => { const why = !forwardApi.settings.enabled ? 'Forwarding is turned off right now' : limits.daily === 0 ? 'Your plan has no daily forwards left' : !draft.accountId ? 'Select an Authorized Account first' : accountWhy ? accountWhy : type !== 'Text' && !draft.sourceId ? 'Select a Source Group first (needed for Photo/Video/File/Poll)' : groups.length === 0 ? 'No groups available for forwarding' : !groups.some(g => selected.has(g.id)) ? 'Select at least one group' : tooMany ? `${selectedCount} groups selected, but one task can send to at most ${maxGroups}. Unselect ${selectedCount - maxGroups} groups (or tap Select All to pick the first ${maxGroups}).` : type === 'Text' && !msg.trim() ? 'Write a message first' : ''; return why ? <div className="space-y-2 text-center"><p role="status" className="text-sm text-destructive">{why}</p>{why === accountWhy && canTurnOnForwarding && <Button type="button" variant="outline" size="sm" disabled={turningOn} onClick={() => void turnOnForwarding()}>{turningOn ? 'Turning on…' : 'Turn on forwarding for this account'}</Button>}</div> : null; })()}
        {notice && <p role="status" aria-live="polite" aria-atomic="true" className="break-words text-center text-sm text-gold">{notice}</p>}
        <Button aria-busy={starting} disabled={starting || !forwardApi.settings.enabled || limits.daily === 0 || groups.length === 0 || !draft.accountId || Boolean(accountWhy) || (type !== 'Text' && !draft.sourceId) || !groups.some(g => selected.has(g.id)) || tooMany || (type === 'Text' && !msg.trim())} onClick={() => void start()} className="btn-glow flex h-auto min-h-20 w-full items-center justify-center gap-3 rounded-full py-4">
          <Rocket className="size-8" />
          <span className="min-w-0 break-words text-left"><span className="block text-xl font-bold">{starting ? 'Submitting…' : contentAt(content, "Forward Button")?.text ?? "Start Mass Forward"}</span><span className="text-sm opacity-80">(Authorized Forwarding)</span></span>
        </Button>
        <ForwardTaskControls api={forwardApi} />
      </div>
    </main>
  );
}

function Box({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <Button variant="ghost" aria-label="select" onClick={onClick} className={`grid size-6 min-w-0 shrink-0 p-0 place-items-center rounded-md border-2 ${on ? "border-primary bg-primary" : "border-muted-foreground"}`}>
      {on && <Check className="size-4 text-primary-foreground" />}
    </Button>
  );
}
