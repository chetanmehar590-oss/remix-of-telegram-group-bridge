// Client-safe rules for plans, subscriptions, gateways and withdrawals. Pure functions here are unit-tested.
import { z } from "zod";

export const featureKeys = ["High Speed Forwarding", "Multi Account Support", "Scheduler / Auto Forward", "Parallel Sending", "API Access", "No Ads", "Priority Support"] as const;
export const tiers = ["free", "basic", "pro", "premium", "custom"] as const;
export const currencies = ["INR", "USD"] as const;
const lim = z.number().int().min(0).max(100000000);

export const planInput = z.object({
  code: z.string().regex(/^[a-z0-9-]{2,32}$/, "Code: 2-32 lowercase letters, digits or -"),
  name: z.string().trim().min(1, "Plan name is required").max(60),
  description: z.string().trim().max(300).default(""),
  price: z.number().finite().min(0, "Price cannot be negative").max(10000000),
  currency: z.enum(currencies).default("INR"),
  durationDays: z.number().int().min(1, "Duration must be at least 1 day").max(3650),
  limits: z.object({ dailyMessages: lim, monthlyMessages: lim, accounts: lim, groups: lim, forwardingTasks: lim, scheduledTasks: lim }),
  features: z.array(z.enum(featureKeys)).max(featureKeys.length).default([]),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  badge: z.string().trim().max(30).default(""),
  tier: z.enum(tiers).default("custom"),
  active: z.boolean().default(true),
});
export type PlanInput = z.infer<typeof planInput>;
export type PlanDTO = PlanInput & { _id: string; subscribers: number; revenue: number };

export const subscriptionAction = z.object({
  action: z.enum(["purchase", "renew", "upgrade", "cancel", "auto_renew"]),
  planCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
  autoRenew: z.boolean().optional(),
  idempotencyKey: z.string().min(8).max(80),
});
export const ownerSubscriptionAction = z.object({
  telegramId: z.number().int().positive(),
  action: z.enum(["grant", "extend", "cancel_now"]),
  planCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
  days: z.number().int().min(1).max(3650).optional(),
  reason: z.string().trim().min(1).max(200),
});

const DAY = 86400000;
type ActiveSub = { planCode: string; endsAt: Date; price: number } | null;

/** Period for a new purchase/renewal. Renew extends from the later of now and the current end; purchase/upgrade start now. */
export function subscriptionPeriod(action: "purchase" | "renew" | "upgrade", current: ActiveSub, plan: { code: string; price: number; durationDays: number }, now = new Date()) {
  if (action === "renew") {
    if (!current || current.planCode !== plan.code) throw new Error("You can only renew your current plan");
    const from = current.endsAt > now ? current.endsAt : now;
    return { startsAt: now, endsAt: new Date(from.getTime() + plan.durationDays * DAY) };
  }
  if (action === "upgrade") {
    if (!current) throw new Error("No active plan to upgrade — choose a plan instead");
    if (plan.price <= current.price) throw new Error("Upgrade needs a higher-priced plan");
  }
  if (action === "purchase" && current && current.planCode === plan.code) throw new Error("This plan is already active — use Renew");
  return { startsAt: now, endsAt: new Date(now.getTime() + plan.durationDays * DAY) };
}
export const isExpired = (endsAt: Date | string | null | undefined, now = new Date()) => !!endsAt && new Date(endsAt).getTime() <= now.getTime();

export const withdrawalMethods = ["upi", "bank", "ton", "usdt_trc20", "usdt_bep20"] as const;
export const withdrawalRulesSchema = z.object({
  enabled: z.boolean().default(false),
  min: z.number().finite().min(1).max(10000000).default(100),
  max: z.number().finite().min(1).max(10000000).default(10000),
  feeFixed: z.number().finite().min(0).max(100000).default(0),
  feePercent: z.number().finite().min(0).max(50).default(0),
  methods: z.array(z.enum(withdrawalMethods)).max(withdrawalMethods.length).default(["upi"]),
}).refine((r) => r.max >= r.min, { message: "Maximum must be at least the minimum", path: ["max"] });
export type WithdrawalRules = z.infer<typeof withdrawalRulesSchema>;
export const defaultWithdrawalRules: WithdrawalRules = { enabled: false, min: 100, max: 10000, feeFixed: 0, feePercent: 0, methods: ["upi"] };

/** Checks a withdrawal against the Owner's rules. The full amount is held; the user receives amount − fee. */
export function withdrawalQuote(amount: number, method: string, r: WithdrawalRules) {
  if (!r.enabled) throw new Error("Withdrawals are turned off");
  if (!(r.methods as string[]).includes(method)) throw new Error("This withdrawal method is not available");
  if (amount < r.min) throw new Error(`Minimum withdrawal is ₹${r.min}`);
  if (amount > r.max) throw new Error(`Maximum withdrawal is ₹${r.max}`);
  const fee = Math.round((r.feeFixed + (amount * r.feePercent) / 100) * 100) / 100;
  const payout = Math.round((amount - fee) * 100) / 100;
  if (payout <= 0) throw new Error("Amount is too small to cover the fee");
  return { amount, fee, payout };
}

export const gatewayVerifications = ["telegram_stars", "webhook_hmac", "manual"] as const;
export const gatewayInput = z.object({
  key: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  name: z.string().trim().min(1, "Gateway name is required").max(40),
  detail: z.string().trim().max(200).default(""),
  enabled: z.boolean().default(false),
  verification: z.enum(gatewayVerifications),
  inrPerUnit: z.number().finite().positive().max(1000000).default(1),
  minAmount: z.number().finite().min(1).max(10000000).default(10),
  maxAmount: z.number().finite().min(1).max(10000000).default(100000),
  secretEnvName: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).optional(),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});
export type GatewayInput = z.infer<typeof gatewayInput>;
export type GatewayDTO = GatewayInput & { connected: boolean; status: string };

export const defaultGateways: GatewayInput[] = [
  { key: "stars", name: "Telegram Stars", detail: "Paid inside Telegram", enabled: false, verification: "telegram_stars", inrPerUnit: 1, minAmount: 10, maxAmount: 100000, sortOrder: 1 },
  { key: "ton", name: "TON (Toncoin)", detail: "", enabled: false, verification: "webhook_hmac", inrPerUnit: 1, minAmount: 10, maxAmount: 100000, secretEnvName: "TON_WEBHOOK_SECRET", sortOrder: 2 },
  { key: "usdt_trc20", name: "USDT (TRC20)", detail: "", enabled: false, verification: "webhook_hmac", inrPerUnit: 1, minAmount: 10, maxAmount: 100000, secretEnvName: "USDT_TRC20_WEBHOOK_SECRET", sortOrder: 3 },
  { key: "usdt_bep20", name: "USDT (BEP20)", detail: "", enabled: false, verification: "webhook_hmac", inrPerUnit: 1, minAmount: 10, maxAmount: 100000, secretEnvName: "USDT_BEP20_WEBHOOK_SECRET", sortOrder: 4 },
  { key: "upi", name: "UPI / Bank Transfer", detail: "", enabled: false, verification: "manual", inrPerUnit: 1, minAmount: 10, maxAmount: 100000, sortOrder: 5 },
];

/** Stars to charge for an INR top-up (always rounds up so the wallet is never over-credited). */
export const starsFor = (inr: number, inrPerStar: number) => Math.max(1, Math.ceil(inr / inrPerStar - 1e-9));

export const depositInput = z.object({ amount: z.number().finite().positive().max(10000000), gateway: z.string().regex(/^[a-z0-9_-]{2,40}$/), reference: z.string().trim().max(120).optional(), idempotencyKey: z.string().min(8).max(80) });
export const withdrawalInput = z.object({ amount: z.number().finite().positive().max(10000000), method: z.enum(withdrawalMethods), destination: z.string().trim().min(3).max(200), idempotencyKey: z.string().min(8).max(80) });
export const withdrawalDecision = z.object({ action: z.enum(["approve", "reject", "complete"]), note: z.string().trim().max(300).optional(), payoutRef: z.string().trim().max(120).optional() });
export const hmacWebhookBody = z.object({ orderId: z.string().regex(/^[a-f0-9]{24}$/), status: z.enum(["success", "failed"]), amount: z.number().finite().positive(), providerRef: z.string().trim().min(3).max(200) });
