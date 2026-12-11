// Validation schemas for every MongoDB collection (client-safe).
import { z } from "zod";
import { groupCreate } from "./groups";

const tgId = z.number().int().positive();
const money = z.number().finite().nonnegative().max(1e9);
const str = (max = 200) => z.string().trim().min(1).max(max);
const https = z.string().trim().url().max(500).refine((u) => u.startsWith("https://"), "Must be an https:// link");

export const schemas = {
  users: z.object({
    telegram_id: tgId, username: z.string().max(64).optional(), first_name: z.string().max(128).optional(), last_name: z.string().max(128).optional(),
    profile_photo: z.string().url().max(500).optional(), account_status: z.enum(["active", "inactive", "banned"]).default("active"),
    subscription_id: z.string().max(64).default("free"), wallet_balance: money.default(0), registration_date: z.coerce.date().optional(), last_active: z.coerce.date().optional(),
    forwarding_limits: z.object({ daily: z.number().int().min(0), groups: z.number().int().min(0), speed: z.number().int().min(1) }).partial().optional(),
    connected_accounts: z.number().int().min(0).default(0), referral_code: z.string().max(32).optional(), referred_by: tgId.optional(), botContactAllowed: z.boolean().default(false),
  }),
  plans: z.object({
    code: z.string().regex(/^[a-z0-9-]{2,32}$/), name: str(60), price: money, currency: z.string().length(3).default("INR"),
    validityDays: z.number().int().min(0).max(3650), active: z.boolean().default(true), sortOrder: z.number().int().default(0),
    limits: z.object({ accounts: z.number().int().min(0), groups: z.number().int().min(0), dailyForwards: z.number().int().min(0) }),
    features: z.array(str(80)).max(50).default([]),
  }),
  subscriptions: z.object({ telegramId: tgId, planCode: str(32), status: z.enum(["active", "expired", "cancelled"]), startsAt: z.coerce.date(), endsAt: z.coerce.date(), autoRenew: z.boolean().default(false) }),
  groups: groupCreate,
  telegram_accounts: z.object({
    label: str(64), phoneMasked: z.string().max(20).optional(), assignedTelegramId: tgId.optional(),
    status: z.enum(["active", "idle", "in_use", "paused", "banned"]).default("idle"), forwardingEnabled: z.boolean().default(false), autoReconnect: z.boolean().default(false),
  }),
  forwarding_tasks: z.object({
    ownerTelegramId: tgId, sourceChatId: str(64), targetChatIds: z.array(str(64)).min(1).max(500), accountIds: z.array(str(64)).max(50).default([]),
    status: z.enum(["draft", "queued", "running", "paused", "stopped", "completed", "failed"]).default("draft"),
    messageIds: z.array(z.number().int()).max(100).default([]), asCopy: z.boolean().default(false), delaySec: z.number().int().min(1).max(86400).default(30),
  }),
  scheduled_tasks: z.object({
    ownerTelegramId: tgId, kind: z.enum(["forward", "broadcast", "reminder"]), runAt: z.coerce.date(), repeat: z.enum(["none", "daily", "weekly", "monthly"]).default("none"),
    status: z.enum(["scheduled", "paused", "stopped", "done"]).default("scheduled"), payload: z.record(z.string(), z.unknown()).default({}),
  }),
  referrals: z.object({ referrerTelegramId: tgId, referredTelegramId: tgId, level: z.number().int().min(1).max(3), status: z.enum(["active", "inactive"]).default("active") }),
  rewards: z.object({ telegramId: tgId, kind: z.enum(["signup", "first_deposit", "milestone", "promo", "commission"]), amount: money, status: z.enum(["pending", "approved", "rejected"]).default("pending"), note: z.string().max(300).optional() }),
  broadcasts: z.object({
    text: str(4000), audience: z.object({ plans: z.array(z.string()).default([]), telegramIds: z.array(tgId).max(5000).default([]) }),
    buttons: z.array(z.object({ text: str(64), url: https })).max(10).default([]), status: z.enum(["draft", "scheduled", "sending", "sent", "failed"]).default("draft"),
    silent: z.boolean().default(false), sendAt: z.coerce.date().optional(),
  }),
  templates: z.object({ key: z.string().regex(/^[a-z0-9_.-]{2,64}$/), title: str(120), body: str(4000), enabled: z.boolean().default(true), buttons: z.array(z.object({ text: str(64), url: https })).max(10).default([]) }),
  app_settings: z.object({ key: z.literal("global"), values: z.record(z.string(), z.unknown()) }),
  support_tickets: z.object({
    telegramId: tgId, subject: str(160), status: z.enum(["open", "in_progress", "resolved", "closed"]).default("open"), priority: z.enum(["high", "medium", "low"]).default("medium"),
    messages: z.array(z.object({ from: z.enum(["user", "owner", "auto"]), text: str(4000), at: z.coerce.date() })).max(500).default([]),
  }),
  faqs: z.object({ question: str(300), answer: str(4000), order: z.number().int().default(0), enabled: z.boolean().default(true) }),
  api_integrations: z.object({
    key: z.string().regex(/^[a-z0-9_-]{2,40}$/), name: str(80), enabled: z.boolean().default(false), baseUrl: https.optional(),
    secretEnvName: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).optional(), dailyLimit: z.number().int().min(0).optional(),
  }),
  webhooks: z.object({ name: str(80), url: https, events: z.array(str(64)).max(30), enabled: z.boolean().default(true) }),
} as const;

export type CollectionName = keyof typeof schemas;

/** Collections the Owner may edit through generic CRUD. Money collections are written only through atomic endpoints. */
export const crudCollections = (Object.keys(schemas) as CollectionName[]).filter((c) => c !== "users" && c !== "plans" && c !== "subscriptions" && c !== "groups" && c !== "telegram_accounts" && c !== "referrals" && c !== "rewards" && c !== "broadcasts");
export const readOnlyCollections = ["users", "plans", "subscriptions", "groups", "payment_gateways", "wallets", "transactions", "payments", "withdrawals", "activity_logs", "system_logs", "backups", "referrals", "rewards", "referral_transactions", "referral_settings", "broadcasts", "broadcast_recipients", "broadcast_logs", "message_templates", "content_templates", "app_content", "content_categories", "content_versions", "themes", "appearance_settings", "theme_versions", "branding_assets", "notifications", "notification_recipients", "notification_settings", "notification_templates", "notification_queue", "notification_logs"] as const;
export const allCollections = [...crudCollections, ...readOnlyCollections] as const;

export const searchFields: Partial<Record<string, string[]>> = {
  users: ["username", "first_name", "last_name"], groups: ["group_name", "telegram_chat_id", "username"], plans: ["name", "code"], telegram_accounts: ["label"],
  templates: ["key", "title"], faqs: ["question"], support_tickets: ["subject"], api_integrations: ["name", "key"],
  transactions: ["reason"], activity_logs: ["action"],
};

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
});

export const walletAdjust = z.object({ telegramId: tgId, amount: z.number().finite().refine((n) => n !== 0 && Math.abs(n) <= 1e7, "Amount must be non-zero"), reason: str(200), idempotencyKey: z.string().min(8).max(80) });
export const withdrawalRequest = z.object({ amount: z.number().finite().positive().max(1e7), method: z.enum(["upi", "bank", "ton", "usdt_trc20", "usdt_bep20"]), destination: str(200), idempotencyKey: z.string().min(8).max(80) });
export const depositRequest = z.object({ amount: z.number().finite().positive().max(1e7), method: z.enum(["stars", "ton", "usdt_trc20", "usdt_bep20", "upi"]), reference: z.string().trim().max(120).optional(), idempotencyKey: z.string().min(8).max(80) });
export const decision = z.object({ action: z.enum(["approve", "reject"]), note: z.string().max(300).optional() });
