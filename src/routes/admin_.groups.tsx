import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Users, Megaphone, Link2, Send, ShieldCheck, List, UserPlus, Layers, RefreshCw, Search, Plus, Pencil, Trash2, Download, Upload, Check, X } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { Button } from "@/components/ui/button";
import { DialogDiscovery } from "@/components/DialogDiscovery";
import { apiFetch } from "@/lib/api-client";
import { downloadFile } from "@/lib/admin-demo";
import { useGroupState, syncManagedGroups, fetchGroupCatalogue, saveManagedGroup, patchManagedGroups, deleteManagedGroups, groupCsv, importManagedGroups, type ManagedGroup } from "@/lib/group-store";

export const Route = createFileRoute("/admin_/groups")({
  head: () => ({ meta: [
    { title: "Groups & Channels Manager — Yonic Forward Pro Admin" },
    { name: "description", content: "Owner management of verified Telegram groups, channels, sources and forwarding permissions." },
    { property: "og:title", content: "Groups & Channels Manager — Yonic Forward Pro Admin" },
    { property: "og:description", content: "Manage group status, forwarding priority, delay and join settings." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }), component: GroupsManager,
});
const blank = (): ManagedGroup => ({ id: "", chatId: "", name: "", username: "", members: null, type: "Group", active: true, forwarding: true, source: false, autoJoin: false, forceJoin: false, priority: 1, delay: 0 });
const views = ["All", "Groups", "Channels", "Forward Sources", "Auto-Join Settings", "Force Join", "Forward Priority"] as const;
const icons = [List, Users, Megaphone, Send, UserPlus, ShieldCheck, Layers];
const fieldClass = "mt-1 w-full min-w-0 rounded-md border border-border bg-input px-2 py-2 text-sm";
function GroupsManager() {
  const state = useGroupState(true); const groups = state.groups; const [view, setView] = useState<typeof views[number]>("All");
  const [q, setQ] = useState(""); const [status, setStatus] = useState("All");
  const [selected, setSelected] = useState<Set<string>>(new Set()); const [action, setAction] = useState("Disable");
  const [draft, setDraft] = useState<ManagedGroup>(blank); const [editingId, setEditingId] = useState<string>();
  const [groupLimit, setGroupLimit] = useState<string>(""); const [activity, setActivity] = useState<string[]>([]); const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""); const [error, setError] = useState(""); const fileRef = useRef<HTMLInputElement>(null);
  const attempt = async (fn: () => unknown | Promise<unknown>) => { setBusy(true); try { await fn(); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Group operation failed"); } finally { await state.refresh(); setBusy(false); } };
  const list = groups.filter(g => (view !== "Groups" || g.type === "Group") && (view !== "Channels" || g.type === "Channel") && (view !== "Forward Sources" || g.source) && (status === "All" || (status === "Active") === g.active) && `${g.name} ${g.username} ${g.chatId} ${g.userId}`.toLowerCase().includes(q.toLowerCase()));
  const all = list.length > 0 && list.every(g => selected.has(g.id));
  const toggle = (id: string) => setSelected(s => { const next = new Set(s); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const remove = async (ids: string[]) => { if (window.confirm(`Delete ${ids.length} group(s) / channel(s)?`)) { await deleteManagedGroups(ids); setSelected(new Set()); if (editingId && ids.includes(editingId)) { setEditingId(undefined); setDraft(blank()); } setNotice("Deleted from MongoDB"); } };
  const patch = (ids: string[], value: Partial<ManagedGroup>) => void attempt(() => patchManagedGroups(ids, value));
  const bulk = () => void attempt(async () => {
    const ids = groups.filter(g => selected.has(g.id)).map(g => g.id);
    if (!ids.length) return;
    if (action === "Delete") { await remove(ids); return; }
    if (action === "Enable" || action === "Disable") await patchManagedGroups(ids, { active: action === "Enable" });
    if (action === "Allow Forwarding" || action === "Block Forwarding") await patchManagedGroups(ids, { forwarding: action === "Allow Forwarding" });
    if (action === "Add Sources" || action === "Remove Sources") await patchManagedGroups(ids, { source: action === "Add Sources" });
    setSelected(new Set()); setNotice(`${action} saved for ${ids.length} records`);
  });
  const stats = [
    { label: "Total Groups", value: state.stats?.groups, Icon: Users, tone: "stat-blue" },
    { label: "Total Channels", value: state.stats?.channels, Icon: Megaphone, tone: "stat-green" },
    { label: "Total Linked", value: state.stats?.verified, Icon: Link2, tone: "stat-purple" },
    { label: "Total Members", value: state.stats?.members, Icon: Users, tone: "stat-gold" },
    { label: "Forward Sources", value: state.stats?.sources, Icon: Send, tone: "stat-pink" },
    { label: "Active", value: state.stats?.active, Icon: Link2, tone: "stat-blue" },
    { label: "Disabled", value: state.stats?.inactive, Icon: ShieldCheck, tone: "stat-red" },
  ];
  return <AdminShell>
    <header className="flex items-center gap-3 border-y border-primary py-4">
      <Users className="size-12 shrink-0 text-primary" /><div className="min-w-0"><h1 className="text-2xl font-extrabold italic">Groups & Channels Manager</h1><p className="text-xs text-muted-foreground">MongoDB groups · verified Telegram access</p></div>
      <Megaphone className="ml-auto hidden size-12 text-accent-foreground sm:block" />
    </header>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">{stats.map(s => <div key={s.label} className={`${s.tone} flex min-w-0 items-center gap-2 rounded-lg border p-3`}><s.Icon className="size-6 shrink-0" /><div className="min-w-0"><p className="text-xs">{s.label}</p><p className="break-words text-lg font-bold">{s.value?.toLocaleString("en-IN") ?? "—"}</p></div></div>)}</div>
    <nav className="flex flex-wrap gap-2" aria-label="Group management views">{views.map((v, i) => { const Icon = icons[i] ?? List; return <Button key={v} variant="outline" className={view === v ? "btn-glow" : "glass"} onClick={() => setView(v)}><Icon />{v}{v === "All" ? ` (${groups.length})` : ""}</Button>; })}<Button variant="outline" disabled={busy} onClick={() => void attempt(async () => { const result = await syncManagedGroups(selected.size ? [...selected] : list.map(g => g.id)); setNotice(`${result.changed} connections verified`); if (result.errors.length) throw new Error(result.errors.join("; ")); })}><RefreshCw />Refresh & Sync</Button></nav>
    {notice && <p role="status" className="border-l-2 border-success px-3 py-2 text-sm">{notice}</p>}
    {(error || state.error) && <p role="alert" className="break-words border-l-2 border-destructive px-3 py-2 text-sm">{error || state.error}</p>}
    <DialogDiscovery owner />
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2"><Button className="btn-glow" onClick={() => { setDraft(blank()); setEditingId(undefined); setGroupLimit(""); setActivity([]); setError(""); }}><Plus />Add Group / Channel</Button>
          <Button variant="outline" onClick={() => fileRef.current?.click()}><Upload />Import CSV</Button>
          <Button variant="outline" onClick={() => void attempt(async () => { const result = await fetchGroupCatalogue(true, true); const { managedGroup } = await import("@/lib/group-store"); downloadFile(new Blob([groupCsv(result.items.map(managedGroup))], { type: "text/csv;charset=utf-8" }), "groups-channels.csv"); })}><Download />Export CSV</Button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void attempt(async () => { const count = await importManagedGroups(await f.text()); setNotice(`${count} Telegram-verified records imported`); }); e.target.value = ""; }} />
        </div>
        <div className="flex flex-wrap gap-2"><label className="glass flex min-w-0 flex-1 items-center gap-2 rounded-md px-2"><Search className="size-4 shrink-0" /><input aria-label="Search groups and channels" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, username, chat or user ID…" className="min-w-0 w-full bg-transparent py-2 text-sm outline-hidden" /></label><select aria-label="Group status filter" className="rounded-md border border-border bg-input p-2 text-sm" value={status} onChange={e => setStatus(e.target.value)}>{["All", "Active", "Disabled"].map(s => <option key={s}>{s}</option>)}</select></div>
        <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[850px] text-left text-xs"><thead className="bg-accent"><tr><th className="p-3"><input type="checkbox" aria-label="Select all visible groups" checked={all} onChange={() => setSelected(all ? new Set() : new Set(list.map(g => g.id)))} /></th><th>Type</th><th>Name / Username</th><th>Members</th><th>Forwarding</th><th>Source</th><th>Priority</th><th>Delay</th><th>{view === "Auto-Join Settings" ? "Auto Join" : view === "Force Join" ? "Force Join" : "Status"}</th><th>Actions</th></tr></thead>
          <tbody>{list.map(g => <tr key={g.id} className="border-t border-border"><td className="p-3"><input type="checkbox" aria-label={`Select ${g.name}`} checked={selected.has(g.id)} onChange={() => toggle(g.id)} /></td><td><span className="flex items-center gap-1 text-accent-foreground">{g.type === "Group" ? <Users className="size-4" /> : <Send className="size-4" />}{g.type}</span></td><td className="max-w-44 py-3 pr-2"><p className="truncate font-semibold">{g.name}</p><p className="truncate text-muted-foreground">{g.username || g.chatId}</p><p className="text-muted-foreground">User {g.userId} · {g.connection}</p><p className="text-muted-foreground">Added {g.createdAt ? new Date(g.createdAt).toLocaleDateString() : "—"} · Sync {g.syncedAt ? new Date(g.syncedAt).toLocaleString() : "—"}</p>{g.lastError && <p className="text-destructive">{g.lastError}</p>}</td><td>{g.members?.toLocaleString("en-IN") ?? "Unavailable"}</td>
            <td><input type="checkbox" aria-label={`Forwarding ${g.name}`} checked={g.forwarding} disabled={busy} onChange={() => patch([g.id], { forwarding: !g.forwarding })} /></td><td><input type="checkbox" aria-label={`Source ${g.name}`} checked={g.source} disabled={busy} onChange={() => patch([g.id], { source: !g.source })} /></td>
            <td><input type="number" min={1} max={1000} aria-label={`Priority ${g.name}`} value={g.priority} className="w-14 rounded border border-border bg-input p-1" onChange={e => patch([g.id], { priority: Number(e.target.value) })} /></td><td><input type="number" min={0} max={86400} aria-label={`Delay ${g.name}`} value={g.delay} className="w-14 rounded border border-border bg-input p-1" onChange={e => patch([g.id], { delay: Number(e.target.value) })} /> s</td>
            <td>{view === "Auto-Join Settings" || view === "Force Join" ? <input type="checkbox" aria-label={`${view} ${g.name}`} checked={view === "Force Join" ? g.forceJoin : g.autoJoin} disabled title="Telegram bots cannot automatically join users to chats" /> : <Button size="sm" variant="ghost" aria-label={`${g.active ? "Disable" : "Enable"} ${g.name}`} className={g.active ? "text-success" : "text-destructive"} disabled={busy} onClick={() => patch([g.id], { active: !g.active })}>{g.active ? "Active" : "Disabled"}</Button>}</td>
            <td><div className="flex gap-1"><Button title="Edit" aria-label={`Edit ${g.name}`} size="icon" variant="ghost" onClick={() => { setDraft({ ...g }); setEditingId(g.id); setGroupLimit(""); setError(""); void attempt(async () => { const d = await apiFetch<{ activity: { action: string; createdAt: string }[] }>(`/api/admin/groups/${g.id}`); setActivity(d.activity.map(a => `${a.action} · ${new Date(a.createdAt).toLocaleString()}`)); }); }}><Pencil /></Button><Button title="Delete" aria-label={`Delete ${g.name}`} size="icon" variant="ghost" className="text-destructive" onClick={() => void attempt(() => remove([g.id]))}><Trash2 /></Button></div></td>
          </tr>)}</tbody></table>{!list.length && <p className="p-6 text-center text-muted-foreground">No groups or channels found</p>}</div>
        <div className="flex flex-wrap items-center gap-2 text-sm"><span>Bulk Actions ({groups.filter(g => selected.has(g.id)).length})</span><select aria-label="Bulk group action" className="rounded-md border border-border bg-input p-2" value={action} onChange={e => setAction(e.target.value)}>{["Disable", "Enable", "Allow Forwarding", "Block Forwarding", "Add Sources", "Remove Sources", "Delete"].map(a => <option key={a}>{a}</option>)}</select><Button disabled={!selected.size} onClick={bulk}>Apply</Button><span className="ml-auto text-xs text-muted-foreground">{list.length} records</span></div>
      </section>
      <form className="min-w-0 space-y-3 border-t border-primary pt-3" onSubmit={e => { e.preventDefault(); void attempt(async () => { await saveManagedGroup(draft, editingId); if (groupLimit !== "" && draft.userId) await apiFetch("/api/admin/groups/limits", { method: "POST", body: JSON.stringify({ user_id: draft.userId, limit: Number(groupLimit) }) }); setNotice(`${draft.name} saved to MongoDB`); setDraft(blank()); setEditingId(undefined); setGroupLimit(""); }); }}>
        <h2 className="flex items-center gap-2 text-lg font-bold"><Pencil />{editingId ? "Edit Group / Channel" : "Add Group / Channel"}</h2>
        <div className="grid grid-cols-2 gap-2">{(["Group", "Channel"] as const).map(t => <Button key={t} type="button" variant="outline" className={draft.type === t ? "btn-glow" : ""} onClick={() => setDraft({ ...draft, type: t })}>{t === "Group" ? <Users /> : <Send />}{t}</Button>)}</div>
        <label className="block text-xs">Telegram ID or @username *<input required className={fieldClass} disabled={!!editingId} value={draft.chatId} onChange={e => setDraft({ ...draft, chatId: e.target.value })} /></label>
        <label className="block text-xs">Display Name *<input required maxLength={100} className={fieldClass} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="block text-xs">Username / Telegram Link<input readOnly className={fieldClass} value={draft.username} /></label>
        <label className="block text-xs">Assigned Telegram User ID<input type="number" min={1} disabled={!!editingId} className={fieldClass} value={draft.userId ?? ""} onChange={e => setDraft({ ...draft, userId: e.target.value ? Number(e.target.value) : undefined })} /></label>
        {editingId && <label className="block text-xs">User Group Limit<input type="number" min={0} max={100000000} className={fieldClass} value={groupLimit} onChange={e => setGroupLimit(e.target.value)} /></label>}
        <label className="block text-xs">Members Count<input type="number" readOnly className={fieldClass} value={draft.members ?? ""} /></label>
        <div className="grid grid-cols-2 gap-3"><label className="text-xs">Forward Priority<input required type="number" min={1} max={1000} className={fieldClass} value={draft.priority} onChange={e => setDraft({ ...draft, priority: Number(e.target.value) })} /></label><label className="text-xs">Forward Delay (sec)<input required type="number" min={0} max={86400} className={fieldClass} value={draft.delay} onChange={e => setDraft({ ...draft, delay: Number(e.target.value) })} /></label></div>
        {([['active', 'Active / Enabled'], ['forwarding', 'Use for Forwarding'], ['source', 'Forward Source'], ['autoJoin', 'Auto Join'], ['forceJoin', 'Force Join']] as const).map(([key, label]) => <label key={key} className="flex items-center justify-between border-b border-border py-2 text-sm">{label}<input type="checkbox" disabled={key === "autoJoin" || key === "forceJoin"} checked={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked })} /></label>)}
        <Button type="submit" disabled={busy} className="btn-glow w-full"><Check />Save Group / Channel</Button>{editingId && <Button type="button" variant="outline" className="w-full" onClick={() => { setEditingId(undefined); setDraft(blank()); }}><X />Cancel Edit</Button>}
      {editingId && <div className="space-y-1 text-xs text-muted-foreground"><p>{draft.connection} · {draft.lastError ?? ""}</p>{activity.map((a, i) => <p key={i}>{a}</p>)}</div>}
      </form>
    </div>
  </AdminShell>;
}