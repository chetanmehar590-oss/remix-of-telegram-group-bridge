import { PageContent } from "@/components/MiniAppContent";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Wallet, Crown, Bell, User, Plus, Clock, CreditCard, ArrowDown, ArrowUp, Check, Send, Info, Headphones, IndianRupee, ArrowRight } from "lucide-react";
import { AppMenu } from "@/components/AppMenu";
import { PayLogo } from "@/components/PayLogo";

export const Route = createFileRoute("/wallet")({
  head: () => ({
    meta: [
      { title: "Wallet & Payments — Yonic Forward Pro" },
      { name: "description", content: "Add balance and view transaction history." },
      { property: "og:title", content: "Wallet & Payments — Yonic Forward Pro" },
      { property: "og:description", content: "Add balance and view transaction history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WalletPage,
});

const AMOUNTS = [99, 199, 499, 999, 2499, 4999];
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { errText, fmtDate, inTelegram, newKey, useMyWallet } from "@/lib/billing-client";
const DESC: Record<string, string> = { stars: "Pay via Telegram Stars (Instant)", ton: "Crypto Payment (Fast & Low Fee)", usdt_trc20: "Stablecoin (TRON Network)", usdt_bep20: "Stablecoin (BNB Smart Chain)", upi: "Pay via UPI, PhonePe, GPay, Bank" };
type TgWebApp = { openInvoice?: (url: string, cb: (status: string) => void) => void; openTelegramLink?: (url: string) => void };
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

function WalletPage() {
  const [tab, setTab] = useState("My Wallet");
  const [amt, setAmt] = useState(999);
  const [custom, setCustom] = useState("");
  const qc = useQueryClient();
  const wq = useMyWallet(); const w = wq.data;
  const gateways = w?.gateways ?? [];
  const [method, setMethod] = useState("");
  const gw = gateways.find(g => g.key === method) ?? gateways[0];
  const [ref, setRef] = useState(""); const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [wdAmt, setWdAmt] = useState(""); const [wdMethod, setWdMethod] = useState(""); const [wdDest, setWdDest] = useState("");
  const balance = w?.balance ?? 0;
  const box = "glass rounded-2xl p-3";
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["my-wallet"] }), qc.invalidateQueries({ queryKey: ["me"] })]);
  const addNow = async () => {
    const v = custom ? Number(custom) : amt;
    if (!inTelegram()) return setNotice("Open this app inside Telegram to add balance");
    if (!v || v < 1) return setNotice("Enter a valid amount");
    if (!gw) return setNotice("No payment method is turned on yet");
    setBusy(true); setNotice("");
    try {
      const r = await apiFetch<{ status: string; invoiceLink: string | null; instructions: string | null }>("/api/me/deposits", { method: "POST", body: JSON.stringify({ amount: v, gateway: gw.key, ...(ref.trim() ? { reference: ref.trim() } : {}), idempotencyKey: newKey() }) });
      const tg = (window as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
      if (r.invoiceLink && tg?.openInvoice) tg.openInvoice(r.invoiceLink, (st) => { setNotice(st === "paid" ? "Payment received — your balance updates as soon as Telegram confirms it" : `Payment ${st}`); void refresh(); });
      else setNotice(gw.verification === "manual" ? `${inr(v)} request sent — the Owner verifies your payment, then your balance updates` : `${inr(v)} order created — balance updates after the payment is verified`);
      setRef(""); await refresh();
    } catch (e) { setNotice(errText(e)); } finally { setBusy(false); }
  };
  const withdraw = async () => {
    const r = w?.withdrawalRules; const v = Number(wdAmt); const m = wdMethod || r?.methods[0] || "";
    if (!r?.enabled) return setNotice("Withdrawals are turned off");
    if (!(v > 0) || wdDest.trim().length < 3) return setNotice("Enter an amount and where to send the money");
    if (!window.confirm(`Withdraw ${inr(v)} to ${wdDest}? The amount is held until the Owner processes it.`)) return;
    setBusy(true); setNotice("");
    try { const out = await apiFetch<{ fee: number; payout: number }>("/api/me/withdrawals", { method: "POST", body: JSON.stringify({ amount: v, method: m, destination: wdDest.trim(), idempotencyKey: newKey() }) }); setNotice(`Request sent — you receive ${inr(out.payout)} (fee ${inr(out.fee)}) after Owner approval`); setWdAmt(""); await refresh(); }
    catch (e) { setNotice(errText(e)); } finally { setBusy(false); }
  };

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <Wallet className="size-9 shrink-0" />
          <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-black italic">Wallet & Payments</h1><p className="truncate text-[10px] text-muted-foreground">Add Balance, Manage Funds & View History</p></div>
          <span className="flex items-center gap-1 rounded-full border border-gold px-2 py-1 text-xs font-bold"><Crown className="size-4 text-gold" /> PRO</span>
          <Bell className="size-5 shrink-0" /><User className="size-5 shrink-0" />
        </header><PageContent slot="Payment Page" />

        <nav className="flex gap-1.5 overflow-x-auto">
          {([["My Wallet", Wallet], ["Add Balance", Plus], ["Withdraw", ArrowUp], ["Transactions", Clock], ["Payment Methods", CreditCard]] as const).map(([k, I]) => (
            <button key={k} onClick={() => setTab(k)} className={`flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-[11px] ${tab === k ? "btn-glow" : "glass"}`}><I className="size-4" />{k}</button>
          ))}
        </nav>

        <div className="grid grid-cols-3 gap-2">
          {[{ l: "Wallet Balance", v: balance, I: Wallet, c: "border-sky-400" }, { l: "Total Added", v: w?.totalAdded ?? 0, I: ArrowDown, c: "border-success" }, { l: "Total Spent", v: w?.totalSpent ?? 0, I: ArrowUp, c: "border-destructive" }].map(({ l, v, I, c }) => (
            <div key={l} className={`glass flex items-center gap-2 rounded-2xl border p-2.5 ${c}`}><I className="size-7 shrink-0" /><div className="min-w-0"><p className="text-[10px] text-muted-foreground">{l}</p><p className="truncate text-base font-black">{inr(v)}</p></div></div>
          ))}
        </div>

        {!inTelegram() && <p className="text-xs text-muted-foreground">Open inside Telegram to see your real wallet.</p>}
        {wq.isError && <p role="alert" className="rounded-xl border border-destructive p-2 text-xs">{errText(wq.error)}</p>}
        {(w?.held ?? 0) > 0 && <p className="text-xs text-gold">{inr(w?.held ?? 0)} held for pending withdrawals</p>}

        {tab === "Withdraw" && <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><ArrowUp className="size-4" /> Withdraw Funds</p>
          {w?.withdrawalRules.enabled ? <>
            <p className="mb-1 text-[10px] text-muted-foreground">Min {inr(w.withdrawalRules.min)} · Max {inr(w.withdrawalRules.max)} · Fee {inr(w.withdrawalRules.feeFixed)} + {w.withdrawalRules.feePercent}% · Owner approval required</p>
            <label className="mb-1.5 flex items-center gap-1 rounded-xl border border-border bg-input px-2"><IndianRupee className="size-4" /><input aria-label="Withdrawal amount" inputMode="numeric" value={wdAmt} onChange={(e) => setWdAmt(e.target.value.replace(/\D/g, ""))} placeholder="Amount" className="w-full bg-transparent py-2 text-xs outline-hidden" /></label>
            <select aria-label="Withdrawal method" value={wdMethod || w.withdrawalRules.methods[0]} onChange={(e) => setWdMethod(e.target.value)} className="mb-1.5 w-full rounded-xl border border-border bg-input px-2 py-2 text-xs">{w.withdrawalRules.methods.map(m => <option key={m} value={m}>{m.replace("_", " ").toUpperCase()}</option>)}</select>
            <input aria-label="Send to" value={wdDest} onChange={(e) => setWdDest(e.target.value)} placeholder="UPI ID / wallet address / bank details" className="w-full rounded-xl border border-border bg-input px-2 py-2 text-xs" />
            <button disabled={busy} onClick={() => void withdraw()} className="btn-glow mt-2 w-full rounded-xl py-2.5 text-sm font-semibold disabled:opacity-60">Request Withdrawal</button>
          </> : <p className="text-xs text-muted-foreground">Withdrawals are currently turned off by the Owner.</p>}
        </section>}

        <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><Plus className="size-4" /> Add Balance</p>
          <p className="mb-1 text-xs">Select Amount (₹)</p>
          <div className="grid grid-cols-3 gap-1.5">{AMOUNTS.map((a) => (
            <button key={a} onClick={() => { setAmt(a); setCustom(""); }} className={`flex items-center justify-center gap-1 rounded-xl py-2 text-sm font-bold ${amt === a && !custom ? "btn-glow" : "border border-border"}`}>₹{a.toLocaleString("en-IN")}{amt === a && !custom && <Check className="size-3.5" />}</button>
          ))}</div>
          <p className="mb-1 mt-2 text-xs">Custom Amount</p>
          <label className="flex items-center gap-1 rounded-xl border border-border bg-input px-2"><IndianRupee className="size-4" /><input aria-label="Custom Amount" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ""))} placeholder="Enter amount..." className="w-full bg-transparent py-2 text-xs outline-hidden" /></label>
          {gw?.verification === "manual" && <>{gw.detail && <p className="mt-2 text-[10px]">Pay to: <b>{gw.detail}</b></p>}<input aria-label="Payment reference" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR / transaction reference after paying" className="mt-1 w-full rounded-xl border border-border bg-input px-2 py-2 text-xs" /></>}
          <button disabled={busy} onClick={() => void addNow()} className="btn-glow mt-2 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold"><Wallet className="size-4" />Add Balance Now <ArrowRight className="size-4" /></button>
        </section>

        <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><CreditCard className="size-4" /> Choose Payment Method</p>
          <div className="space-y-1.5">{w && !gateways.length && <p className="text-xs text-muted-foreground">No payment method is turned on yet.</p>}{gateways.map(({ key, name: n, connected }) => (
            <button key={key} onClick={() => setMethod(key)} className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left ${gw?.key === key ? "btn-glow" : "border border-border"}`}>
              <PayLogo name={n} />
              <span className="min-w-0 flex-1"><span className="block text-xs font-semibold">{n}</span><span className="block text-[10px] text-muted-foreground">{connected ? DESC[key] ?? "Custom payment" : "Not connected yet"}</span></span>
              <span className={`grid size-5 place-items-center rounded-full border ${gw?.key === key ? "bg-white text-primary" : ""}`}>{gw?.key === key && <Check className="size-3.5" />}</span>
            </button>
          ))}</div>
        </section>


        {notice && <p role="status" className="glass rounded-xl p-2 text-center text-xs text-gold">{notice}</p>}

        <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 font-semibold"><Clock className="size-4" /> Recent Transactions</p>
          <table className="w-full text-[10px]">
            <thead><tr className="border-b border-border text-left"><th className="py-1">Type</th><th>Amount</th><th>Method</th><th>Status</th><th>Date & Time</th></tr></thead>
            <tbody>{(w?.rows ?? []).map((x) => (
              <tr key={x.id} className="border-b border-border/50">
                <td className="py-1.5 capitalize">{x.type}</td>
                <td className={x.amount > 0 ? "text-success" : "text-destructive"}>{x.amount > 0 ? "+" : "−"}{inr(Math.abs(x.amount))}</td>
                <td>{x.method}</td>
                <td><span className={`rounded-full px-1.5 capitalize ${x.status === "success" || x.status === "completed" ? "bg-success/20 text-success" : x.status === "pending" || x.status === "processing" ? "bg-gold/20 text-gold" : "bg-destructive/20 text-destructive"}`}>{x.status}</span></td>
                <td>{fmtDate(x.date)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>

        <div>
          <section className={box}>
            <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Info className="size-4" /> Payment Info</p>
            {["Instant Balance Update", "Multiple Payment Methods", "Secure & Encrypted Payments", "24×7 Payment Support"].map((t) => <p key={t} className="flex items-center gap-1 text-[10px]"><Check className="size-3.5 shrink-0 text-success" />{t}</p>)}
          </section>
        </div>

        <section className={`${box} text-center`}>
          <p className="flex items-center justify-center gap-1.5 font-semibold"><Headphones className="size-4" /> Need Help?</p>
          <p className="my-1 text-xs text-muted-foreground">Payment Issue?</p>
          <button onClick={() => setNotice("Support contact is not set up yet")} className="btn-glow inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-semibold"><Send className="size-4" />Contact Support</button>
        </section>
      </div>
    </main>
  );
}
