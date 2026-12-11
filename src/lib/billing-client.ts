// Browser hooks for plans, subscriptions and wallets. Every value comes from the server; nothing is computed or trusted locally.
import { useQuery } from "@tanstack/react-query";
import { apiFetch, ApiError, telegramInitData } from "./api-client";
import type { GatewayDTO, PlanDTO, WithdrawalRules } from "./backend/billing";

export type { GatewayDTO, PlanDTO, WithdrawalRules };
export const newKey = () => crypto.randomUUID();
export const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Request failed");
export const UNLIMITED = 100000000;
export const fmtLimit = (n: number) => (n >= 1000000 ? "Unlimited" : n.toLocaleString("en-IN"));
export const fmtDate = (d: unknown) => (d ? new Date(String(d)).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
export const inTelegram = () => typeof window !== "undefined" && !!telegramInitData();

export type MySubscription = { planCode: string; expiresAt: string | null; balance: number;
  active: { _id: string; planCode: string; endsAt: string; startsAt: string; autoRenew: boolean; cancelledAt?: string } | null;
  history: { _id: string; planCode: string; status: string; startsAt: string; endsAt: string; price: number; source?: string; renewals?: { at: string; endsAt: string; price: number }[] }[] };
export type MyWallet = { balance: number; held: number; totalAdded: number; totalSpent: number;
  rows: { id: string; type: string; amount: number; method: string; status: string; date: string }[];
  gateways: { key: string; name: string; detail: string; verification: string; connected: boolean; minAmount: number; maxAmount: number }[];
  withdrawalRules: WithdrawalRules };

/** Active plans for the Mini App (public read). Refreshes every 15s so Owner edits show without reload. */
export function usePublicPlans() {
  return useQuery({ queryKey: ["public-plans"], queryFn: () => apiFetch<PlanDTO[]>("/api/public/plans"), refetchInterval: 15000, retry: false });
}
export function useMySubscription() {
  return useQuery({ queryKey: ["my-subscription"], queryFn: () => apiFetch<MySubscription>("/api/me/subscription"), enabled: inTelegram(), refetchInterval: 1000, retry: false });
}
export function useMyWallet() {
  return useQuery({ queryKey: ["my-wallet"], queryFn: () => apiFetch<MyWallet>("/api/me/wallet"), enabled: inTelegram(), refetchInterval: 1000, retry: false });
}
