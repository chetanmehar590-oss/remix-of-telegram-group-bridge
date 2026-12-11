// Browser hooks for referral APIs. Data comes only from MongoDB via /api; nothing is sample or estimated.
import { useQuery } from "@tanstack/react-query";
import { ApiError, apiFetch } from "./api-client";
import type { ReferralSettings } from "./backend/referrals";

export type ReferralRow = { id: string; telegramId: number; user: string; referrerTelegramId: number; referrer: string; code: string; level: 1 | 2 | 3; active: boolean; qualified: boolean; invites: number; joined: string };
export type RewardRow = { id: string; telegramId: number; user: string; source: string; type: string; level: number; rate: number; baseAmount: number; amount: number; status: string; note: string; createdAt: string; expiresAt: string | null };
export type MyReferrals = { code: string; link: string | null; settings: ReferralSettings; referrals: ReferralRow[]; rewards: RewardRow[]; stats: { total: number; active: number; pending: number; direct: number; earned: number; pendingRewards: number; available: number } };
export type OwnerReferrals = { settings: ReferralSettings; referrals: ReferralRow[]; rewards: RewardRow[]; stats: { total: number; active: number; approved: number; pendingAmount: number; pending: number } };
export type ReferralTree = { telegramId: number; upline: { level: number; telegramId: number; user: string }[]; downline: ReferralRow[]; rewards: RewardRow[] };

export const rewardTypeLabel: Record<string, string> = { signup: "Signup bonus", deposit_commission: "Deposit commission", first_deposit: "First deposit bonus", milestone: "Invite milestone" };
export const fmtDate = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Request failed");

/** Mini App referrals; refreshes every 15s so Owner settings and decisions appear without reload. */
export function useMyReferrals() {
  return useQuery({ queryKey: ["referrals", "me"], queryFn: () => apiFetch<MyReferrals>("/api/me/referrals"), refetchInterval: 1000, retry: false });
}
export function useOwnerReferrals(q: string) {
  return useQuery({ queryKey: ["referrals", "owner", q], queryFn: () => apiFetch<OwnerReferrals>(`/api/admin/referrals${q ? `?q=${encodeURIComponent(q)}` : ""}`), retry: false });
}
export function useReferralTree(telegramId: number | undefined) {
  return useQuery({ queryKey: ["referrals", "tree", telegramId], queryFn: () => apiFetch<ReferralTree>(`/api/admin/referrals/tree/${telegramId}`), enabled: !!telegramId, retry: false });
}
export const saveSettings = (s: Partial<ReferralSettings>) => apiFetch<ReferralSettings>("/api/admin/referrals/settings", { method: "PUT", body: JSON.stringify(s) });
export const decide = (ids: string[], action: "approve" | "reject", note: string) => apiFetch<{ id: string; status: string; error?: string }[]>("/api/admin/referrals/rewards", { method: "POST", body: JSON.stringify({ ids, action, ...(note ? { note } : {}) }) });
export const linkAction = (ids: string[], action: "activate" | "deactivate" | "delete") => apiFetch<{ changed: number }>("/api/admin/referrals", { method: "POST", body: JSON.stringify({ ids, action }) });
export const exportRows = (kind: "referrals" | "rewards") => apiFetch<object[]>(`/api/admin/referrals/export?kind=${kind}`);
