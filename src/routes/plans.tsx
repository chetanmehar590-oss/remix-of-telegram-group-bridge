import { PageContent } from "@/components/MiniAppContent";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Crown, Bell, User, Send, Zap, Gem, Check, X, RefreshCw, Repeat, Ticket, CreditCard, History, FileText } from "lucide-react";
import { AppMenu } from "@/components/AppMenu";
import { PayLogo } from "@/components/PayLogo";
import { Button } from "@/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { errText, fmtDate, fmtLimit, inTelegram, newKey, useMySubscription, usePublicPlans, type PlanDTO } from "@/lib/billing-client";
import { featureKeys } from "@/lib/backend/billing";

export const Route = createFileRoute("/plans")({
  head: () => ({
    meta: [
      { title: "Plans & Subscription — Yonic Forward Pro" },
      { name: "description", content: "Free, Basic, Pro and Ultra plans with payment options." },
      { property: "og:title", content: "Plans & Subscription — Yonic Forward Pro" },
      { property: "og:description", content: "Free, Basic, Pro and Ultra plans with payment options." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PlansPage,
});

const ICON = { free: Send, basic: Zap, pro: Crown, premium: Gem, custom: Crown } as const;
const BORDER = { free: "border-border", basic: "border-accent-foreground", pro: "border-primary", premium: "border-gold", custom: "border-primary" } as const;
const per = (d: number) => d >= 3650 ? "/ Forever" : d === 30 ? "/ Month" : d === 365 ? "/ Year" : `/ ${d} Days`;
const money = (p: PlanDTO) => `${p.currency === "INR" ? "₹" : `${p.currency} `}${p.price.toLocaleString("en-IN")}`;
const lines = (p: PlanDTO): [string, boolean][] => [
  [`${fmtLimit(p.limits.accounts)} Account${p.limits.accounts === 1 ? "" : "s"}`, true], [`${fmtLimit(p.limits.groups)} Groups`, true],
  [`${fmtLimit(p.limits.dailyMessages)} Forwards / day`, true], [`${fmtLimit(p.limits.monthlyMessages)} / month`, true],
  ...featureKeys.map((f): [string, boolean] => [f, p.features.includes(f)]),
];

function PlansPage() {
  const qc = useQueryClient();
  const plansQ = usePublicPlans(); const subQ = useMySubscription();
  const plans = plansQ.data ?? []; const sub = subQ.data;
  const [tab, setTab] = useState("All Plans");
  const [promo, setPromo] = useState("");
  const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const currentCode = sub?.planCode ?? "free";
  const current = plans.find(p => p.code === currentCode);
  const currentName = current?.name ?? (currentCode === "free" ? "Free" : currentCode);
  const act = async (action: "purchase" | "renew" | "upgrade" | "cancel" | "auto_renew", plan?: PlanDTO, autoRenew?: boolean) => {
    if (!inTelegram()) return setNotice("Open this app inside Telegram to manage your subscription");
    if ((action === "purchase" || action === "upgrade") && plan && !window.confirm(`Pay ${money(plan)} from your wallet for ${plan.name}?`)) return;
    if (action === "cancel" && !window.confirm("Turn off renewal? Your plan stays active until its expiry date, then you return to Free.")) return;
    setBusy(true); setNotice("");
    try {
      const r = await apiFetch<{ endsAt?: string }>("/api/me/subscription", { method: "POST", body: JSON.stringify({ action, ...(plan ? { planCode: plan.code } : {}), ...(autoRenew !== undefined ? { autoRenew } : {}), idempotencyKey: newKey() }) });
      setNotice(action === "cancel" ? "Renewal cancelled — plan stays active until expiry" : action === "auto_renew" ? `Auto renew ${autoRenew ? "on" : "off"}` : `Done — active till ${fmtDate(r.endsAt)}`);
      await Promise.all([qc.invalidateQueries({ queryKey: ["my-subscription"] }), qc.invalidateQueries({ queryKey: ["me"] }), qc.invalidateQueries({ queryKey: ["my-wallet"] })]);
    } catch (e) { setNotice(errText(e)); } finally { setBusy(false); }
  };
  const choose = (p: PlanDTO) => void act(current && current.price > 0 && p.price > current.price && sub?.active ? "upgrade" : "purchase", p);
  const box = "glass rounded-2xl p-3";
  const upgradeTo = plans.find(p => p.price > (current?.price ?? 0));

  return (
    <main className="min-h-screen bg-app px-3 py-4 text-foreground">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="flex items-center gap-3">
          <AppMenu />
          <Crown className="size-9 shrink-0 text-gold" fill="currentColor" />
          <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-black italic">Plans & Subscription</h1><p className="truncate text-[10px] text-muted-foreground">Choose the best plan for your forwarding needs</p></div>
          <Button asChild variant="outline" size="icon"><Link to="/profile" aria-label="My Profile"><User /></Link></Button>
        </header><PageContent slot="Subscription Page" />

        {plansQ.isError && <p role="alert" className="rounded-xl border border-destructive p-2 text-xs">Plans could not load · {errText(plansQ.error)}</p>}
        {!inTelegram() && <p className="text-xs text-muted-foreground">Open inside Telegram to see your subscription and buy plans from your wallet.</p>}

        <nav className="flex gap-1.5 overflow-x-auto">
          {[["All Plans", Crown], ["My Subscription", User], ["Promo Code", Ticket], ["Upgrade / Renew", RefreshCw], ["Plan Comparison", FileText]].map(([k, I]) => {
            const Ic = I as typeof Crown;
            return <Button key={k as string} variant="outline" aria-pressed={tab === k} onClick={() => { setTab(k as string); setNotice(""); }} className={`flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-xs ${tab === k ? "btn-glow" : "glass"}`}><Ic className="size-4" />{k as string}</Button>;
          })}
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 text-sm"><span className="flex items-center gap-2"><Crown className="size-5 text-gold" />Your Current Plan <b className="text-primary">{currentName} Plan</b></span><span className="text-success">Valid Till: {sub?.expiresAt ? fmtDate(sub.expiresAt) : currentCode === "free" ? "Forever" : "—"}</span></div>

        {(tab === "All Plans" || tab === "Upgrade / Renew") && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {plansQ.isSuccess && !plans.length && <p className="col-span-full text-xs text-muted-foreground">No plans are available yet.</p>}
          {plans.map(p => { const I = ICON[p.tier]; return (
            <section key={p._id} className={`glass relative space-y-2 rounded-2xl border-2 p-2.5 ${BORDER[p.tier]}`}>
              {p.badge && <span className="btn-glow absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-2 text-[9px]">★ {p.badge} ★</span>}
              <div className="flex items-center gap-1.5"><I className={`size-6 shrink-0 ${p.tier === "premium" || p.tier === "pro" ? "text-gold" : ""}`} /><div className="min-w-0"><p className="text-sm font-bold">{p.name} Plan</p><p className="text-[9px] text-muted-foreground">{p.description}</p></div></div>
              <p className="rounded-xl border border-border py-1 text-center"><span className="text-xl font-black">{money(p)}</span> <span className="text-[10px]">{per(p.durationDays)}</span></p>
              <ul className="space-y-1">{lines(p).map(([t, ok]) => <li key={t} className="flex items-center gap-1 text-[10px]">{ok ? <Check className="size-3.5 shrink-0 text-success" /> : <X className="size-3.5 shrink-0 text-destructive" />}{t}</li>)}</ul>
              {currentCode === p.code
                ? (p.price > 0 ? <Button variant="outline" disabled={busy} onClick={() => void act("renew")} className="w-full rounded-xl py-1.5 text-[11px]">Renew Plan</Button> : <p className="rounded-xl border border-border py-1.5 text-center text-[11px]">Current Plan</p>)
                : p.price > 0 ? <Button variant="outline" disabled={busy} onClick={() => choose(p)} className={`w-full rounded-xl py-1.5 text-[11px] font-semibold ${p.tier === "premium" ? "bg-gold text-background" : p.tier === "basic" ? "bg-accent text-accent-foreground" : "btn-glow"}`}>{p.tier === "basic" ? "Choose Plan" : `Get ${p.name} Now`}</Button> : null}
            </section>
          ); })}
        </div>}

        
{(tab === "All Plans" || tab === "Plan Comparison") && <section className={box}>
          <p className="mb-2 text-sm font-semibold">Feature Comparison</p>
          <table className="w-full text-[10px]">
            <thead><tr className="border-b border-border text-left"><th className="py-1">Features</th>{plans.map((h) => <th key={h._id} className="text-center">{h.name}</th>)}</tr></thead>
            <tbody>{([["Telegram Accounts", ...plans.map(p => fmtLimit(p.limits.accounts))], ["Groups Limit", ...plans.map(p => fmtLimit(p.limits.groups))], ["Forwards / day", ...plans.map(p => fmtLimit(p.limits.dailyMessages))], ["Forwards / month", ...plans.map(p => fmtLimit(p.limits.monthlyMessages))], ["Forward Tasks", ...plans.map(p => fmtLimit(p.limits.forwardingTasks))], ["Scheduled Tasks", ...plans.map(p => fmtLimit(p.limits.scheduledTasks))], ["Duration", ...plans.map(p => p.durationDays >= 3650 ? "Forever" : `${p.durationDays} days`)],
              ...featureKeys.map(f => [f, ...plans.map(p => p.features.includes(f))])] as [string, ...(string | boolean)[]][]).map(([f, ...v]) => <tr key={f} className="border-b border-border/50"><td className="py-1">{f}</td>{v.map((x, i) => <td key={i} className="text-center">{typeof x === "string" ? x : x ? <Check className="mx-auto size-3.5 text-success" /> : <X className="mx-auto size-3.5 text-destructive" />}</td>)}</tr>)}</tbody>
          </table>
        </section>}

        {tab === "Upgrade / Renew" && <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><CreditCard className="size-4" /> Payment Method</p>
          <div className="flex items-center justify-between rounded-xl border border-border px-2 py-2 text-[11px]"><span className="flex items-center gap-1.5"><PayLogo name="UPI / Card" size={22} />Paid from your wallet balance</span><b>₹{(sub?.balance ?? 0).toLocaleString("en-IN")}</b></div>
          <p className="mt-1.5 text-[10px] text-muted-foreground">Top up with Telegram Stars, TON, USDT or UPI on the <Link to="/wallet" className="underline">Wallet</Link> page. Your wallet only holds verified payments.</p>
        </section>}

        
{tab === "Promo Code" && <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Ticket className="size-4" /> Have a Promo Code?</p>
          <div className="flex gap-2">
            <input aria-label="Promo code" value={promo} onChange={(e) => setPromo(e.target.value)} placeholder="Enter promo code..." className="min-w-0 flex-1 rounded-xl border border-border bg-input px-3 py-2 text-xs" />
            <Button variant="outline" onClick={() => setNotice(promo.trim() ? "Promo codes are not set up yet" : "Enter a promo code first")} className="btn-glow rounded-xl px-4 text-xs">Apply</Button>
          </div>
        </section>}

        {tab === "My Subscription" && <section className={box}>
          <div className="mb-2 flex items-center justify-between"><p className="flex items-center gap-1.5 text-sm font-semibold"><User className="size-4" /> My Subscription</p><span className="rounded-full border border-success px-2 text-[10px] text-success">● Active</span></div>
          <div className="space-y-1 text-xs">
            <p className="flex justify-between"><span>Plan</span><b>{currentName} Plan</b></p>
            <p className="flex justify-between"><span>Status</span><b className="text-success">{sub?.active?.cancelledAt ? "Active · renewal off" : "Active"}</b></p>
            <p className="flex justify-between"><span>Valid Till</span><b>{sub?.expiresAt ? fmtDate(sub.expiresAt) : currentCode === "free" ? "Forever" : "—"}</b></p>
            {sub?.active && <p className="flex items-center justify-between"><span>Auto Renew (from wallet)</span><Button variant="outline" disabled={busy} aria-label="Auto Renew" onClick={() => void act("auto_renew", undefined, !sub.active?.autoRenew)} className={`relative h-5 w-9 rounded-full ${sub.active.autoRenew ? "bg-success" : "bg-muted"}`}><span className={`absolute top-0.5 size-4 rounded-full bg-foreground transition-all ${sub.active.autoRenew ? "left-4.5" : "left-0.5"}`} /></Button></p>}
          </div>
          <p className="mb-1 mt-3 flex items-center gap-1.5 text-xs font-semibold"><History className="size-4" /> Subscription History</p>
          {!sub?.history.length && <p className="text-[10px] text-muted-foreground">No subscriptions yet</p>}
          {sub?.history.map(h => <p key={h._id} className="flex justify-between gap-2 border-b border-border/50 py-1 text-[10px]"><span>{h.planCode} · {h.status}{h.renewals?.length ? ` · renewed ${h.renewals.length}×` : ""}</span><span>{fmtDate(h.startsAt)} → {fmtDate(h.endsAt)}</span></p>)}
        </section>}

        
{(tab === "My Subscription" || tab === "Upgrade / Renew") && <section className={box}>
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Zap className="size-4" /> Quick Actions</p>
          <div className="grid grid-cols-2 gap-1.5 text-xs">
            <Button variant="outline" disabled={busy || !upgradeTo} onClick={() => upgradeTo && choose(upgradeTo)} className="btn-glow flex items-center justify-center gap-1 rounded-xl py-2"><Crown className="size-4" />Upgrade Plan</Button>
            <Button variant="outline" disabled={busy} onClick={() => currentCode === "free" ? setNotice("Nothing to renew on the Free plan") : void act("renew")} className="flex items-center justify-center gap-1 rounded-xl border border-accent-foreground py-2"><RefreshCw className="size-4" />Renew Now</Button>
            <Button variant="outline" onClick={() => setTab("All Plans")} className="flex items-center justify-center gap-1 rounded-xl border border-border py-2"><Repeat className="size-4" />Change Plan</Button>
            <Button variant="outline" disabled={busy || !sub?.active} onClick={() => void act("cancel")} className="flex items-center justify-center gap-1 rounded-xl border border-destructive py-2"><X className="size-4 text-destructive" />Cancel Plan</Button>
          </div>
        </section>}

        {notice && <p role="status" className="glass rounded-xl p-2 text-center text-xs text-gold">{notice}</p>}
      </div>
    </main>
  );
}
