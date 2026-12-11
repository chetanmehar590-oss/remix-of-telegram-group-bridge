// Telegram Mini App initData verification and signed session tokens (Web Crypto; runs in Workers and tests).
const enc = new TextEncoder();

async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64u = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export type TelegramUser = { id: number; first_name?: string; last_name?: string; username?: string; photo_url?: string; language_code?: string };

export class AuthError extends Error {}

export async function verifyInitData(initData: string, botToken: string, maxAgeSec = 86400, nowSec = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams(initData);
  if (new Set([...params.keys()]).size !== [...params.keys()].length) throw new AuthError("initData has duplicate fields");
  const hash = params.get("hash");
  if (!hash) throw new AuthError("initData has no hash");
  params.delete("hash");
  const dataCheck = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  const expected = hex(await hmac(secret, dataCheck));
  if (!safeEqual(expected, hash)) throw new AuthError("initData signature is invalid");
  const authDate = Number(params.get("auth_date"));
  if (!Number.isSafeInteger(authDate) || authDate <= 0 || authDate > nowSec + 30 || nowSec - authDate > maxAgeSec) throw new AuthError("initData is expired");
  const rawUser = params.get("user");
  if (!rawUser) throw new AuthError("initData has no user");
  const user = JSON.parse(rawUser) as TelegramUser;
  if (!Number.isSafeInteger(user.id) || user.id <= 0) throw new AuthError("initData user is invalid");
  return { user, authDate, startParam: params.get("start_param") };
}

export type SessionPayload = { tgId: number; sid: string; exp: number };

export async function signSession(p: SessionPayload, secret: string): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(p)));
  return `${body}.${b64u(await hmac(enc.encode(secret), body))}`;
}

export async function verifySession(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<SessionPayload> {
  const [body, sig] = token.split(".");
  if (!body || !sig) throw new AuthError("Malformed session");
  const expected = b64u(await hmac(enc.encode(secret), body));
  if (!safeEqual(expected, sig)) throw new AuthError("Invalid session");
  const p = JSON.parse(new TextDecoder().decode(fromB64u(body))) as SessionPayload;
  if (typeof p.tgId !== "number" || typeof p.exp !== "number" || p.exp < nowSec) throw new AuthError("Session expired");
  return p;
}

/** Owner status is always recomputed from the server-side owner id, never read from stored roles or client input. */
export function isOwnerId(tgId: number, ownerEnv: string | undefined): boolean {
  return !!ownerEnv && /^\d+$/.test(ownerEnv.trim()) && String(tgId) === ownerEnv.trim();
}
