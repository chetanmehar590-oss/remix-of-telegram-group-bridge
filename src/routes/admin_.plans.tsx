import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Crown, Layers, Ban, CheckCircle2, IndianRupee, Plus, Pencil, Copy, Trash2, Search, History, RefreshCw, CalendarX, Send, Users, User } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { errText, fmtLimit, fmtDate, type PlanDTO } from "@/lib/billing-client";
import { featureKeys, planInput, currencies, tiers, type PlanInput } from "@/lib/backend/billing";

export const Route = createFileRoute("/admin_/plans")({
  head: () => ({ meta: [
    { title: "Plans & Subscription Manager — Yonic Forward Pro Admin" },
    { name: "description", content: "Create, edit and control subscription plans, prices, limits and features." },
    { property: "og:title", content: "Plans & Subscription Manager — Yonic Forward Pro Admin" },
    { property: "og:description", content: "Create, edit and control subscription plans, prices, limits and features." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: PlansManager,
});

type View = "all" | "active" | "inactive" | "expired" | "history" | "renewals";
type Form = PlanInput & { _id?: string };
type Sub = { _id: string; telegramId: number; username: string | null; planCode: string; status: string; endsAt: string };
type Log = { _id: string; action: string; meta?: Record<string, unknown>; createdAt: string };
const blank = (): Form => ({ code: "", name: "", description: "", price: 0, currency: "INR", durationDays: 30, limits: { dailyMessages: 1000, monthlyMessages: 30000, accounts: 5, groups: 100, forwardingTasks: 10, scheduledTasks: 10 }, features: [], sortOrder: 0, badge: "", tier: "custom", active: true });
const inputC = "glass w-full rounded-lg px-2 py-1.5 text-sm";
const logText = (l: Log) => { const m = l.meta ?? {}; const c = String(m["code"] ?? ""); switch (l.action) {
  case "plan_update": return m["priceFrom"] !== m["priceTo"] ? `${c}: price ₹${m["priceFrom"]} → ₹${m["priceTo"]}` : `${c} edited`;
  case "plan_create": return `${c} created (₹${m["price"]})`; case "plan_delete": return `${c} deleted`;
  default: return `${l.action.replace(/_/g, " ")}${m["count"] !== undefined ? ` (${m["count"]})` : ""}`; } };

function PlansManager() {
  const qc = useQueryClient();
  const plansQ = useQuery({ queryKey: ["admin-plans"], queryFn: () => apiFetch<{ plans: PlanDTO[]; history: Log[] }>("/api/admin/plans/"), retry: false });
  const plans = plansQ.data?.plans ?? []; const hist = plansQ.data?.history ?? [];
  const [view, setView] = useState<View>("all"); const [q, setQ] = useState("");
  const subsQ = useQuery({ queryKey: ["admin-subs", view], queryFn: () => apiFetch<Sub[]>(`/api/admin/subscriptions?view=${view}`), enabled: view === "expired" || view === "renewals", retry: false });
  const [sel, setSel] = useState<string[]>([]); const [form, setForm] = useState<Form>(() => blank());
  const [editing, setEditing] = useState(false); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const list = plans.filter(p => (view !== "active" || p.active) && (view !== "inactive" || !p.active) && p.name.toLowerCase().includes(q.toLowerCase()));
  const num = (k: "price" | "durationDays" | "sortOrder") => ({ value: String(form[k]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [k]: Number(e.target.value) })) });
  const lim = (k: keyof PlanInput["limits"]) => ({ value: String(form.limits[k]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, limits: { ...f.limits, [k]: Number(e.target.value) } })) });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg("");
    try { await fn(); setMsg(ok); await qc.invalidateQueries({ queryKey: ["admin-plans"] }); await qc.invalidateQueries({ queryKey: ["public-plans"] }); return true; }
    catch (e) { setMsg(errText(e)); return false; } finally { setBusy(false); }
  };
  const save = async () => {
    const parsed = planInput.safeParse(form);
    if (!parsed.success) { setMsg(parsed.error.issues[0]?.message ?? "Invalid plan"); return; }
    const done = await run(() => apiFetch(form._id ? `/api/admin/plans/${form._id}` : "/api/admin/plans/", { method: form._id ? "PUT" : "POST", body: JSON.stringify(parsed.data) }), `${form.name} saved to the database — the Mini App Plans page picks it up within 15 seconds`);
    if (done) { setForm(blank()); setEditing(false); }
  };
  const toggle = (p: PlanDTO) => run(() => apiFetch("/api/admin/plans/", { method: "POST", body: JSON.stringify({ bulk: p.active ? "deactivate" : "activate", ids: [p._id] }) }), `${p.name} ${p.active ? "deactivated" : "activated"}`);
  const remove = (p: PlanDTO) => { if (window.confirm(`Delete ${p.name}? This cannot be undone.`)) void run(() => apiFetch(`/api/admin/plans/${p._id}`, { method: "DELETE" }), `${p.name} deleted`); };
  const duplicate = (p: PlanDTO) => run(() => apiFetch(`/api/admin/plans/${p._id}`, { method: "POST" }), `${p.name} duplicated (inactive copy)`);
  const bulk = (a: string) => {
    if (!sel.length) { setMsg("Select at least one plan"); return; }
    if (a === "del" && !window.confirm(`Delete ${sel.length} plan(s)?`)) return;
    void run(async () => { const r = await apiFetch<{ errors?: string[] }>("/api/admin/plans/", { method: "POST", body: JSON.stringify({ bulk: a === "on" ? "activate" : a === "off" ? "deactivate" : "delete", ids: sel }) }); if (r.errors?.length) throw new Error(r.errors.join(" · ")); }, "Bulk action done");
    setSel([]);
  };
  const stats = [
    { l: "Total Plans", v: plans.length, I: Layers, k: "stat-blue" }, { l: "Active Plans", v: plans.filter(p => p.active).length, I: CheckCircle2, k: "stat-green" },
    { l: "Inactive Plans", v: plans.filter(p => !p.active).length, I: Ban, k: "stat-red" }, { l: "Total Subscribers", v: plans.filter(p => p.price > 0).reduce((s, p) => s + p.subscribers, 0).toLocaleString("en-IN"), I: Crown, k: "stat-gold" },
    { l: "Total Plan Revenue", v: `₹${plans.reduce((s, p) => s + p.revenue, 0).toLocaleString("en-IN")}`, I: IndianRupee, k: "stat-pink" },
  ];
  const tabs: [View, string][] = [["all", `All Plans (${plans.length})`], ["active", "Active Plans"], ["inactive", "Inactive Plans"], ["expired", "Expired Users"], ["history", "Plan History"], ["renewals", "Renewals"]];
  return (
    <AdminShell>
      <section className="glass rounded-xl border-primary p-4"><h1 className="flex items-center gap-2 text-2xl font-extrabold italic"><Crown className="size-8 text-gold" fill="currentColor" />Plans & Subscription Manager</h1><p className="text-sm text-muted-foreground">Create, edit, delete and control all subscription plans, prices, limits and features. Saved in MongoDB · the Mini App reads the latest plans from the database.</p></section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{stats.map(s => <div key={s.l} className="glass flex items-center gap-3 rounded-xl p-3"><div className={`${s.k} grid size-11 shrink-0 place-items-center rounded-xl border`}><s.I className="size-5" /></div><div className="min-w-0"><p className="truncate text-xs">{s.l}</p><p className="truncate text-lg font-bold">{s.v}</p></div></div>)}</div>
      <nav className="flex flex-wrap gap-2">{tabs.map(([k, l]) => <button key={k} onClick={() => setView(k)} className={`rounded-lg px-3 py-2 text-sm ${view === k ? "btn-glow" : "glass"}`}>{l}</button>)}</nav>
      {plansQ.isError && <p role="alert" className="rounded-lg border border-destructive p-2 text-sm">NOT CONNECTED · {errText(plansQ.error)}</p>}
      {msg && <p role="status" className="rounded-lg border border-success p-2 text-sm">{msg}</p>}
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="glass min-w-0 rounded-xl p-3">
          {(view === "all" || view === "active" || view === "inactive") && <>
            <div className="mb-3 flex flex-wrap gap-2">
              <button className="btn-glow flex items-center gap-1 rounded-lg px-3 py-2 text-sm" onClick={() => { setForm(blank()); setEditing(false); }}><Plus className="size-4" />Create New Plan</button>
              <select aria-label="Bulk actions" className="glass rounded-lg px-2 text-sm" value="" onChange={e => bulk(e.target.value)}><option value="">Bulk Actions</option><option value="on">Activate selected</option><option value="off">Deactivate selected</option><option value="del">Delete selected</option></select>
              <label className="glass flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3"><Search className="size-4" /><input aria-label="Search plan" value={q} onChange={e => setQ(e.target.value)} placeholder="Search plan by name…" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-hidden" /></label>
            </div>
            <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
              <thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="p-2"><input type="checkbox" aria-label="Select all plans" checked={list.length > 0 && list.every(p => sel.includes(p._id))} onChange={e => setSel(e.target.checked ? list.map(p => p._id) : [])} /></th><th>Plan Name</th><th>Price</th><th>Validity</th><th>Limits (Per Day)</th><th>Users</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{list.map(p => <tr key={p._id} className="border-b border-border/60">
                <td className="p-2"><input type="checkbox" aria-label={`Select ${p.name}`} checked={sel.includes(p._id)} onChange={e => setSel(s => e.target.checked ? [...s, p._id] : s.filter(x => x !== p._id))} /></td>
                <td className="font-bold"><Crown className="mr-1 inline size-4 text-gold" />{p.name}{p.badge && <span className="ml-1 rounded-full bg-gold/30 px-1.5 text-[10px] text-gold">{p.badge}</span>}</td><td className="font-bold">{p.currency === "INR" ? "₹" : `${p.currency} `}{p.price.toLocaleString("en-IN")}</td><td>{p.durationDays} Days</td>
                <td className="text-xs"><p><Send className="mr-1 inline size-3" />{fmtLimit(p.limits.dailyMessages)} Forwards</p><p><Users className="mr-1 inline size-3" />{fmtLimit(p.limits.groups)} Groups</p><p><User className="mr-1 inline size-3" />{fmtLimit(p.limits.accounts)} Accounts</p></td>
                <td>{p.subscribers.toLocaleString("en-IN")}</td>
                <td><button disabled={busy} onClick={() => void toggle(p)} className={`rounded-full px-2 py-0.5 text-xs ${p.active ? "bg-success/30 text-success" : "bg-destructive/30 text-destructive"}`}>{p.active ? "Active" : "Inactive"}</button></td>
                <td><div className="flex gap-1"><button aria-label={`Edit ${p.name}`} className="glass rounded p-1.5" onClick={() => { const { subscribers, revenue, ...rest } = p; void subscribers; void revenue; setForm(rest); setEditing(true); }}><Pencil className="size-4" /></button><button aria-label={`Duplicate ${p.name}`} className="glass rounded p-1.5" disabled={busy} onClick={() => void duplicate(p)}><Copy className="size-4" /></button><button aria-label={`Delete ${p.name}`} className="rounded bg-destructive/40 p-1.5" disabled={busy} onClick={() => remove(p)}><Trash2 className="size-4" /></button></div></td>
              </tr>)}</tbody></table>{!list.length && <div className="p-3 text-sm text-muted-foreground"><p>No plans found</p>{!plansQ.data?.plans.length && <button type="button" className="mt-2 rounded-lg border border-primary px-3 py-1.5 font-semibold text-primary" onClick={() => void run(async () => { const r = await apiFetch<{ plansAdded?: string[] }>("/api/admin/db-init", { method: "POST" }); if (!r.plansAdded) throw new Error("Server did not add plans — redeploy the web service and try again"); }, "Free, Basic, Pro and Ultra plans added")}>Add default plans</button>}</div>}</div>
          </>}
          {view === "history" && <ul className="space-y-2 text-sm"><h2 className="flex items-center gap-2 font-bold"><History className="size-4" />Plan History</h2>{!hist.length && <li className="text-muted-foreground">No plan changes yet</li>}{hist.map(h => <li key={h._id} className="flex justify-between gap-2 border-b border-border py-1"><span>{logText(h)}</span><span className="text-xs text-muted-foreground">{fmtDate(h.createdAt)}</span></li>)}</ul>}
          {(view === "expired" || view === "renewals") && <div className="text-sm"><h2 className="mb-2 flex items-center gap-2 font-bold">{view === "expired" ? <><CalendarX className="size-4" />Expired Users</> : <><RefreshCw className="size-4" />Upcoming Renewals</>}</h2>
            {subsQ.isError && <p className="text-destructive">{errText(subsQ.error)}</p>}{subsQ.data && !subsQ.data.length && <p className="text-muted-foreground">{view === "expired" ? "No expired subscriptions" : "No renewals due in the next 14 days"}</p>}
            {(subsQ.data ?? []).map(x => <div key={x._id} className="grid grid-cols-3 border-b border-border py-2"><span>{x.username ? `@${x.username}` : x.telegramId}</span><span>{x.planCode}</span><span>{fmtDate(x.endsAt)}</span></div>)}
            <p className="mt-2 text-xs text-muted-foreground">Expired plans switch users back to Free automatically. Manage individual users in <Link to="/users" className="underline">Users Management</Link>.</p></div>}
        </section>
        <section className="glass space-y-2 rounded-xl p-3">
          <h2 className="flex items-center gap-2 text-lg font-bold"><Crown className="size-5 text-gold" />{editing ? "Edit Plan" : "Create Plan"}</h2>
          <div className="grid grid-cols-2 gap-2"><label className="text-xs">Plan Name *<input className={inputC} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></label><label className="text-xs">Plan Code *<input className={inputC} value={form.code} placeholder="pro" onChange={e => setForm(f => ({ ...f, code: e.target.value.toLowerCase() }))} /></label></div>
          <label className="block text-xs">Description<input className={inputC} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} /></label>
          <div className="grid grid-cols-3 gap-2"><label className="text-xs">Price *<input type="number" className={inputC} {...num("price")} /></label><label className="text-xs">Currency<select className={inputC} value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value as Form["currency"] }))}>{currencies.map(c => <option key={c}>{c}</option>)}</select></label><label className="text-xs">Duration (Days) *<input type="number" className={inputC} {...num("durationDays")} /></label></div>
          <div className="grid grid-cols-3 gap-2"><label className="text-xs">Forward Limit / day<input type="number" className={inputC} {...lim("dailyMessages")} /></label><label className="text-xs">Monthly Limit<input type="number" className={inputC} {...lim("monthlyMessages")} /></label><label className="text-xs">Group Limit<input type="number" className={inputC} {...lim("groups")} /></label></div>
          <div className="grid grid-cols-3 gap-2"><label className="text-xs">Account Limit<input type="number" className={inputC} {...lim("accounts")} /></label><label className="text-xs">Forward Tasks<input type="number" className={inputC} {...lim("forwardingTasks")} /></label><label className="text-xs">Scheduled Tasks<input type="number" className={inputC} {...lim("scheduledTasks")} /></label></div>
          <div className="grid grid-cols-3 gap-2"><label className="text-xs">Display Order<input type="number" className={inputC} {...num("sortOrder")} /></label><label className="text-xs">Badge<input className={inputC} value={form.badge} placeholder="Most Popular" onChange={e => setForm(f => ({ ...f, badge: e.target.value }))} /></label><label className="text-xs">Type<select className={inputC} value={form.tier} onChange={e => setForm(f => ({ ...f, tier: e.target.value as Form["tier"] }))}>{tiers.map(t => <option key={t}>{t}</option>)}</select></label></div>
          <p className="text-[10px] text-muted-foreground">Use 100000000 for unlimited.</p>
          <p className="pt-1 text-sm font-bold">Plan Features</p>
          {featureKeys.map(f => <label key={f} className="glass flex items-center justify-between rounded-lg px-3 py-2 text-sm">{f}<input type="checkbox" checked={form.features.includes(f)} onChange={e => setForm(p => ({ ...p, features: e.target.checked ? [...p.features, f] : p.features.filter(x => x !== f) }))} /></label>)}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={e => setForm(f => ({ ...f, active: e.target.checked }))} />Plan active</label>
          <div className="grid grid-cols-2 gap-2 pt-1"><button className="btn-glow rounded-lg py-2 font-bold disabled:opacity-60" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save Plan"}</button><button className="glass rounded-lg py-2" onClick={() => { setForm(blank()); setEditing(false); }}>Cancel</button></div>
        </section>
      </div>
    </AdminShell>
  );
}
