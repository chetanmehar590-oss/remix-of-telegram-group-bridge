// User model rules shared by server routes, admin UI and tests (client-safe, no DB access).
import { z } from "zod";

export const accountStatuses = ["active", "inactive", "banned"] as const;
export type AccountStatus = (typeof accountStatuses)[number];
export const INACTIVE_AFTER_DAYS = 7;

export const forwardingLimits = z.object({
  daily: z.number().int().min(0).max(1_000_000),
  groups: z.number().int().min(0).max(1_000_000),
  speed: z.number().int().min(1).max(100),
});
export type ForwardingLimits = z.infer<typeof forwardingLimits>;

/** Plan defaults used when a user has no Owner override. Plan documents in MongoDB win when they exist. */
export const defaultPlanLimits: Record<string, ForwardingLimits> = {
  free: { daily: 50, groups: 10, speed: 1 }, basic: { daily: 300, groups: 1000, speed: 5 },
  pro: { daily: 1000, groups: 100000, speed: 10 }, ultra: { daily: 5000, groups: 1000000, speed: 20 },
};

const tgId = z.number().int().positive().max(1e15);
const username = z.string().trim().regex(/^@?[a-zA-Z0-9_]{3,32}$/, "Username: 3–32 letters, numbers or underscores").transform((u) => u.replace(/^@/, ""));
const name = z.string().trim().min(1).max(128);

export const createUserInput = z.object({ telegram_id: tgId, username: username.optional(), first_name: name.optional(), last_name: z.string().trim().max(128).optional() });
export const importUsersInput = z.object({ users: z.array(createUserInput).min(1).max(1000) });

export const userAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), username: username.optional(), first_name: name.optional(), last_name: z.string().trim().max(128).optional() }),
  z.object({ action: z.literal("ban"), reason: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal("unban") }),
  z.object({ action: z.literal("activate") }),
  z.object({ action: z.literal("deactivate"), reason: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal("plan"), subscription_id: z.string().regex(/^[a-z0-9-]{2,32}$/), expires_at: z.coerce.date() }),
  z.object({ action: z.literal("limits"), forwarding_limits: forwardingLimits }),
  z.object({ action: z.literal("reset_limits") }),
]);
export type UserAction = z.infer<typeof userAction>;

export const listUsersQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(100).optional(),
  status: z.enum(["all", "active", "inactive", "banned"]).default("all"),
  plan: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

/** Status shown to the Owner: banned and deactivated are stored; otherwise inactive after 7 days with no activity. */
export function effectiveStatus(u: { account_status?: string; last_active?: Date | string | null }, now = new Date()): AccountStatus {
  if (u.account_status === "banned" || u.account_status === "disabled") return "banned";
  if (u.account_status === "inactive") return "inactive";
  if (!u.last_active) return "inactive";
  return (now.getTime() - new Date(u.last_active).getTime()) / 86400000 > INACTIVE_AFTER_DAYS ? "inactive" : "active";
}

/** Owner override wins, then the plan's limits, then Free defaults. */
export function effectiveLimits(u: { forwarding_limits?: Partial<ForwardingLimits> | null; subscription_id?: string | null }, planLimits?: ForwardingLimits | null): ForwardingLimits {
  const base = planLimits ?? defaultPlanLimits[u.subscription_id ?? "free"] ?? defaultPlanLimits["free"]!;
  return { ...base, ...(u.forwarding_limits ?? {}) };
}

/** Which protected Mini App operations a user may perform. */
export function canUseProtected(u: { account_status?: string } | null | undefined): { ok: true } | { ok: false; reason: "banned" | "inactive" | "missing" } {
  if (!u) return { ok: false, reason: "missing" };
  if (u.account_status === "banned" || u.account_status === "disabled") return { ok: false, reason: "banned" };
  if (u.account_status === "inactive") return { ok: false, reason: "inactive" };
  return { ok: true };
}

/** Start of day / month in UTC for "new users" counters. */
export function periodStarts(now = new Date()) {
  return { today: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), month: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) };
}
