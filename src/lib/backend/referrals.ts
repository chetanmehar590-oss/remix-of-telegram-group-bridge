// Pure referral rules (tested). DB work lives in referrals.server.ts.
import { z } from "zod";

const money = z.number().finite().min(0).max(1e7);
export const referralSettingsSchema = z.object({
  rates: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100), z.number().min(0).max(100)]).refine((v) => v[0] + v[1] + v[2] <= 100, "Combined commission cannot exceed 100%"),
  signupBonus: money, firstDepositPercent: z.number().min(0).max(100),
  enabled: z.boolean(), linksEnabled: z.boolean(), multiLevel: z.boolean(), rewardsEnabled: z.boolean(),
  milestones: z.array(z.object({ invites: z.number().int().positive().max(1e6), bonus: money })).max(10),
  minDepositForReward: money, minWithdrawal: money,
  rewardValidityDays: z.number().int().min(1).max(3650), maxRewardAmount: money, monthlyCapPerUser: money,
  eligiblePlans: z.array(z.string().regex(/^[a-z0-9_-]{2,32}$/)).max(50),
  promos: z.array(z.object({ id: z.string().min(1).max(64), code: z.string().regex(/^[A-Z0-9_]{3,24}$/), amount: z.number().positive().max(1e6), active: z.boolean() })).max(50),
});
export type ReferralSettings = z.infer<typeof referralSettingsSchema>;
export const defaultReferralSettings: ReferralSettings = {
  rates: [12, 6, 2], signupBonus: 10, firstDepositPercent: 5, enabled: true, linksEnabled: true, multiLevel: true, rewardsEnabled: true,
  milestones: [{ invites: 10, bonus: 100 }, { invites: 50, bonus: 600 }, { invites: 100, bonus: 1500 }, { invites: 500, bonus: 10000 }],
  minDepositForReward: 0, minWithdrawal: 0, rewardValidityDays: 30, maxRewardAmount: 10000, monthlyCapPerUser: 100000, eligiblePlans: [], promos: [],
};

export const referralCodeFor = (telegramId: number) => `YF${telegramId.toString(36).toUpperCase()}`;
export const isReferralCode = (s: string) => /^YF[0-9A-Z]{1,14}$/.test(s);
export function referralLink(bot: string, code: string) { return `https://t.me/${bot}?start=${encodeURIComponent(code)}`; }

/** Code from a Mini App start_param or a "/start CODE" bot message; anything else is ignored. */
export function parseStartCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().replace(/^\/start(@\w+)?\s+/i, "").replace(/^ref[_-]?/i, "").toUpperCase();
  return isReferralCode(v) ? v : null;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
export function levelRate(s: ReferralSettings, level: 1 | 2 | 3) {
  return s.enabled && (level === 1 || s.multiLevel) ? s.rates[level - 1] ?? 0 : 0;
}

/** Ancestors for a new user: [L1, L2, L3], excluding self, duplicates and cycles. */
export function buildChain(newUser: number, directReferrer: number, uplineOf: (id: number) => number | null | undefined): number[] {
  if (directReferrer === newUser) return [];
  const chain = [directReferrer];
  let cur: number | null | undefined = directReferrer;
  while (chain.length < 3) {
    cur = cur == null ? null : uplineOf(cur);
    if (cur == null || cur === newUser || chain.includes(cur)) break;
    chain.push(cur);
  }
  return chain;
}

export type Beneficiary = { telegramId: number; level: 1 | 2 | 3; active: boolean; plan: string; earnedLast30: number };
export type RewardDraft = { telegramId: number; level: 1 | 2 | 3; type: "deposit_commission" | "first_deposit" ; rate: number; baseAmount: number; amount: number };

/** Rewards for one verified deposit. Ineligible beneficiaries, caps and disabled settings produce nothing. */
export function depositRewards(s: ReferralSettings, amount: number, firstDeposit: boolean, chain: Beneficiary[]): RewardDraft[] {
  if (!s.enabled || !s.rewardsEnabled || !(amount > 0) || amount < s.minDepositForReward) return [];
  const out: RewardDraft[] = [];
  for (const b of chain) {
    if (!b.active || (s.eligiblePlans.length && !s.eligiblePlans.includes(b.plan))) continue;
    let room = Math.max(0, s.monthlyCapPerUser - b.earnedLast30);
    const push = (type: RewardDraft["type"], rate: number) => {
      const amt = Math.min(round2((amount * rate) / 100), s.maxRewardAmount, room);
      if (amt > 0) { out.push({ telegramId: b.telegramId, level: b.level, type, rate, baseAmount: amount, amount: round2(amt) }); room -= amt; }
    };
    push("deposit_commission", levelRate(s, b.level));
    if (firstDeposit && b.level === 1) push("first_deposit", s.firstDepositPercent);
  }
  return out;
}

export function signupReward(s: ReferralSettings, referrer: { active: boolean; plan: string; earnedLast30: number }) {
  if (!s.enabled || !s.rewardsEnabled || !referrer.active || (s.eligiblePlans.length && !s.eligiblePlans.includes(referrer.plan))) return 0;
  return round2(Math.min(s.signupBonus, s.maxRewardAmount, Math.max(0, s.monthlyCapPerUser - referrer.earnedLast30)));
}

export const rewardDecision = z.object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(100), action: z.enum(["approve", "reject"]), note: z.string().trim().max(300).optional() });
export const referralLinkAction = z.object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(200), action: z.enum(["activate", "deactivate", "delete"]) });
