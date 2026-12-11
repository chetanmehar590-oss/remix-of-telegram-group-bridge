import { z } from "zod";
export const categories = ["Telegram", "AI", "Payments", "Services"] as const;
export type Integration = { id: string; name: string; category: (typeof categories)[number]; baseUrl: string; enabled: boolean; dailyLimit: number; used: number; keySet: boolean };
export type Webhook = { id: string; name: string; url: string; event: string };

const https = z.string().trim().url().refine(u => u.startsWith("https://"), "URL must start with https://");
// Non-secret config only: keys/tokens are never typed into this page.
const secretLike = /(sk-|sk_|lov_|xox|AIza|bot\d+:|-----BEGIN|password|token=|key=)/i;
export const integrationSchema = z.object({
  id: z.string().min(1), name: z.string().trim().min(2).max(40), category: z.enum(categories), baseUrl: https,
  enabled: z.boolean(), dailyLimit: z.number().int().min(0).max(10_000_000), used: z.number().int().min(0), keySet: z.boolean(),
}).refine(i => !secretLike.test(i.baseUrl) && !secretLike.test(i.name), "Never paste API keys here — they go in secure server settings");
export const webhookSchema = z.object({ id: z.string().min(1), name: z.string().trim().min(2).max(40), url: https, event: z.string().trim().min(2).max(40) })
  .refine(w => !secretLike.test(w.url), "Webhook URL must not contain a key");

export const initialIntegrations: Integration[] = [
  { id: "tg", name: "Telegram Bot API", category: "Telegram", baseUrl: "https://api.telegram.org", enabled: true, dailyLimit: 100000, used: 0, keySet: false },
  { id: "openai", name: "OpenAI", category: "AI", baseUrl: "https://api.openai.com/v1", enabled: false, dailyLimit: 5000, used: 0, keySet: false },
  { id: "claude", name: "Claude (Anthropic)", category: "AI", baseUrl: "https://api.anthropic.com", enabled: false, dailyLimit: 5000, used: 0, keySet: false },
  { id: "lovable", name: "Lovable API", category: "AI", baseUrl: "https://api.lovable.dev", enabled: false, dailyLimit: 1000, used: 0, keySet: false },
  { id: "stars", name: "Telegram Stars", category: "Payments", baseUrl: "https://api.telegram.org", enabled: true, dailyLimit: 10000, used: 0, keySet: false },
  { id: "ton", name: "TON", category: "Payments", baseUrl: "https://toncenter.com/api/v2", enabled: true, dailyLimit: 10000, used: 0, keySet: false },
  { id: "trc20", name: "USDT TRC20", category: "Payments", baseUrl: "https://api.trongrid.io", enabled: true, dailyLimit: 10000, used: 0, keySet: false },
  { id: "bep20", name: "USDT BEP20", category: "Payments", baseUrl: "https://api.bscscan.com/api", enabled: false, dailyLimit: 10000, used: 0, keySet: false },
  { id: "firebase", name: "Firebase", category: "Services", baseUrl: "https://firebase.googleapis.com", enabled: false, dailyLimit: 50000, used: 0, keySet: false },
  { id: "smtp", name: "Email SMTP", category: "Services", baseUrl: "https://smtp.example.com", enabled: false, dailyLimit: 2000, used: 0, keySet: false },
  { id: "storage", name: "Cloud Storage", category: "Services", baseUrl: "https://storage.example.com", enabled: false, dailyLimit: 20000, used: 0, keySet: false },
];

export function saveIntegration(list: Integration[], input: Integration) {
  const v = integrationSchema.parse(input);
  return list.some(i => i.id === v.id) ? list.map(i => i.id === v.id ? v : i) : [...list, v];
}
export function saveWebhook(list: Webhook[], input: Webhook) {
  const v = webhookSchema.parse(input);
  return list.some(w => w.id === v.id) ? list.map(w => w.id === v.id ? v : w) : [...list, v];
}
