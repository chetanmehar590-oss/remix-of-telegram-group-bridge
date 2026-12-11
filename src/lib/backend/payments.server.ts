// Payment orders and provider verification. A payment becomes "success" only through creditPayment after a verified signal:
// Telegram's successful_payment update (secret-token webhook), a signed gateway webhook (HMAC), or the Owner's manual check.
import { ObjectId, type Db } from "mongodb";
import { HttpError } from "./http.server";
import { logActivity } from "./mongo.server";
import { listGateways } from "./billing.server";
import { starsFor } from "./billing";

export async function telegramApi<T>(method: string, body: unknown): Promise<T> {
  const token = process.env["TELEGRAM_BOT_TOKEN"];
  if (!token) throw new HttpError(503, "Telegram bot is not configured (TELEGRAM_BOT_TOKEN missing)");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!json?.ok) { console.error(`Telegram ${method} failed:`, json?.description); throw new HttpError(502, `Telegram rejected ${method}`); }
  return json.result as T;
}

export async function createDeposit(db: Db, telegramId: number, input: { amount: number; gateway: string; reference?: string | undefined; idempotencyKey: string }) {
  const g = (await listGateways(db, true)).find((x) => x.key === input.gateway);
  if (!g) throw new HttpError(400, "This payment method is turned off");
  if (!g.connected) throw new HttpError(503, `${g.name} is not connected yet`);
  if (input.amount < g.minAmount || input.amount > g.maxAmount) throw new HttpError(400, `Amount must be between ₹${g.minAmount} and ₹${g.maxAmount}`);
  if (g.verification === "manual" && !input.reference) throw new HttpError(400, "Enter the UTR / transaction reference after paying");
  const key = `dep:${telegramId}:${input.idempotencyKey}`;
  const col = db.collection("payments");
  const existing = await col.findOne({ idempotencyKey: key });
  if (existing) return { _id: String(existing["_id"]), status: String(existing["status"]), invoiceLink: existing["invoiceLink"] ?? null, duplicate: true };
  const doc = { telegramId, amount: input.amount, gateway: g.key, verification: g.verification, ...(input.reference ? { reference: input.reference } : {}), idempotencyKey: key, status: "pending", createdAt: new Date() };
  const stars = g.verification === "telegram_stars" ? starsFor(input.amount, g.inrPerUnit) : undefined;
  const { insertedId } = await col.insertOne({ ...doc, ...(stars ? { stars } : {}) });
  let invoiceLink: string | null = null;
  if (stars) {
    try {
      invoiceLink = await telegramApi<string>("createInvoiceLink", { title: "Wallet top-up", description: `Add ₹${input.amount} to your wallet`, payload: String(insertedId), currency: "XTR", prices: [{ label: "Wallet top-up", amount: stars }] });
      await col.updateOne({ _id: insertedId }, { $set: { invoiceLink } });
    } catch (e) { await col.updateOne({ _id: insertedId }, { $set: { status: "failed", failReason: "Invoice could not be created" } }); throw e; }
  }
  await logActivity(db, { telegramId, action: "deposit_request", meta: { amount: input.amount, gateway: g.key } });
  return { _id: String(insertedId), status: "pending", invoiceLink, stars: stars ?? null, instructions: g.verification === "manual" ? g.detail : null };
}

/** Constant-time string compare. */
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const asObjectId = (s: string) => (ObjectId.isValid(s) && /^[a-f0-9]{24}$/.test(s) ? new ObjectId(s) : null);
