// Browser client for /api routes. Signs in with Telegram Mini App initData; never sends a user id or role itself.
import { useQuery } from "@tanstack/react-query";

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
type TgWindow = Window & { Telegram?: { WebApp?: { initData?: string; ready?: () => void } } };
let token: string | null = null;
let signIn: Promise<void> | null = null;

export function telegramInitData(): string {
  if (typeof window === "undefined") return "";
  return (window as TgWindow).Telegram?.WebApp?.initData ?? "";
}

const FIELD_LABELS: Record<string, string> = { targetIds: "Groups", sourceId: "Source group", accountId: "Account", message: "Message", delay: "Delay", messageIds: "Message IDs", name: "Name" };
/** Turns a generic "Invalid input" reply into the first field problem the server reported. */
export function errorText(error: string | undefined, details: unknown): string | undefined {
  const first = Array.isArray(details) ? (details[0] as { path?: unknown; message?: unknown } | undefined) : undefined;
  if (!error || !first || typeof first.message !== "string") return error;
  const field = typeof first.path === "string" ? first.path.split(".")[0] ?? "" : "";
  const label = FIELD_LABELS[field] ?? field;
  return `${error} — ${label ? `${label}: ` : ""}${first.message}`;
}

async function raw(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  const res = await fetch(path, { ...init, headers, credentials: "include" });
  if (res.ok && init.headers && new Headers(init.headers).get("accept") === "application/octet-stream") return await res.blob();
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: string; details?: unknown } | null;
  if (!res.ok || !json?.ok) throw new ApiError(res.status, errorText(json?.error, json?.details) ?? `Request failed (${res.status})`);
  return json.data;
}

async function ensureSession() {
  const initData = telegramInitData();
  if (!initData) throw new ApiError(401, "Open this app inside Telegram to sign in");
  signIn ??= raw("/api/auth/telegram", { method: "POST", body: JSON.stringify({ initData }) })
    .then((d) => { token = (d as { token: string }).token; })
    .finally(() => { signIn = null; });
  await signIn;
}

/** Calls an API route; on 401 signs in once with Telegram initData and retries. */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Telegram shares one browser cookie jar across all accounts on a device, so a cookie left by
  // another account would open their profile. Inside Telegram, always sign in as the current account first.
  if (!token && telegramInitData()) await ensureSession();
  try { return (await raw(path, init)) as T; }
  catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e;
    await ensureSession();
    return (await raw(path, init)) as T;
  }
}

export type MeResponse = {
  user: { registration_date?: string | null; subscription_name?: string | null; connected_accounts?: number; joined_groups?: number; forwarding_used?: number; telegram_id: number; username: string | null; first_name: string | null; account_status: string; subscription_id: string; subscription_expires_at: string | null;
    forwarding_limits: { daily: number; groups: number; speed: number }; wallet_balance: number };
  access: { ok: true } | { ok: false; reason: "banned" | "inactive" | "missing" };
  wallet: { balance: number; held: number }; isOwner: boolean;
  authorization: { user_id: number; status: "pending" | "approved" | "rejected" | "revoked"; role: "owner" | "user"; reason: string };
};

/** Signed-in user's own record; refreshes every 15s so Owner changes reach the Mini App. Disabled outside Telegram. */
export function useMe() {
  const enabled = typeof window !== "undefined" && !!telegramInitData();
  return useQuery({ queryKey: ["me"], queryFn: () => apiFetch<MeResponse>("/api/me"), enabled, refetchInterval: 1000, retry: false });
}
