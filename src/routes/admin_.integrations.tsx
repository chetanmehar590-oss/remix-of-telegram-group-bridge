import { createFileRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Link2, KeyRound, Webhook as WebhookIcon, Plus, Trash2, Pencil, Activity, AlertTriangle, Smartphone } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { categories, initialIntegrations, saveIntegration, saveWebhook, type Integration, type Webhook } from "@/lib/integrations-demo";

export const Route = createFileRoute("/admin_/integrations")({ head: () => ({ meta: [
  { title: "API & Integrations Manager — Yonic Forward Pro Admin" }, { name: "description", content: "Owner preview of APIs, payment gateways, webhooks and external service settings." },
  { property: "og:title", content: "API & Integrations Manager — Yonic Forward Pro Admin" }, { property: "og:description", content: "Manage APIs, gateways and webhooks." },
  { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
] }), component: IntegrationsPage });

const Box = ({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) => <section className="glass min-w-0 rounded-xl p-3"><h2 className="mb-2 flex items-center gap-2 font-bold">{icon}{title}</h2>{children}</section>;
const field = "w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm outline-hidden focus:border-primary";
const errMsg = (e: unknown) => { const m = e instanceof Error ? e.message : "Invalid"; try { const j = JSON.parse(m); return j[0]?.message ?? m; } catch { return m; } };

function IntegrationsPage() {
  const [items, setItems] = useState(initialIntegrations); const [cat, setCat] = useState<string>("All");
  const [edit, setEdit] = useState<Integration | null>(null);
  const [hooks, setHooks] = useState<Webhook[]>([{ id: "w1", name: "Payment updates", url: "https://telegram-group-bridge.lovable.app/api/public/payments", event: "payment.updated" }]);
  const [hook, setHook] = useState<Webhook | null>(null);
  const [miniUrl, setMiniUrl] = useState("https://telegram-group-bridge.lovable.app");
  const [log, setLog] = useState<string[]>([]); const [notice, setNotice] = useState("");
  const note = (m: string) => { setNotice(m); setLog(l => [`${new Date().toLocaleTimeString()} — ${m}`, ...l].slice(0, 20)); };
  const shown = items.filter(i => cat === "All" || i.category === cat);
  const test = (i: Integration) => note(`${i.name}: test not run — ${i.keySet ? "server connection" : "API key"} not connected yet`);

  return (
    <AdminShell>
      <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4"><Link2 className="size-14 shrink-0 text-primary" /><div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold italic">API & Integrations Manager</h1><p className="text-sm text-muted-foreground">Control APIs, payment gateways and external services without changing code.</p></div></section>
      <p className="flex items-start gap-2 rounded-lg border border-gold/60 p-2 text-xs text-gold"><AlertTriangle className="size-4 shrink-0" />API keys are never typed or shown on this page. Once the secure backend is connected, keys will be saved in protected server settings. Changes here are sample-only and reset on refresh.</p>
      {notice && <p role="status" className="rounded-lg border border-primary p-2 text-sm">{notice}</p>}

      <Box title="APIs & Gateways" icon={<KeyRound className="size-5" />}>
        <div className="mb-2 flex flex-wrap gap-1.5">{["All", ...categories].map(c => <button key={c} onClick={() => setCat(c)} className={`rounded-md px-2.5 py-1 text-xs ${cat === c ? "btn-glow" : "glass"}`}>{c}</button>)}
          <button onClick={() => setEdit({ id: `custom${Date.now()}`, name: "", category: "Payments", baseUrl: "https://", enabled: false, dailyLimit: 1000, used: 0, keySet: false })} className="btn-glow ml-auto flex items-center gap-1 rounded-md px-3 py-1 text-xs"><Plus className="size-3" />Add API / Custom Gateway</button></div>
        {edit && <div className="mb-3 grid gap-2 rounded-lg border border-primary p-2 text-sm sm:grid-cols-2">
          <label>Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} className={field} /></label>
          <label>Category<select value={edit.category} onChange={e => setEdit({ ...edit, category: e.target.value as Integration["category"] })} className={field}>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
          <label>API URL<input value={edit.baseUrl} onChange={e => setEdit({ ...edit, baseUrl: e.target.value })} className={field} /></label>
          <label>Daily limit<input type="number" value={edit.dailyLimit} onChange={e => setEdit({ ...edit, dailyLimit: Number(e.target.value) })} className={field} /></label>
          <label className="sm:col-span-2">API key<input disabled placeholder="Added securely after backend is connected" className={`${field} opacity-50`} /></label>
          <div className="flex gap-2 sm:col-span-2"><button onClick={() => { try { setItems(saveIntegration(items, edit)); note(`${edit.name} updated on this page only — not stored on the server, lost on reload`); setEdit(null); } catch (e) { setNotice(errMsg(e)); } }} className="btn-glow rounded-md px-3 py-1.5">Save</button><button onClick={() => setEdit(null)} className="glass rounded-md px-3 py-1.5">Cancel</button></div>
        </div>}
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{shown.map(i => <div key={i.id} className="glass min-w-0 rounded-lg p-2.5 text-sm">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"><b className="truncate">{i.name}</b><input type="checkbox" role="switch" aria-label={`Enable ${i.name}`} checked={i.enabled} onChange={e => { setItems(items.map(x => x.id === i.id ? { ...x, enabled: e.target.checked } : x)); note(`${i.name} ${e.target.checked ? "enabled" : "disabled"} on this page only — not stored on the server`); }} className="size-4 accent-primary" /></div>
          <p className="truncate text-xs text-muted-foreground">{i.category} · {i.baseUrl}</p>
          <p className="text-xs">Key: <span className="text-destructive">not added</span> · Usage {i.used}/{i.dailyLimit.toLocaleString()} per day</p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs"><button onClick={() => test(i)} className="glass rounded px-2 py-1">Test</button><button onClick={() => test(i)} className="glass rounded px-2 py-1">Validate Key</button><button disabled className="rounded border border-border px-2 py-1 opacity-50">Regenerate</button><button aria-label={`Edit ${i.name}`} onClick={() => setEdit(i)} className="glass rounded px-2 py-1"><Pencil className="size-3" /></button><button aria-label={`Delete ${i.name}`} onClick={() => { setItems(items.filter(x => x.id !== i.id)); note(`${i.name} deleted`); }} className="glass rounded px-2 py-1"><Trash2 className="size-3 text-destructive" /></button></div>
        </div>)}</div>
      </Box>

      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <Box title="Webhooks" icon={<WebhookIcon className="size-5" />}>
          <button onClick={() => setHook({ id: `w${Date.now()}`, name: "", url: "https://", event: "" })} className="btn-glow mb-2 flex items-center gap-1 rounded-md px-3 py-1.5 text-sm"><Plus className="size-4" />Add Webhook</button>
          {hook && <div className="mb-2 grid gap-2 text-sm"><input aria-label="Webhook name" placeholder="Name" value={hook.name} onChange={e => setHook({ ...hook, name: e.target.value })} className={field} /><input aria-label="Webhook URL" value={hook.url} onChange={e => setHook({ ...hook, url: e.target.value })} className={field} /><input aria-label="Webhook event" placeholder="Event, e.g. payment.updated" value={hook.event} onChange={e => setHook({ ...hook, event: e.target.value })} className={field} />
            <div className="flex gap-2"><button onClick={() => { try { setHooks(saveWebhook(hooks, hook)); note(`Webhook ${hook.name} updated on this page only — not stored on the server, lost on reload`); setHook(null); } catch (e) { setNotice(errMsg(e)); } }} className="btn-glow rounded-md px-3 py-1.5">Save Webhook</button><button onClick={() => setHook(null)} className="glass rounded-md px-3 py-1.5">Cancel</button></div></div>}
          <ul className="space-y-1 text-sm">{hooks.map(w => <li key={w.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-b border-border py-1"><span className="min-w-0"><b>{w.name}</b> · {w.event}<span className="block truncate text-xs text-muted-foreground">{w.url}</span></span><span className="flex gap-2"><button aria-label={`Edit webhook ${w.name}`} onClick={() => setHook(w)}><Pencil className="size-4" /></button><button aria-label={`Delete webhook ${w.name}`} onClick={() => { setHooks(hooks.filter(x => x.id !== w.id)); note(`Webhook ${w.name} deleted`); }}><Trash2 className="size-4 text-destructive" /></button></span></li>)}</ul>
        </Box>
        <Box title="Mini App URL" icon={<Smartphone className="size-5" />}>
          <input aria-label="Mini App URL" value={miniUrl} onChange={e => setMiniUrl(e.target.value)} className={field} />
          <button onClick={() => note(miniUrl.startsWith("https://") ? "Mini App URL updated on this page only — set it in BotFather; not stored on the server" : "Mini App URL must start with https://")} className="btn-glow mt-2 w-full rounded-md p-2 text-sm">Save URL</button>
          <p className="mt-2 text-xs text-muted-foreground">Will be set on your bot (@AdsFarming_bot) once Telegram is connected.</p>
        </Box>
        <Box title="API Activity Logs" icon={<Activity className="size-5" />}>
          <ul className="max-h-52 space-y-1 overflow-y-auto text-xs">{log.map((l, i) => <li key={i} className="border-b border-border py-1">{l}</li>)}{!log.length && <li className="text-muted-foreground">No activity yet</li>}</ul>
        </Box>
      </div>
    </AdminShell>
  );
}
