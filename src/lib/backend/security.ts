// Pure Step 15 security rules (browser-safe, tested): settings with hard bounds, client IP, fingerprints, device labels.
import { z } from "zod";

/** Hard limits the Owner cannot leave from the UI: protections can be tuned, never switched off. */
export const SECURITY_BOUNDS = {
  sessionTimeoutMinutes: [15, 10080], maxLoginAttempts: [3, 20], loginWindowMinutes: [5, 60], blockMinutes: [1, 60], apiRateLimitPerMinute: [30, 1000],
} as const;
const b = (k: keyof typeof SECURITY_BOUNDS) => z.number().int().min(SECURITY_BOUNDS[k][0]).max(SECURITY_BOUNDS[k][1]);
export const ALERT_KEYS = ["ownerLogin", "failedLogins", "suspicious", "userBlocked", "securityChanges", "sessionRevoked", "unusualApi"] as const;
export type AlertKey = (typeof ALERT_KEYS)[number];
export const securitySettingsSchema = z.object({
  sessionTimeoutMinutes: b("sessionTimeoutMinutes"), maxLoginAttempts: b("maxLoginAttempts"), loginWindowMinutes: b("loginWindowMinutes"),
  blockMinutes: b("blockMinutes"), apiRateLimitPerMinute: b("apiRateLimitPerMinute"),
  alerts: z.object(Object.fromEntries(ALERT_KEYS.map(k => [k, z.boolean()])) as Record<AlertKey, z.ZodBoolean>).strict(),
}).strict();
export type SecuritySettings = z.infer<typeof securitySettingsSchema>;
export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  sessionTimeoutMinutes: 720, maxLoginAttempts: 5, loginWindowMinutes: 15, blockMinutes: 15, apiRateLimitPerMinute: 240,
  alerts: Object.fromEntries(ALERT_KEYS.map(k => [k, true])) as Record<AlertKey, boolean>,
};
/** Stored values merged over defaults; anything invalid falls back to the default so a bad record can't weaken protection. */
export function mergeSecuritySettings(v: unknown): SecuritySettings {
  const s = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SECURITY_SETTINGS, alerts: { ...DEFAULT_SECURITY_SETTINGS.alerts } } as SecuritySettings;
  for (const k of Object.keys(SECURITY_BOUNDS) as (keyof typeof SECURITY_BOUNDS)[]) { const r = b(k).safeParse(s[k]); if (r.success) out[k] = r.data; }
  const a = (s["alerts"] ?? {}) as Record<string, unknown>;
  for (const k of ALERT_KEYS) if (typeof a[k] === "boolean") out.alerts[k] = a[k] as boolean;
  return out;
}

export function clientIp(h: Headers): string {
  const v = h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "";
  const ip = v.trim().slice(0, 64);
  return /^[0-9a-fA-F:.]+$/.test(ip) ? ip : "unknown";
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("");
}

export function describeDevice(ua: string): string {
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown OS";
  const app = /Telegram/i.test(ua) ? "Telegram" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${app} · ${os}`;
}

export const minuteBucket = (d: Date) => Math.floor(d.getTime() / 60000);
export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
