import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Wallet, ArrowDown, ArrowUp, RefreshCw, CheckCircle2, XCircle, Search, Download, Plus, Trash2, Pencil, Check, X, SlidersHorizontal, CreditCard, BarChart3, List } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { errText, fmtDate, newKey, type GatewayDTO, type WithdrawalRules } from "@/lib/billing-client";
import { gatewayInput, withdrawalMethods, withdrawalRulesSchema, type GatewayInput } from "@/lib/backend/billing";
import { downloadFile } from "@/lib/admin-demo";

export const Route = createFileRoute("/admin_/wallet")({
  head: () => ({ meta: [
    { title: "Wallet & Payments Manager — Yonic Forward Pro Admin" },
    { name: "description", content: "Manage user wallets, deposits, gateways and payment reports." },
    { property: "og:title", content: "Wallet & Payments Manager — Yonic Forward Pro Admin" },
    { property: "og:description", content: "Manage user wallets, deposits, gateways and payment reports." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: WalletManager,
});

type View = "Transactions" | "Deposits" | "Requests" | "Withdrawals" | "Manual Adjust" | "Gateways" | "Reports";
type Row = { id: string; kind: "payment" | "withdrawal" | "ledger"; telegramId: number; user: string; type: string; amount: number; gateway: string; status: string; date: string; note: string | null };
type Agg = { n: number; amount: number };
type Overview = { rows: Row[]; wallets: { telegramId: number; username: string | null; balance: number; held: number }[];
  stats: { totalBalance: number; totalHeld: number; deposits: Agg; pendingPayments: Agg; failedPayments: Agg; withdrawals: Agg; pendingWithdrawals: Agg } };
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const badgeFor = (s: string) => s === "success" || s === "completed" ? "bg-success/30 text-success" : s === "pending" || s === "processing" ? "bg-gold/30 text-gold" : "bg-destructive/30 text-destructive";
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const inputC = "glass w-full rounded-lg px-2 py-1.5 text-sm";
const csv = (rows: Row[]) => { const cell = (v: unknown) => { let t = String(v ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
  return ["ID,User,Telegram ID,Type,Amount,Gateway,Status,Date,Note", ...rows.map(r => [r.id, r.user, r.telegramId, r.type, r.amount, r.gateway, r.status, fmtDate(r.date), r.note].map(cell).join(","))].join("\n"); };
const blankGw = (): GatewayInput => ({ key: "", name: "", detail: "", enabled: false, verification: "manual", inrPerUnit: 1, minAmount: 10, maxAmount: 100000, sortOrder: 10 });

function WalletManager() {
  const qc = useQueryClient();
  const [view, setView] = useState<View>("Transactions"); const [q, setQ] = useState(""); const [st, setSt] = useState("All");
  const ovQ = useQuery({ queryKey: ["admin-wallet", q, st], queryFn: () => apiFetch<Overview>(`/api/admin/wallet/?${new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(st !== "All" ? { status: st.toLowerCase() } : {}) })}`), retry: false, refetchInterval: 15000 });
  const gwQ = useQuery({ queryKey: ["admin-gateways"], queryFn: () => apiFetch<GatewayDTO[]>("/api/admin/gateways/"), retry: false });
  const rulesQ = useQuery({ queryKey: ["admin-wd-rules"], queryFn: () => apiFetch<WithdrawalRules>("/api/admin/withdrawal-rules"), retry: false });
  const rows = ovQ.data?.rows ?? []; const wallets = ovQ.data?.wallets ?? []; const S = ovQ.data?.stats;
  const [user, setUser] = useState(""); const [amt, setAmt] = useState(""); const [deduct, setDeduct] = useState(false); const [reason, setReason] = useState("Manual adjustment");
  const [gw, setGw] = useState<GatewayInput>(blankGw); const [rules, setRules] = useState<WithdrawalRules | null>(null); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg("");
    try { await fn(); setMsg(ok); await Promise.all(["admin-wallet", "admin-gateways", "admin-wd-rules"].map(k => qc.invalidateQueries({ queryKey: [k] }))); return true; }
    catch (e) { setMsg(errText(e)); return false; } finally { setBusy(false); }
  };
  const list = rows.filter(t => (view !== "Deposits" || t.kind === "payment") && (view !== "Requests" || (t.kind === "payment" && t.status === "pending")) && (view !== "Withdrawals" || t.kind === "withdrawal"));
  const pendingN = rows.filter(t => t.kind === "payment" && t.status === "pending").length;
  const wdPendingN = rows.filter(t => t.kind === "withdrawal" && (t.status === "pending" || t.status === "processing")).length;
  const sel = wallets.find(x => String(x.telegramId) === user.trim());
  const update = () => { const tg = Number(user); const a = Number(amt);
    if (!Number.isInteger(tg) || tg <= 0) return setMsg("Enter the user's Telegram ID"); if (!(a > 0)) return setMsg("Amount must be more than 0");
    void run(() => apiFetch("/api/admin/wallet/adjust", { method: "POST", body: JSON.stringify({ telegramId: tg, amount: deduct ? -a : a, reason: reason.trim() || "Manual adjustment", idempotencyKey: newKey() }) }), `${tg} balance ${deduct ? "deducted" : "added"} — saved and logged; their Mini App wallet updates within 15 seconds`).then(ok => ok && setAmt("")); };
  const decide = (id: string, ok: boolean) => run(() => apiFetch(`/api/admin/payments/${id}`, { method: "POST", body: JSON.stringify({ action: ok ? "approve" : "reject" }) }), `${id} ${ok ? "verified — wallet credited once" : "rejected"}`);
  const wd = (id: string, action: "approve" | "reject" | "complete") => {
    let payoutRef: string | undefined;
    if (action === "complete") { const r = window.prompt("Payout reference (UTR / transaction hash) after you paid the user:"); if (!r) return; payoutRef = r; }
    if (action === "reject" && !window.confirm("Reject this withdrawal and return the held amount to the user?")) return;
    void run(() => apiFetch(`/api/admin/withdrawals/${id}`, { method: "POST", body: JSON.stringify({ action, ...(payoutRef ? { payoutRef } : {}) }) }), `Withdrawal ${action === "approve" ? "approved — now processing" : action === "complete" ? "marked completed" : "rejected — amount returned"}`);
  };
  const saveGw = (g: GatewayInput, ok = "Gateway saved") => { const key = g.key || g.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
    const v = gatewayInput.safeParse({ ...g, key }); if (!v.success) return setMsg(v.error.issues[0]?.message ?? "Invalid gateway");
    void run(() => apiFetch("/api/admin/gateways/", { method: "POST", body: JSON.stringify(v.data) }), ok).then(done => done && setGw(blankGw())); };
  const toggleGw = (g: GatewayDTO) => { const { connected, status, ...cfg } = g; void connected; void status; saveGw({ ...cfg, enabled: !g.enabled }, `${g.name} turned ${g.enabled ? "OFF" : "ON"}`); };
  const deleteGw = (g: GatewayDTO) => { if (window.confirm(`Delete ${g.name}?`)) void run(() => apiFetch(`/api/admin/gateways/${g.key}`, { method: "DELETE" }), `${g.name} deleted`); };
  const r = rules ?? rulesQ.data ?? null;
  const saveRules = () => { if (!r) return; const v = withdrawalRulesSchema.safeParse(r); if (!v.success) return setMsg(v.error.issues[0]?.message ?? "Invalid rules");
    void run(() => apiFetch("/api/admin/withdrawal-rules", { method: "PUT", body: JSON.stringify(v.data) }), "Withdrawal rules saved — applied to new requests immediately").then(ok => ok && setRules(null)); };
  const stats = [
    { l: "Total Wallet Balance", v: S ? `${inr(S.totalBalance)}${S.totalHeld ? ` (+${inr(S.totalHeld)} held)` : ""}` : "—", I: Wallet, k: "stat-blue" }, { l: "Total Deposits", v: S ? inr(S.deposits.amount) : "—", I: ArrowDown, k: "stat-green" },
    { l: "Pending Requests", v: S ? `${inr(S.pendingPayments.amount)} (${S.pendingPayments.n})` : "—", I: RefreshCw, k: "stat-gold" },
    { l: "Total Withdrawals", v: S ? `${inr(S.withdrawals.amount)} · ${S.pendingWithdrawals.n} pending` : "—", I: ArrowUp, k: "stat-purple" }, { l: "Successful / Failed", v: S ? `${S.deposits.n} / ${S.failedPayments.n}` : "—", I: CheckCircle2, k: "stat-red" },
  ];
  const tabs: [View, typeof List][] = [["Transactions", List], ["Deposits", ArrowDown], ["Requests", RefreshCw], ["Withdrawals", ArrowUp], ["Manual Adjust", SlidersHorizontal], ["Gateways", CreditCard], ["Reports", BarChart3]];
  const byGw = Object.entries(rows.filter(t => t.kind === "payment" && t.status === "success").reduce<Record<string, number>>((m, t) => ({ ...m, [t.gateway]: (m[t.gateway] ?? 0) + t.amount }), {}));
  return (
    <AdminShell>
      <section className="glass rounded-xl border-primary p-4"><h1 className="flex items-center gap-2 text-2xl font-extrabold italic"><Wallet className="size-8 text-gold" />Wallet & Payments Manager</h1><p className="text-sm text-muted-foreground">Manage user wallets, deposits, gateways and payment settings. Live MongoDB data · balances change only through verified payments, Owner approvals and logged adjustments.</p></section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{stats.map(s => <div key={s.l} className="glass flex items-center gap-3 rounded-xl p-3"><div className={`${s.k} grid size-11 shrink-0 place-items-center rounded-xl border`}><s.I className="size-5" /></div><div className="min-w-0"><p className="truncate text-xs">{s.l}</p><p className="truncate text-lg font-bold">{s.v}</p></div></div>)}</div>
      <nav className="flex flex-wrap gap-2">{tabs.map(([k, I]) => <button key={k} onClick={() => setView(k)} className={`flex items-center gap-1 rounded-lg px-3 py-2 text-sm ${view === k ? "btn-glow" : "glass"}`}><I className="size-4" />{k}{k === "Requests" ? ` (${pendingN})` : k === "Withdrawals" ? ` (${wdPendingN})` : ""}</button>)}</nav>
      {ovQ.isError && <p role="alert" className="rounded-lg border border-destructive p-2 text-sm">NOT CONNECTED · {errText(ovQ.error)}</p>}
      {msg && <p role="status" className="rounded-lg border border-success p-2 text-sm">{msg}</p>}
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="glass min-w-0 rounded-xl p-3">
          {(view === "Transactions" || view === "Deposits" || view === "Requests" || view === "Withdrawals") && <>
            <div className="mb-3 flex flex-wrap gap-2">
              <label className="glass flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3"><Search className="size-4" /><input aria-label="Search transactions" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by Telegram ID, @username or Txn ID…" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-hidden" /></label>
              <select aria-label="Status filter" value={st} onChange={e => setSt(e.target.value)} className="glass rounded-lg px-2 text-sm">{["All", "Pending", "Success", "Failed", "Processing", "Completed", "Rejected"].map(s => <option key={s}>{s}</option>)}</select>
              <button className="glass flex items-center gap-1 rounded-lg px-3 text-sm" onClick={() => downloadFile(new Blob([csv(list)], { type: "text/csv;charset=utf-8" }), "transactions.csv")}><Download className="size-4" />CSV</button>
            </div>
            <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
              <thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="p-2">Txn ID</th><th>User</th><th>Type</th><th>Amount</th><th>Gateway</th><th>Status</th><th>Date & Time</th><th>Actions</th></tr></thead>
              <tbody>{list.map(t => <tr key={t.id} className="border-b border-border/60">
                <td className="p-2 text-xs" title={t.note ?? ""}>{t.id.slice(-10)}</td><td>{t.user}</td><td className="text-xs capitalize">{t.type}</td><td className={`font-bold ${t.amount < 0 ? "text-destructive" : ""}`}>{t.amount < 0 ? "−" : ""}{inr(Math.abs(t.amount))}</td><td className="text-xs">{t.gateway}</td>
                <td><span className={`rounded-full px-2 py-0.5 text-xs ${badgeFor(t.status)}`}>{label(t.status)}</span></td><td className="text-xs">{fmtDate(t.date)}</td>
                <td>{t.status === "pending" && t.kind === "payment" ? <div className="flex gap-1"><button disabled={busy} aria-label={`Approve ${t.id}`} className="rounded bg-success/40 p-1.5" onClick={() => void decide(t.id, true)}><Check className="size-4" /></button><button disabled={busy} aria-label={`Reject ${t.id}`} className="rounded bg-destructive/40 p-1.5" onClick={() => void decide(t.id, false)}><X className="size-4" /></button></div>
                  : t.kind === "withdrawal" && (t.status === "pending" || t.status === "processing") ? <div className="flex gap-1">{t.status === "pending" ? <button disabled={busy} aria-label={`Approve withdrawal ${t.id}`} className="rounded bg-success/40 p-1.5" onClick={() => wd(t.id, "approve")}><Check className="size-4" /></button> : <button disabled={busy} className="rounded bg-success/40 px-2 py-1 text-xs" onClick={() => wd(t.id, "complete")}>Paid</button>}<button disabled={busy} aria-label={`Reject withdrawal ${t.id}`} className="rounded bg-destructive/40 p-1.5" onClick={() => wd(t.id, "reject")}><X className="size-4" /></button></div> : "—"}</td>
              </tr>)}</tbody></table>{!list.length && <p className="p-3 text-sm text-muted-foreground">No transactions found</p>}</div>
          </>}
          {view === "Manual Adjust" && <div className="space-y-2 text-sm"><h2 className="font-bold">All User Balances</h2>{!wallets.length && <p className="text-muted-foreground">No wallets yet</p>}{wallets.map(x => <button key={x.telegramId} onClick={() => setUser(String(x.telegramId))} className={`flex w-full justify-between rounded-lg px-3 py-2 ${user === String(x.telegramId) ? "btn-glow" : "glass"}`}><span>{x.username ? `@${x.username}` : x.telegramId}</span><b>{inr(x.balance)}{x.held ? ` · ${inr(x.held)} held` : ""}</b></button>)}</div>}
          {view === "Gateways" && <div className="space-y-2 text-sm"><h2 className="font-bold">Payment Gateways</h2>
            {gwQ.isError && <p className="text-destructive">{errText(gwQ.error)}</p>}
            {(gwQ.data ?? []).map(g => <div key={g.key} className="glass grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-3 py-2"><div className="min-w-0"><p className="truncate font-semibold">{g.name}</p><p className="truncate text-xs text-muted-foreground">{g.detail || "—"}</p><p className={`text-[11px] ${g.connected ? "text-success" : "text-destructive"}`}>{g.status}</p></div>
              <div className="flex items-center gap-1"><button disabled={busy} onClick={() => toggleGw(g)} className={`rounded-full px-2 py-0.5 text-xs ${g.enabled ? "bg-success/30 text-success" : "bg-muted text-muted-foreground"}`}>{g.enabled ? "ON" : "OFF"}</button><button aria-label={`Edit ${g.name}`} className="glass rounded p-1.5" onClick={() => { const { connected, status, ...cfg } = g; void connected; void status; setGw(cfg); }}><Pencil className="size-4" /></button><button disabled={busy} aria-label={`Delete ${g.name}`} className="rounded bg-destructive/40 p-1.5" onClick={() => deleteGw(g)}><Trash2 className="size-4" /></button></div></div>)}
            {gwQ.data?.some(g => g.verification === "telegram_stars") && <button disabled={busy} className="glass rounded-lg px-3 py-2 text-xs" onClick={() => void run(async () => { const r = await apiFetch<{ url: string }>("/api/admin/telegram/webhook", { method: "POST" }); return r; }, "Telegram webhook registered for Stars payment confirmation")}>Register Telegram payment webhook</button>}
            <div className="glass space-y-2 rounded-lg p-3"><p className="font-semibold">{gw.key ? `Edit ${gw.name}` : "Add Custom Gateway"}</p><label className="block text-xs">Name<input className={inputC} value={gw.name} onChange={e => setGw(g => ({ ...g, name: e.target.value }))} /></label><label className="block text-xs">Details shown to users (UPI ID / wallet / account)<input className={inputC} value={gw.detail} onChange={e => setGw(g => ({ ...g, detail: e.target.value }))} /></label>
              <div className="grid grid-cols-3 gap-2"><label className="text-xs">Verification<select className={inputC} value={gw.verification} disabled={gw.verification === "telegram_stars"} onChange={e => setGw(g => ({ ...g, verification: e.target.value as GatewayInput["verification"] }))}><option value="manual">Owner manual</option><option value="webhook_hmac">Signed webhook</option>{gw.verification === "telegram_stars" && <option value="telegram_stars">Telegram Stars</option>}</select></label><label className="text-xs">₹ per unit<input type="number" className={inputC} value={gw.inrPerUnit} onChange={e => setGw(g => ({ ...g, inrPerUnit: Number(e.target.value) }))} /></label><label className="text-xs">Min / Max ₹<span className="flex gap-1"><input type="number" className={inputC} value={gw.minAmount} onChange={e => setGw(g => ({ ...g, minAmount: Number(e.target.value) }))} /><input type="number" className={inputC} value={gw.maxAmount} onChange={e => setGw(g => ({ ...g, maxAmount: Number(e.target.value) }))} /></span></label></div>
              {gw.verification === "webhook_hmac" && <label className="block text-xs">Server secret name holding the webhook key (set in project secrets, never here)<input className={inputC} value={gw.secretEnvName ?? ""} placeholder="MY_GATEWAY_WEBHOOK_SECRET" onChange={e => { const v = e.target.value.toUpperCase(); setGw(g => { const { secretEnvName, ...rest } = g; void secretEnvName; return v ? { ...rest, secretEnvName: v } : rest; }); }} /></label>}
              <div className="flex gap-2"><button disabled={busy} className="btn-glow flex items-center gap-1 rounded-lg px-3 py-2" onClick={() => saveGw(gw)}><Plus className="size-4" />Save Gateway</button>{gw.key && <button className="glass rounded-lg px-3 py-2" onClick={() => setGw(blankGw())}>Cancel</button>}</div></div>
            <div className="glass space-y-2 rounded-lg p-3"><p className="font-semibold">Withdrawal Rules</p>
              {rulesQ.isError && <p className="text-destructive">{errText(rulesQ.error)}</p>}
              {r && <><label className="flex items-center gap-2"><input type="checkbox" checked={r.enabled} onChange={e => setRules({ ...r, enabled: e.target.checked })} />Withdrawals enabled</label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{(["min", "max", "feeFixed", "feePercent"] as const).map(k => <label key={k} className="text-xs">{({ min: "Minimum ₹", max: "Maximum ₹", feeFixed: "Fixed fee ₹", feePercent: "Fee %" })[k]}<input type="number" className={inputC} value={r[k]} onChange={e => setRules({ ...r, [k]: Number(e.target.value) })} /></label>)}</div>
                <div className="flex flex-wrap gap-3 text-xs">{withdrawalMethods.map(m => <label key={m} className="flex items-center gap-1"><input type="checkbox" checked={r.methods.includes(m)} onChange={e => setRules({ ...r, methods: e.target.checked ? [...r.methods, m] : r.methods.filter(x => x !== m) })} />{m.replace("_", " ").toUpperCase()}</label>)}</div>
                <button disabled={busy} className="btn-glow rounded-lg px-3 py-2" onClick={saveRules}>Save Withdrawal Rules</button></>}</div></div>}
          {view === "Reports" && <div className="space-y-2 text-sm"><h2 className="font-bold">Successful payments by gateway</h2>{byGw.map(([g, v]) => <div key={g} className="flex justify-between border-b border-border py-1"><span>{g}</span><b>{inr(v)}</b></div>)}
            <button className="btn-glow mt-2 flex items-center gap-1 rounded-lg px-3 py-2" onClick={() => downloadFile(new Blob([csv(rows)], { type: "text/csv;charset=utf-8" }), "payment-report.csv")}><Download className="size-4" />Export Full Report (CSV)</button></div>}
        </section>
        <section className="glass h-fit space-y-2 rounded-xl p-3">
          <h2 className="text-lg font-bold">User Balance Control</h2>
          <label className="block text-xs">User Telegram ID<input className={inputC} inputMode="numeric" list="wallet-users" value={user} onChange={e => setUser(e.target.value.replace(/\D/g, ""))} placeholder="e.g. 1000000001" /></label>
          <datalist id="wallet-users">{wallets.map(x => <option key={x.telegramId} value={x.telegramId}>{x.username ?? ""}</option>)}</datalist>
          <p className="text-sm">Current balance: <b>{sel ? inr(sel.balance) : user ? "No wallet yet (₹0)" : "—"}</b></p>
          <label className="block text-xs">Amount (₹) *<input type="number" className={inputC} value={amt} onChange={e => setAmt(e.target.value)} placeholder="0" /></label>
          <div className="flex gap-4 text-sm"><label className="flex items-center gap-1"><input type="radio" checked={!deduct} onChange={() => setDeduct(false)} />Add Balance</label><label className="flex items-center gap-1"><input type="radio" checked={deduct} onChange={() => setDeduct(true)} />Deduct Balance</label></div>
          <label className="block text-xs">Reason (saved in the log) *<input className={inputC} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <button disabled={busy} className="btn-glow w-full rounded-lg py-2 font-bold disabled:opacity-60" onClick={update}>{busy ? "Saving…" : "Update Balance"}</button>
        </section>
      </div>
    </AdminShell>
  );
}
