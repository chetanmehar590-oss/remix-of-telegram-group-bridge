import { useSyncExternalStore } from "react";
import { z } from "zod";
import { commissionLevels, referralHistory, referralCommission, referralMilestones } from "./referrals-demo";

export const referralSettingsSchema = z.object({
  rates: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100), z.number().min(0).max(100)]).refine(v => v.reduce((s, n) => s + n, 0) <= 100, "Combined commission cannot exceed 100%"),
  signupBonus: z.number().min(0).max(1000000), firstDepositPercent: z.number().min(0).max(100),
  enabled: z.boolean(), linksEnabled: z.boolean(), multiLevel: z.boolean(), rewardsEnabled: z.boolean(),
  milestones: z.array(z.object({ invites: z.number().int().positive().max(1000000), bonus: z.number().min(0).max(1000000) })).length(4),
});
export type ReferralSettings = z.infer<typeof referralSettingsSchema>;
export type ReferralUser = { id: number; user: string; referrer: string; level: 1 | 2 | 3; active: boolean; invites: number; joined: string };
export type RewardRequest = { id: string; user: string; type: string; amount: number; status: "Pending" | "Approved" | "Rejected"; date: string; note: string };
export const promoSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{3,24}$/, "Use 3–24 letters, numbers or underscores"), amount: z.number().positive().max(1000000), active: z.boolean() });
export type PromoReward = z.infer<typeof promoSchema> & { id: string };
const defaults: ReferralSettings = { rates: [12, 6, 2], signupBonus: 10, firstDepositPercent: 5, enabled: true, linksEnabled: true, multiLevel: true, rewardsEnabled: true, milestones: referralMilestones.map(m => ({ ...m })) };
const earnings = referralHistory.map(r => ({ ...r, amount: referralCommission(r.price, r.level), rate: commissionLevels.find(c => c.level === r.level)?.rate ?? 0 }));
const initial = {
  settings: defaults,
  users: referralHistory.map((r, i): ReferralUser => ({ id: r.id, user: r.user, referrer: "@CHETAN123", level: r.level, active: r.active, invites: [56, 24, 128, 18, 32, 11][i] ?? 0, joined: r.date })),
  earnings,
  requests: [
    { id: "RW-1", user: "@Rahul123", type: "Invite milestone", amount: 100, status: "Pending", date: "01 Dec 2026", note: "" },
    { id: "RW-2", user: "@AmitX", type: "Signup bonus", amount: 10, status: "Pending", date: "01 Dec 2026", note: "" },
    { id: "RW-3", user: "@Priya_demo", type: "First deposit bonus", amount: 25, status: "Approved", date: "30 Nov 2026", note: "Sample decision only" },
  ] as RewardRequest[],
  promos: [{ id: "promo-1", code: "WELCOME10", amount: 10, active: true }] as PromoReward[],
};
let state = initial;
const listeners = new Set<() => void>();
const publish = (next: typeof state) => { state = next; listeners.forEach(fn => fn()); };
export function useReferralStore() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => initial); }
export function getReferralStore() { return state; }
export function saveReferralSettings(input: ReferralSettings) { publish({ ...state, settings: referralSettingsSchema.parse(input) }); }
export function effectiveRate(settings: ReferralSettings, level: 1 | 2 | 3) { return settings.enabled && (level === 1 || settings.multiLevel) ? settings.rates[level - 1] ?? 0 : 0; }
export function estimateCommission(price: number, level: 1 | 2 | 3, settings: ReferralSettings) { z.number().min(0).max(10000000).parse(price); return Math.round(price * effectiveRate(settings, level)) / 100; }
export function canShareReferral(settings: ReferralSettings) { return settings.enabled && settings.linksEnabled; }
export function depositBonus(amount: number, settings: ReferralSettings) { z.number().min(0).max(10000000).parse(amount); return settings.enabled && settings.rewardsEnabled ? Math.round(amount * settings.firstDepositPercent) / 100 : 0; }
export function updateReferralUsers(ids: number[], action: "Activate" | "Deactivate" | "Delete") {
  publish({ ...state, users: action === "Delete" ? state.users.filter(u => !ids.includes(u.id)) : state.users.map(u => ids.includes(u.id) ? { ...u, active: action === "Activate" } : u) });
}
export function decideRewards(ids: string[], status: "Approved" | "Rejected", note: string) {
  const reason = z.string().trim().max(300).parse(note);
  if (!ids.length || ids.some(id => !state.requests.some(r => r.id === id && r.status === "Pending"))) throw new Error("Select pending reward requests only");
  if (status === "Approved" && (!state.settings.enabled || !state.settings.rewardsEnabled)) throw new Error("Referral rewards are disabled");
  publish({ ...state, requests: state.requests.map(r => ids.includes(r.id) ? { ...r, status, note: reason || "Sample decision only — no funds credited" } : r) });
}
export function savePromo(input: z.infer<typeof promoSchema>) {
  const data = promoSchema.parse(input);
  if (state.promos.some(p => p.code === data.code)) throw new Error("Promo code already exists");
  publish({ ...state, promos: [...state.promos, { ...data, id: crypto.randomUUID() }] });
}
export function togglePromo(id: string) { publish({ ...state, promos: state.promos.map(p => p.id === id ? { ...p, active: !p.active } : p) }); }
export function deletePromo(id: string) { publish({ ...state, promos: state.promos.filter(p => p.id !== id) }); }
export function resetReferralStore() { publish(initial); }