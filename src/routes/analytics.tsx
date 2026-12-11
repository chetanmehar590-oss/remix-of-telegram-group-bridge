import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { useForwardingApi } from "@/lib/forwarding-client";
import { useRef, useState } from "react";
import { Menu, Crown, Bell, TrendingUp, BarChart3, ScrollText, CheckSquare, AlertCircle, FileText, Send, CheckCircle2, XCircle, Zap, Clock, Layers, Gauge, History, ArrowRight, Download, PieChart, Users, ChevronLeft, ChevronRight, Check } from "lucide-react";

import { AppMenu } from "@/components/AppMenu";

export const Route = createFileRoute("/analytics")({
  head: () => ({
    meta: [
      { title: "Live Analytics & Reports — Yonic Forward Pro" },
      { name: "description", content: "Forwarding analytics, history, failed groups and CSV reports." },
      { property: "og:title", content: "Live Analytics & Reports — Yonic Forward Pro" },
      { property: "og:description", content: "Forwarding analytics, history, failed groups and CSV reports." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AnalyticsPage,
});

const TABS = [{ k: "Analytics", I: BarChart3 }, { k: "History", I: ScrollText }, { k: "Reports", I: CheckSquare }, { k: "Logs", I: AlertCircle }, { k: "Export", I: FileText }];

function download(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function AnalyticsPage() {
  const hydrated = useHydrated();
  const api = useForwardingApi();
  const data = hydrated ? api.query.data : undefined;
  const tasks = hydrated ? api.tasks : [];
  const CHART = data?.report.daily.map(r => ({ d: r.day, v: r.sent })) ?? [];
  const HISTORY = tasks.map(t => ({ m: t.name, g: t.targetIds.length, a: t.accountId ? 1 : 0, s: t.sent, dl: t.sent, f: t.failed, t: t.createdAt ? new Date(t.createdAt).toLocaleString() : '—', status: t.status }));
  const FAILED = tasks.filter(t => t.failed || t.unknown || t.error).map(t => ({ g: t.name, r: t.error || `${t.failed} failed, ${t.unknown} uncertain` }));
  const REPORTS = [
    { k: "Forwarding Report (CSV)", file: "forwarding-report.csv", rows: () => [["Task", "Groups", "Accounts", "Acknowledged", "Delivered", "Failed", "Created", "Status"], ...HISTORY.map(h => [h.m, h.g, h.a, h.s, h.dl, h.f, h.t, h.status])] },
    { k: "Failed Groups Report (CSV)", file: "failed-groups.csv", rows: () => [["Task", "Error"], ...FAILED.map(f => [f.g, f.r])] },
    { k: "Account Usage Report", file: "account-usage.csv", rows: () => [["Account ID", "Acknowledged"], ...(data?.report.accounts ?? []).map(a => [a.id, a.sent])] },
    { k: "Group Wise Report", file: "group-wise.csv", rows: () => [["Group ID", "Acknowledged"], ...(data?.report.groups ?? []).map(g => [g.id, g.sent])] },
  ];
  const sent = data?.stats['sent'] ?? 0, failed = data?.stats['failed'] ?? 0, unknown = data?.stats['unknown'] ?? 0;
  const rate = sent + failed + unknown ? `${(sent / (sent + failed + unknown) * 100).toFixed(1)}%` : '—';
  const value = (n: number) => data ? n.toLocaleString() : '—';
  const panels = useRef<Record<string, HTMLElement | null>>({});
  const [tab, setTab] = useState("Analytics");
  const [picked, setPicked] = useState<Set<string>>(new Set(REPORTS.map((r) => r.k)));
  const max = Math.max(1, ...CHART.map(c => c.v));

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <Crown className="size-6 text-gold" fill="currentColor" />
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">Yonic Forward Pro</p><p className="text-xs text-muted-foreground">Mini App</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-3 py-1 text-sm font-bold"><Crown className="size-4 text-gold" /> {data ? "Account" : "—"}</span>
          <Bell className="size-5" />
        </header>

        <div className="flex items-center justify-center gap-3">
          <TrendingUp className="size-12 shrink-0 text-primary" />
          <div><h1 className="text-xl font-black italic">Live Analytics & Reports</h1><p className="text-xs text-accent-foreground">Real-Time Forwarding, Delivery & History</p></div>
        </div>

        <nav className="grid grid-cols-5 gap-1.5">
          {TABS.map(({ k, I }) => <button key={k} onClick={() => { setTab(k); if(k !== "Logs") panels.current[k]?.scrollIntoView({ block: "start", behavior: "smooth" }); }} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[11px] ${tab === k ? "btn-glow" : "glass"}`}><I className="size-4" />{k}</button>)}
        </nav>

        <p role={api.query.error ? 'alert' : 'status'} className="text-xs text-muted-foreground">{api.query.error?.message ?? (data ? 'Your own recorded forwarding activity. Delivered means Telegram acknowledged; recipient reads and live speed are not measured.' : 'Loading your forwarding records…')}</p>
        <section className="grid grid-cols-4 gap-2">
          {[{ v: value(sent), l: "Total Sent", I: Send, c: "stat-purple" }, { v: value(sent), l: "Acknowledged", I: CheckCircle2, c: "stat-green" }, { v: value(failed), l: "Failed", I: XCircle, c: "stat-red" }, { v: "Not measured", l: "Current Speed", I: Zap, c: "stat-purple" }].map(({ v, l, I, c }) => (
            <div key={l} className={`${c} flex items-center gap-1.5 rounded-xl border p-2`}><I className="size-5 shrink-0" /><div className="min-w-0"><p className="truncate text-xs font-bold">{v}</p><p className="truncate text-[9px] text-muted-foreground">{l}</p></div></div>
          ))}
        </section>

        <div className="grid grid-cols-2 gap-2">
          <section ref={el => { panels.current["Analytics"] = el; }} className="glass rounded-2xl p-2.5">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><BarChart3 className="size-4" /> Forwarding Overview</p>
            <div className="flex h-32 items-end gap-1 border-b border-l border-border px-1">
              {CHART.map((c) => <div key={c.d} title={`${c.d}: ${c.v} acknowledged`} className="flex-1 rounded-t bg-linear-to-t from-accent-foreground to-success" style={{ height: `${(c.v / max) * 100}%` }} />)}
            </div>
            <div className="mt-1 flex gap-1 px-1">{CHART.map((c) => <span key={c.d} className="flex-1 text-center text-[7px] text-muted-foreground">{c.d.slice(5)}</span>)}</div>
          </section>
          <section className="glass space-y-1.5 rounded-2xl p-2.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold"><span className="size-2.5 rounded-full bg-success" /> Live Forwarding</p>
            <div className="mx-auto grid size-20 place-items-center rounded-full border-4 border-success text-center"><span className="text-sm font-bold leading-tight">{rate}<br /><span className="text-[9px] font-normal">Success</span></span></div>
            {[{ I: Send, l: "Status", v: data ? (data.health.some(h => h.alive) ? 'Worker active' : 'Worker not verified') : 'Not verified' }, { I: Clock, l: "Elapsed", v: 'Not measured' }, { I: Layers, l: "Sent", v: value(sent) }, { I: CheckCircle2, l: "Delivered", v: value(sent) }, { I: XCircle, l: "Failed", v: value(failed) }, { I: Gauge, l: "Uncertain", v: value(unknown) }].map(({ I, l, v }) => (
              <p key={l} className="flex items-center gap-1.5 text-[10px]"><I className="size-3.5" /><span className="w-14 text-muted-foreground">{l}:</span>{v}</p>
            ))}
          </section>
        </div>

        {tab === 'Logs' && <section className="glass rounded-2xl p-3"><h2 className="font-semibold">Forwarding Logs</h2>{api.logs.map(l => <p key={l.id} className="break-words text-xs">{l.time} · {l.event}</p>)}{!api.logs.length && <p className="text-xs">{data ? 'No recorded logs' : 'Logs not verified'}</p>}</section>}
        <section ref={el => { panels.current["History"] = el; }} className="glass overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between p-3"><p className="flex items-center gap-2 font-semibold"><History className="size-5" /> Recent Forwarding History</p><button onClick={() => setTab("History")} className="flex items-center gap-1 text-xs">View All <ArrowRight className="size-3" /></button></div>
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead className="text-muted-foreground"><tr className="border-y border-border"><th className="p-1">#</th><th className="text-left">Message</th><th>Groups</th><th>Acc.</th><th>Sent</th><th>Deliv.</th><th>Failed</th><th>Time</th><th>Status</th></tr></thead>
              <tbody>{HISTORY.map((h, i) => (
                <tr key={i} className="border-b border-border text-center last:border-0">
                  <td className="p-1">{i + 1}</td><td className="max-w-24 truncate text-left">{h.m}</td><td>{h.g.toLocaleString()}</td><td>{h.a}</td><td>{h.s.toLocaleString()}</td><td>{h.dl.toLocaleString()}</td>
                  <td className={h.f ? "text-destructive" : "text-success"}>{h.f}</td><td className="whitespace-nowrap">{h.t}</td>
                  <td><span className="rounded-full bg-success/80 px-1.5 text-[9px]">{h.status}</span></td>
                </tr>
              ))}{!HISTORY.length && <tr><td colSpan={9} className="p-3">{data ? "No forwarding tasks" : "History not verified"}</td></tr>}</tbody>
            </table>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-2">
          <section ref={el => { panels.current["Reports"] = el; panels.current["Export"] = el; }} className="glass space-y-1.5 rounded-2xl p-2.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold"><FileText className="size-4" /> Reports & Export</p>
            {REPORTS.map((r) => (
              <div key={r.k} className="flex items-center gap-1.5 rounded-lg border border-border p-1.5">
                <button aria-label={`Pick ${r.k}`} onClick={() => { const s = new Set(picked); s.has(r.k) ? s.delete(r.k) : s.add(r.k); setPicked(s); }} className={`grid size-4 shrink-0 place-items-center rounded ${picked.has(r.k) ? "bg-success" : "border border-muted-foreground"}`}>{picked.has(r.k) && <Check className="size-3" />}</button>
                <span className="min-w-0 flex-1 truncate text-[10px]">{r.k}</span>
                <button aria-label={`Download ${r.k}`} disabled={!data} onClick={() => download(r.file, r.rows())}><Download className="size-4" /></button>
              </div>
            ))}
            <button disabled={!data || !picked.size} onClick={() => download("forwarding-reports.csv", REPORTS.filter(r => picked.has(r.k)).flatMap(r => [[r.k], ...r.rows(), []]))} className="btn-glow flex w-full items-center justify-center gap-1 rounded-full py-2 text-xs"><Download className="size-4" /> Export All Reports</button>
          </section>
          <section className="glass space-y-1.5 rounded-2xl p-2.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold"><PieChart className="size-4" /> Detailed Insights</p>
            <div className="grid grid-cols-2 gap-1.5">
              {[{ v: value(data?.report.groups.length ?? 0), l: "Groups with activity", I: Users, c: "stat-purple" }, { v: value(data?.report.accounts.length ?? 0), l: "Accounts with activity", I: Layers, c: "stat-blue" }, { v: value(tasks.length), l: "Total Tasks", I: Send, c: "stat-gold" }, { v: rate, l: "Acknowledged Rate", I: Clock, c: "stat-green" }].map(({ v, l, I, c }) => (
                <div key={l} className={`${c} rounded-xl border p-2`}><I className="size-5" /><p className="text-sm font-bold">{v}</p><p className="text-[9px] text-muted-foreground">{l}</p></div>
              ))}
            </div>
            <p className="pt-1 text-[10px] font-semibold">Failed / Uncertain Tasks</p>
            {FAILED.map((f) => <p key={f.g} className="flex justify-between text-[9px]"><span className="truncate">{f.g}</span><span className="text-destructive">{f.r}</span></p>)}
          </section>
        </div>

      </div>
    </main>
  );
}
