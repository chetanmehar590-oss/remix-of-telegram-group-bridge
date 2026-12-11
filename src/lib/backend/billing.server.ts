// MongoDB operations for plans, subscriptions, wallets, payments, gateways and withdrawals.
// Money changes use status-guarded atomic updates and unique idempotency keys; the transactions ledger is insert-only.
import { safeAutoNotify } from "../../../worker/notification-core.mjs";
import { ObjectId, type Db, type Document } from "mongodb";
import { HttpError } from "./http.server";
import { logActivity } from "./mongo.server";
import { defaultGateways, defaultWithdrawalRules, featureKeys, gatewayInput, isExpired, planInput, subscriptionPeriod, withdrawalQuote, withdrawalRulesSchema, type GatewayInput, type PlanInput, type WithdrawalRules } from "./billing";

const isDup = (e: unknown) => (e as { code?: unknown })?.code === 11000;
const toId = (d: Document) => ({ ...d, _id: String(d["_id"]) });

/* ---------- ledger ---------- */
async function ledger(db: Db, e: { idempotencyKey: string; telegramId: number; amount: number; type: string; ref?: string; reason?: string; by?: number; gateway?: string }) {
  await db.collection("transactions").insertOne({ ...e, status: "success", createdAt: new Date() });
}

/** Atomic wallet change; a debit only happens when the balance covers it, so balances never go negative. */
export async function moveBalance(db: Db, telegramId: number, amount: number) {
  const filter = amount < 0 ? { telegramId, balance: { $gte: -amount } } : { telegramId };
  return db.collection("wallets").findOneAndUpdate(filter, { $inc: { balance: amount }, $set: { updatedAt: new Date() }, $setOnInsert: { held: 0, createdAt: new Date() } }, { upsert: amount > 0, returnDocument: "after" });
}

/* ---------- plans ---------- */
export async function listPlans(db: Db, onlyActive = false) {
  const plans = await db.collection("plans").find(onlyActive ? { active: true } : {}).sort({ sortOrder: 1, price: 1 }).toArray();
  const [subs, rev] = await Promise.all([
    db.collection("users").aggregate([{ $group: { _id: "$subscription_id", n: { $sum: 1 } } }]).toArray(),
    db.collection("transactions").aggregate([{ $match: { type: "plan_purchase" } }, { $group: { _id: "$ref", total: { $sum: "$amount" } } }]).toArray(),
  ]);
  const subMap = new Map(subs.map((s) => [String(s["_id"] ?? "free"), Number(s["n"])]));
  const revMap = new Map(rev.map((r) => [String(r["_id"]), Math.abs(Number(r["total"]))]));
  return plans.map((p) => ({ ...toId(p), subscribers: subMap.get(String(p["code"])) ?? 0, revenue: revMap.get(String(p["code"])) ?? 0 }));
}

export async function savePlan(db: Db, raw: unknown, owner: number, id?: string) {
  const p: PlanInput = planInput.parse(raw);
  const col = db.collection("plans");
  const clash = await col.findOne({ $or: [{ code: p.code }, { name: { $regex: `^${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } }], ...(id ? { _id: { $ne: new ObjectId(id) } } : {}) });
  if (clash) throw new HttpError(409, "A plan with this code or name already exists");
  const now = new Date();
  if (id) {
    const old = await col.findOneAndUpdate({ _id: new ObjectId(id) }, { $set: { ...p, updatedAt: now } }, { returnDocument: "before" });
    if (!old) throw new HttpError(404, "Plan not found");
    if (old["code"] !== p.code) await db.collection("users").updateMany({ subscription_id: old["code"] }, { $set: { subscription_id: p.code } });
    await logActivity(db, { telegramId: owner, action: "plan_update", meta: { code: p.code, priceFrom: old["price"], priceTo: p.price } });
    return { _id: id, ...p };
  }
  const r = await col.insertOne({ ...p, createdAt: now, updatedAt: now });
  await logActivity(db, { telegramId: owner, action: "plan_create", meta: { code: p.code, price: p.price } });
  return { _id: String(r.insertedId), ...p };
}

export async function deletePlan(db: Db, id: ObjectId, owner: number) {
  const p = await db.collection("plans").findOne({ _id: id });
  if (!p) throw new HttpError(404, "Plan not found");
  if (p["code"] === "free") throw new HttpError(400, "The Free plan is the fallback for expired users and cannot be deleted");
  const users = await db.collection("users").countDocuments({ subscription_id: p["code"] });
  if (users) throw new HttpError(409, `${users} user(s) are on this plan — deactivate it instead, or move them first`);
  await db.collection("plans").deleteOne({ _id: id });
  await logActivity(db, { telegramId: owner, action: "plan_delete", meta: { code: p["code"] } });
}

export async function duplicatePlan(db: Db, id: ObjectId, owner: number) {
  const p = await db.collection("plans").findOne({ _id: id });
  if (!p) throw new HttpError(404, "Plan not found");
  let n = 1; let code = `${p["code"]}-copy`.slice(0, 32);
  while (await db.collection("plans").findOne({ code })) code = `${String(p["code"]).slice(0, 24)}-copy${++n}`;
  const { _id, createdAt, updatedAt, ...rest } = p;
  void _id; void createdAt; void updatedAt;
  return savePlan(db, { ...rest, code, name: `${p["name"]} Copy${n > 1 ? ` ${n}` : ""}`, active: false }, owner);
}

export async function setPlansActive(db: Db, ids: ObjectId[], active: boolean, owner: number) {
  const r = await db.collection("plans").updateMany({ _id: { $in: ids } }, { $set: { active, updatedAt: new Date() } });
  await logActivity(db, { telegramId: owner, action: active ? "plan_activate" : "plan_deactivate", meta: { count: r.modifiedCount } });
  return r.modifiedCount;
}

/* ---------- subscriptions ---------- */
async function revertToFree(db: Db, telegramId: number) {
  await db.collection("users").updateOne({ telegram_id: telegramId }, { $set: { subscription_id: "free", subscription_expires_at: null, updated_at: new Date() } });
}

/** Expires due subscriptions (optionally for one user). Auto-renew charges the wallet once per period when the balance covers it. */
export async function processExpiries(db: Db, telegramId?: number) {
  const now = new Date();
  const due = await db.collection("subscriptions").find({ status: "active", endsAt: { $lte: now }, ...(telegramId ? { telegramId } : {}) }).limit(200).toArray();
  let expired = 0; let renewed = 0;
  for (const s of due) {
    const tg = Number(s["telegramId"]);
    const plan = s["autoRenew"] ? await db.collection("plans").findOne({ code: s["planCode"], active: true }) : null;
    if (plan) {
      const price = Number(plan["price"]); const key = `renew:${String(s["_id"])}:${new Date(s["endsAt"]).toISOString()}`;
      const claim = await db.collection("subscriptions").updateOne({ _id: s["_id"], status: "active", endsAt: s["endsAt"] }, { $set: { renewing: key } });
      if (claim.modifiedCount && (price === 0 || (await moveBalance(db, tg, -price)))) {
        const endsAt = new Date(now.getTime() + Number(plan["durationDays"]) * 86400000);
        if (price > 0) await ledger(db, { idempotencyKey: key, telegramId: tg, amount: -price, type: "plan_purchase", ref: String(plan["code"]), reason: "Auto renew" });
        await db.collection("subscriptions").updateOne({ _id: s["_id"] }, { $set: { endsAt }, $unset: { renewing: "" }, $push: { renewals: { at: now, endsAt, price, auto: true } } } as Document);
        await db.collection("users").updateOne({ telegram_id: tg }, { $set: { subscription_expires_at: endsAt } });
        renewed++; continue;
      }
    }
    const r = await db.collection("subscriptions").updateOne({ _id: s["_id"], status: "active" }, { $set: { status: "expired", endedAt: now }, $unset: { renewing: "" } });
    if (r.modifiedCount) { await revertToFree(db, tg); await logActivity(db, { telegramId: tg, action: "subscription_expired", meta: { plan: s["planCode"] } }); expired++; }
  }
  // Users whose plan date passed without a subscription record (e.g. set before Step 3)
  const stale = await db.collection("users").find({ subscription_id: { $ne: "free" }, subscription_expires_at: { $lte: now }, ...(telegramId ? { telegram_id: telegramId } : {}) }, { projection: { telegram_id: 1 } }).limit(200).toArray();
  for (const u of stale) { await revertToFree(db, Number(u["telegram_id"])); expired++; }
  return { expired, renewed };
}

export async function mySubscription(db: Db, telegramId: number) {
  await processExpiries(db, telegramId);
  const [user, active, history, wallet] = await Promise.all([
    db.collection("users").findOne({ telegram_id: telegramId }),
    db.collection("subscriptions").findOne({ telegramId, status: "active" }),
    db.collection("subscriptions").find({ telegramId }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("wallets").findOne({ telegramId }),
  ]);
  if (!user) throw new HttpError(404, "User not found");
  return { planCode: String(user["subscription_id"] ?? "free"), expiresAt: user["subscription_expires_at"] ?? null, active: active ? toId(active) : null, history: history.map(toId), balance: Number(wallet?.["balance"] ?? 0) };
}

/** User buys, renews or upgrades from their wallet. The wallet holds only verified deposits, so the plan activates only after verified payment. */
export async function userSubscriptionAction(db: Db, telegramId: number, a: { action: string; planCode?: string | undefined; autoRenew?: boolean | undefined; idempotencyKey: string }) {
  await processExpiries(db, telegramId);
  const subs = db.collection("subscriptions");
  const current = await subs.findOne({ telegramId, status: "active" });
  if (a.action === "cancel" || a.action === "auto_renew") {
    if (!current) throw new HttpError(400, "No active paid subscription");
    const autoRenew = a.action === "auto_renew" ? !!a.autoRenew : false;
    await subs.updateOne({ _id: current["_id"] }, { $set: { autoRenew, ...(a.action === "cancel" ? { cancelledAt: new Date() } : {}) } });
    await logActivity(db, { telegramId, action: a.action === "cancel" ? "subscription_cancel" : "subscription_auto_renew", meta: { autoRenew } });
    return { ok: true, autoRenew, endsAt: current["endsAt"] };
  }
  const code = a.action === "renew" ? String(current?.["planCode"] ?? "") : a.planCode;
  if (!code) throw new HttpError(400, "Choose a plan");
  const plan = await db.collection("plans").findOne({ code, active: true });
  if (!plan) throw new HttpError(404, "This plan is not available");
  const price = Number(plan["price"]);
  if (price <= 0) throw new HttpError(400, "Free plan needs no purchase — cancel your paid plan to return to Free when it ends");
  if (plan["currency"] && plan["currency"] !== "INR") throw new HttpError(400, "Only INR plans can be paid from the wallet");
  const curPlan = current ? await db.collection("plans").findOne({ code: current["planCode"] }) : null;
  let period;
  try { period = subscriptionPeriod(a.action as "purchase" | "renew" | "upgrade", current ? { planCode: String(current["planCode"]), endsAt: new Date(current["endsAt"]), price: Number(curPlan?.["price"] ?? 0) } : null, { code, price, durationDays: Number(plan["durationDays"]) }); }
  catch (e) { throw new HttpError(400, e instanceof Error ? e.message : "Invalid action"); }

  const key = `sub:${telegramId}:${a.idempotencyKey}`;
  if (await db.collection("transactions").findOne({ idempotencyKey: key })) throw new HttpError(409, "Already processed");
  const debited = await moveBalance(db, telegramId, -price);
  if (!debited) throw new HttpError(402, `Insufficient wallet balance — ₹${price} needed`);
  try { await ledger(db, { idempotencyKey: key, telegramId, amount: -price, type: "plan_purchase", ref: code, reason: a.action }); }
  catch (e) { await moveBalance(db, telegramId, price); if (isDup(e)) throw new HttpError(409, "Already processed"); throw e; }

  const now = new Date();
  if (a.action === "renew" && current) {
    await subs.updateOne({ _id: current["_id"] }, { $set: { endsAt: period.endsAt }, $unset: { cancelledAt: "" }, $push: { renewals: { at: now, endsAt: period.endsAt, price } } } as Document);
  } else {
    if (current) await subs.updateOne({ _id: current["_id"] }, { $set: { status: a.action === "upgrade" ? "upgraded" : "replaced", endedAt: now } });
    await subs.insertOne({ telegramId, planCode: code, status: "active", startsAt: period.startsAt, endsAt: period.endsAt, price, autoRenew: false, source: a.action, idempotencyKey: key, createdAt: now });
  }
  await db.collection("users").updateOne({ telegram_id: telegramId }, { $set: { subscription_id: code, subscription_expires_at: period.endsAt, updated_at: now } });
  await logActivity(db, { telegramId, action: `subscription_${a.action}`, meta: { plan: code, price } });
  await safeAutoNotify(db, { event: "subscription_activated", userId: telegramId, key: `${key}:${period.endsAt.toISOString()}`, vars: { plan: code, ends_at: period.endsAt.toISOString().slice(0, 10) } });
  return { planCode: code, endsAt: period.endsAt, balance: Number(debited["balance"]) };
}

export async function ownerSubscriptionAction(db: Db, owner: number, a: { telegramId: number; action: string; planCode?: string | undefined; days?: number | undefined; reason: string }) {
  const tg = a.telegramId; const now = new Date(); const subs = db.collection("subscriptions");
  if (!(await db.collection("users").findOne({ telegram_id: tg }))) throw new HttpError(404, "User not found");
  const current = await subs.findOne({ telegramId: tg, status: "active" });
  if (a.action === "cancel_now") {
    if (current) await subs.updateOne({ _id: current["_id"] }, { $set: { status: "cancelled", endedAt: now, cancelledBy: owner } });
    await revertToFree(db, tg);
  } else if (a.action === "extend") {
    if (!current) throw new HttpError(400, "User has no active subscription to extend");
    const endsAt = new Date(new Date(current["endsAt"]).getTime() + (a.days ?? 30) * 86400000);
    await subs.updateOne({ _id: current["_id"] }, { $set: { endsAt }, $push: { renewals: { at: now, endsAt, price: 0, by: owner } } } as Document);
    await db.collection("users").updateOne({ telegram_id: tg }, { $set: { subscription_expires_at: endsAt } });
  } else {
    const plan = await db.collection("plans").findOne({ code: a.planCode });
    if (!plan) throw new HttpError(404, "Plan not found");
    const endsAt = new Date(now.getTime() + (a.days ?? Number(plan["durationDays"])) * 86400000);
    if (current) await subs.updateOne({ _id: current["_id"] }, { $set: { status: "replaced", endedAt: now } });
    await subs.insertOne({ telegramId: tg, planCode: plan["code"], status: "active", startsAt: now, endsAt, price: 0, autoRenew: false, source: "owner_grant", by: owner, createdAt: now });
    await db.collection("users").updateOne({ telegram_id: tg }, { $set: { subscription_id: plan["code"], subscription_expires_at: endsAt } });
    await safeAutoNotify(db, { event: "subscription_activated", userId: tg, key: `grant:${now.getTime()}:${String(plan["code"])}`, vars: { plan: String(plan["code"]), ends_at: endsAt.toISOString().slice(0, 10) } });
  }
  await logActivity(db, { telegramId: owner, action: `owner_subscription_${a.action}`, meta: { user: tg, plan: a.planCode, days: a.days, reason: a.reason } });
  return { ok: true };
}

export async function listSubscriptions(db: Db, view: string, telegramId?: number) {
  await processExpiries(db);
  const now = new Date();
  const filter: Document = telegramId ? { telegramId } : {};
  if (view === "expired") filter["status"] = "expired";
  if (view === "renewals") Object.assign(filter, { status: "active", endsAt: { $gte: now, $lte: new Date(now.getTime() + 14 * 86400000) } });
  if (view === "active") filter["status"] = "active";
  const items = await db.collection("subscriptions").find(filter).sort(view === "renewals" ? { endsAt: 1 } : { createdAt: -1 }).limit(200).toArray();
  const users = new Map((await db.collection("users").find({ telegram_id: { $in: items.map((s) => s["telegramId"]) } }, { projection: { telegram_id: 1, username: 1 } }).toArray()).map((u) => [u["telegram_id"], u["username"]]));
  return items.map((s) => ({ ...toId(s), username: users.get(s["telegramId"]) ?? null }));
}

/* ---------- gateways ---------- */
export function gatewayStatus(g: GatewayInput) {
  if (g.verification === "telegram_stars") {
    const ok = !!process.env["TELEGRAM_BOT_TOKEN"] && !!process.env["TELEGRAM_WEBHOOK_SECRET"];
    return { connected: ok, status: ok ? "Verified by Telegram (webhook must be registered)" : "Not connected — TELEGRAM_BOT_TOKEN missing" };
  }
  if (g.verification === "webhook_hmac") {
    const ok = !!g.secretEnvName && !!process.env[g.secretEnvName];
    return { connected: ok, status: ok ? "Signed webhook verification ready" : `Not connected — secret ${g.secretEnvName ?? "(none set)"} missing` };
  }
  return { connected: true, status: "Owner verifies each payment manually" };
}
export async function listGateways(db: Db, onlyEnabled = false) {
  const col = db.collection("payment_gateways");
  if (!(await col.estimatedDocumentCount())) await col.insertMany(defaultGateways.map((g) => ({ ...g, createdAt: new Date() }))).catch((e) => { if (!isDup(e)) throw e; });
  const items = await col.find(onlyEnabled ? { enabled: true } : {}).sort({ sortOrder: 1 }).toArray();
  return items.map((d) => { const g = gatewayInput.parse({ ...d, secretEnvName: d["secretEnvName"] ?? undefined }); return { ...g, ...gatewayStatus(g) }; });
}
export async function saveGateway(db: Db, raw: unknown, owner: number) {
  const g = gatewayInput.parse(raw);
  await db.collection("payment_gateways").updateOne({ key: g.key }, { $set: { ...g, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
  await logActivity(db, { telegramId: owner, action: "gateway_save", meta: { key: g.key, enabled: g.enabled } });
  return { ...g, ...gatewayStatus(g) };
}
export async function deleteGateway(db: Db, key: string, owner: number) {
  if (defaultGateways.some((g) => g.key === key)) throw new HttpError(400, "Built-in gateways can be turned off but not deleted");
  const r = await db.collection("payment_gateways").deleteOne({ key });
  if (!r.deletedCount) throw new HttpError(404, "Gateway not found");
  await logActivity(db, { telegramId: owner, action: "gateway_delete", meta: { key } });
}

/* ---------- payments ---------- */
/** Marks a pending payment successful and credits the wallet exactly once (status guard + unique ledger key). */
export async function creditPayment(db: Db, id: ObjectId, verifiedBy: string, extra: Document = {}) {
  const p = await db.collection("payments").findOneAndUpdate({ _id: id, status: "pending" }, { $set: { status: "success", verifiedBy, verifiedAt: new Date(), ...extra } }, { returnDocument: "after" });
  if (!p) return null;
  const tg = Number(p["telegramId"]); const amount = Number(p["amount"]);
  try { await ledger(db, { idempotencyKey: `pay:${String(p["_id"])}`, telegramId: tg, amount, type: "deposit", ref: String(p["_id"]), gateway: String(p["gateway"] ?? "") }); }
  catch (e) { if (isDup(e)) return p; throw e; }
  await moveBalance(db, tg, amount);
  // Referral commissions come only from this verified path; failures are logged, never block the deposit.
  try { const { recordDepositCommissions } = await import("./referrals.server"); await recordDepositCommissions(db, p); }
  catch (e) { console.error("Referral commission error:", e instanceof Error ? e.message : e); await db.collection("system_logs").insertOne({ level: "error", message: "referral_commission_failed", meta: { paymentId: String(p["_id"]) }, createdAt: new Date() }); }
  await logActivity(db, { telegramId: tg, action: "payment_success", meta: { id: String(p["_id"]), amount, verifiedBy } });
  await safeAutoNotify(db, { event: "payment_success", userId: tg, key: String(p["_id"]), vars: { amount } });
  return p;
}
export async function failPayment(db: Db, id: ObjectId, reason: string, extra: Document = {}) {
  const p = await db.collection("payments").findOneAndUpdate({ _id: id, status: "pending" }, { $set: { status: "failed", failReason: reason, decidedAt: new Date(), ...extra } }, { returnDocument: "after" });
  if (p) await safeAutoNotify(db, { event: "payment_failed", userId: Number(p["telegramId"]), key: String(p["_id"]), vars: { amount: Number(p["amount"]), reason } });
  return p;
}

/* ---------- withdrawals ---------- */
export async function getWithdrawalRules(db: Db): Promise<WithdrawalRules> {
  const d = await db.collection("app_settings").findOne({ key: "withdrawal_rules" });
  const r = withdrawalRulesSchema.safeParse(d?.["values"] ?? {});
  return r.success ? r.data : defaultWithdrawalRules;
}
export async function saveWithdrawalRules(db: Db, raw: unknown, owner: number) {
  const r = withdrawalRulesSchema.parse(raw);
  await db.collection("app_settings").updateOne({ key: "withdrawal_rules" }, { $set: { values: r, updatedAt: new Date() } }, { upsert: true });
  await logActivity(db, { telegramId: owner, action: "withdrawal_rules_update", meta: r });
  return r;
}

/** Holds the full amount atomically before the request becomes pending; the Owner then approves, completes or rejects it. */
export async function requestWithdrawal(db: Db, telegramId: number, input: { amount: number; method: string; destination: string; idempotencyKey: string }) {
  let q;
  try { q = withdrawalQuote(input.amount, input.method, await getWithdrawalRules(db)); }
  catch (e) { throw new HttpError(400, e instanceof Error ? e.message : "Invalid withdrawal"); }
  const col = db.collection("withdrawals"); const key = `wd:${telegramId}:${input.idempotencyKey}`;
  let id: ObjectId;
  try { id = (await col.insertOne({ telegramId, ...input, idempotencyKey: key, fee: q.fee, payout: q.payout, status: "holding", createdAt: new Date() })).insertedId; }
  catch (e) { if (isDup(e)) throw new HttpError(409, "This request was already submitted"); throw e; }
  const held = await db.collection("wallets").updateOne({ telegramId, balance: { $gte: q.amount } }, { $inc: { balance: -q.amount, held: q.amount }, $set: { updatedAt: new Date() } });
  if (!held.modifiedCount) { await col.updateOne({ _id: id }, { $set: { status: "failed", failReason: "Insufficient balance" } }); throw new HttpError(400, "Insufficient balance"); }
  await col.updateOne({ _id: id }, { $set: { status: "pending" } });
  await logActivity(db, { telegramId, action: "withdrawal_request", meta: { amount: q.amount, fee: q.fee, method: input.method } });
  return { _id: String(id), status: "pending", ...q };
}

/** pending → processing (approve) → completed; pending/processing → rejected refunds the hold. Each step is status-guarded. */
export async function decideWithdrawal(db: Db, id: ObjectId, owner: number, d: { action: string; note?: string | undefined; payoutRef?: string | undefined }) {
  const from = d.action === "approve" ? ["pending"] : d.action === "complete" ? ["processing"] : ["pending", "processing"];
  const to = d.action === "approve" ? "processing" : d.action === "complete" ? "completed" : "rejected";
  if (d.action === "complete" && !d.payoutRef) throw new HttpError(400, "Enter the payout reference (UTR / transaction hash) after paying the user");
  const w = await db.collection("withdrawals").findOneAndUpdate({ _id: id, status: { $in: from } },
    { $set: { status: to, [`${to}At`]: new Date(), decidedBy: owner, ...(d.note ? { note: d.note } : {}), ...(d.payoutRef ? { payoutRef: d.payoutRef } : {}) } }, { returnDocument: "after" });
  if (!w) throw new HttpError(409, `Only ${from.join(" or ")} withdrawals can be ${to}`);
  const tg = Number(w["telegramId"]); const amount = Number(w["amount"]);
  if (to === "completed") {
    await db.collection("wallets").updateOne({ telegramId: tg }, { $inc: { held: -amount }, $set: { updatedAt: new Date() } });
    await ledger(db, { idempotencyKey: `wd:${String(w["_id"])}:completed`, telegramId: tg, amount: -amount, type: "withdrawal", ref: String(w["_id"]), by: owner, reason: `Payout ₹${w["payout"]} (fee ₹${w["fee"]})` });
  }
  if (to === "rejected") await db.collection("wallets").updateOne({ telegramId: tg }, { $inc: { held: -amount, balance: amount }, $set: { updatedAt: new Date() } });
  await logActivity(db, { telegramId: owner, action: `withdrawal_${d.action}`, meta: { id: String(w["_id"]), amount } });
  return toId(w);
}

/* ---------- reports ---------- */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export async function walletOverview(db: Db, q: { q?: string | undefined; status?: string | undefined }) {
  const match: Document = {};
  if (q.q) {
    const s = q.q.replace(/^@/, "");
    if (/^\d{1,16}$/.test(s)) match["telegramId"] = Number(s);
    else if (/^[a-f0-9]{24}$/.test(s)) match["_id"] = new ObjectId(s);
    else {
      const ids = (await db.collection("users").find({ username: new RegExp(escapeRe(s), "i") }, { projection: { telegram_id: 1 } }).limit(50).toArray()).map((u) => u["telegram_id"]);
      match["telegramId"] = { $in: ids };
    }
  }
  const [payments, withdrawals, txs, totals, pTotals, wTotals] = await Promise.all([
    db.collection("payments").find(match).sort({ createdAt: -1 }).limit(200).toArray(),
    db.collection("withdrawals").find({ ...match, status: { $ne: "holding" } }).sort({ createdAt: -1 }).limit(200).toArray(),
    db.collection("transactions").find({ ...match, type: { $nin: ["deposit", "withdrawal"] } }).sort({ createdAt: -1 }).limit(200).toArray(),
    db.collection("wallets").aggregate([{ $group: { _id: null, balance: { $sum: "$balance" }, held: { $sum: "$held" } } }]).toArray(),
    db.collection("payments").aggregate([{ $group: { _id: "$status", n: { $sum: 1 }, amount: { $sum: "$amount" } } }]).toArray(),
    db.collection("withdrawals").aggregate([{ $group: { _id: "$status", n: { $sum: 1 }, amount: { $sum: "$amount" } } }]).toArray(),
  ]);
  const ids = [...new Set([...payments, ...withdrawals, ...txs].map((d) => d["telegramId"]))];
  const names = new Map((await db.collection("users").find({ telegram_id: { $in: ids } }, { projection: { telegram_id: 1, username: 1 } }).toArray()).map((u) => [u["telegram_id"], u["username"]]));
  const who = (tg: unknown) => (names.get(tg) ? `@${names.get(tg)}` : String(tg));
  const rows = [
    ...payments.map((p) => ({ id: String(p["_id"]), kind: "payment" as const, telegramId: Number(p["telegramId"]), user: who(p["telegramId"]), type: "Deposit", amount: Number(p["amount"]), gateway: String(p["gateway"] ?? p["method"] ?? ""), status: String(p["status"]), date: p["createdAt"], note: p["reference"] ?? p["failReason"] ?? null })),
    ...withdrawals.map((w) => ({ id: String(w["_id"]), kind: "withdrawal" as const, telegramId: Number(w["telegramId"]), user: who(w["telegramId"]), type: "Withdrawal", amount: -Number(w["amount"]), gateway: String(w["method"]), status: String(w["status"]), date: w["createdAt"], note: `To ${w["destination"]} · fee ₹${w["fee"] ?? 0} · payout ₹${w["payout"] ?? w["amount"]}${w["payoutRef"] ? ` · ref ${w["payoutRef"]}` : ""}` })),
    ...txs.map((t) => ({ id: String(t["_id"]), kind: "ledger" as const, telegramId: Number(t["telegramId"]), user: who(t["telegramId"]), type: String(t["type"]).replace(/_/g, " "), amount: Number(t["amount"]), gateway: t["type"] === "plan_purchase" ? "Wallet" : "Admin", status: "success", date: t["createdAt"], note: t["reason"] ?? t["ref"] ?? null })),
  ].filter((r) => !q.status || r.status === q.status).sort((a, b) => new Date(b.date as Date).getTime() - new Date(a.date as Date).getTime());
  const sum = (arr: Document[], st: string[]) => arr.filter((x) => st.includes(String(x["_id"]))).reduce<{ n: number; amount: number }>((s, x) => ({ n: s.n + Number(x["n"]), amount: s.amount + Number(x["amount"]) }), { n: 0, amount: 0 });
  const wallets = await db.collection("wallets").find({}).sort({ balance: -1 }).limit(200).toArray();
  const wn = new Map((await db.collection("users").find({ telegram_id: { $in: wallets.map((w) => w["telegramId"]) } }, { projection: { telegram_id: 1, username: 1 } }).toArray()).map((u) => [u["telegram_id"], u["username"]]));
  return {
    rows,
    stats: { totalBalance: Number(totals[0]?.["balance"] ?? 0), totalHeld: Number(totals[0]?.["held"] ?? 0), deposits: sum(pTotals, ["success"]), pendingPayments: sum(pTotals, ["pending"]), failedPayments: sum(pTotals, ["failed"]),
      withdrawals: sum(wTotals, ["completed"]), pendingWithdrawals: sum(wTotals, ["pending", "processing"]) },
    wallets: wallets.map((w) => ({ telegramId: Number(w["telegramId"]), username: wn.get(w["telegramId"]) ?? null, balance: Number(w["balance"] ?? 0), held: Number(w["held"] ?? 0) })),
  };
}

export async function myWallet(db: Db, telegramId: number) {
  const [wallet, payments, withdrawals, txs, gateways, rules] = await Promise.all([
    db.collection("wallets").findOne({ telegramId }),
    db.collection("payments").find({ telegramId }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("withdrawals").find({ telegramId, status: { $ne: "holding" } }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("transactions").find({ telegramId }).sort({ createdAt: -1 }).limit(100).toArray(),
    listGateways(db, true), getWithdrawalRules(db),
  ]);
  const added = txs.filter((t) => t["type"] === "deposit").reduce((s, t) => s + Number(t["amount"]), 0);
  const spent = txs.filter((t) => Number(t["amount"]) < 0).reduce((s, t) => s - Number(t["amount"]), 0);
  const rows = [
    ...payments.map((p) => ({ id: String(p["_id"]), type: "Deposit", amount: Number(p["amount"]), method: String(p["gateway"] ?? p["method"] ?? ""), status: String(p["status"]), date: p["createdAt"] })),
    ...withdrawals.map((w) => ({ id: String(w["_id"]), type: "Withdrawal", amount: -Number(w["amount"]), method: String(w["method"]), status: String(w["status"]), date: w["createdAt"] })),
    ...txs.filter((t) => !["deposit", "withdrawal"].includes(String(t["type"]))).map((t) => ({ id: String(t["_id"]), type: String(t["type"]).replace(/_/g, " "), amount: Number(t["amount"]), method: t["type"] === "plan_purchase" ? "Wallet" : "Admin", status: "success", date: t["createdAt"] })),
  ].sort((a, b) => new Date(b.date as Date).getTime() - new Date(a.date as Date).getTime());
  return { balance: Number(wallet?.["balance"] ?? 0), held: Number(wallet?.["held"] ?? 0), totalAdded: added, totalSpent: spent, rows,
    gateways: gateways.map((g) => ({ key: g.key, name: g.name, detail: g.detail, verification: g.verification, connected: g.connected, minAmount: g.minAmount, maxAmount: g.maxAmount })),
    withdrawalRules: rules };
}

export { isExpired };

/* Default plans (Owner-chosen prices/limits; edit later in Plans). Inserted only when the code is missing — never overwrites edits. */
const U = 100000000;
export const DEFAULT_PLANS: PlanInput[] = [
  { code: "free", name: "Free", description: "", price: 0, currency: "INR", durationDays: 3650, limits: { dailyMessages: 100, monthlyMessages: 3000, accounts: 1, groups: 10, forwardingTasks: 1, scheduledTasks: 1 }, features: [], sortOrder: 0, badge: "", tier: "free", active: true },
  { code: "basic", name: "Basic", description: "", price: 199, currency: "INR", durationDays: 30, limits: { dailyMessages: 1000, monthlyMessages: 30000, accounts: 5, groups: 1000, forwardingTasks: 10, scheduledTasks: 10 }, features: ["Multi Account Support", "Scheduler / Auto Forward"], sortOrder: 1, badge: "", tier: "basic", active: true },
  { code: "pro", name: "Pro", description: "", price: 499, currency: "INR", durationDays: 30, limits: { dailyMessages: 10000, monthlyMessages: 300000, accounts: 50, groups: U, forwardingTasks: 50, scheduledTasks: 50 }, features: ["High Speed Forwarding", "Multi Account Support", "Scheduler / Auto Forward", "Parallel Sending", "Priority Support"], sortOrder: 2, badge: "Most Popular", tier: "pro", active: true },
  { code: "ultra", name: "Ultra", description: "", price: 999, currency: "INR", durationDays: 30, limits: { dailyMessages: U, monthlyMessages: U, accounts: U, groups: U, forwardingTasks: U, scheduledTasks: U }, features: [...featureKeys], sortOrder: 3, badge: "", tier: "premium", active: true },
];
export async function seedDefaultPlans(db: Db) {
  const now = new Date(); const added: string[] = [];
  for (const p of DEFAULT_PLANS) {
    const r = await db.collection("plans").updateOne({ code: p.code }, { $setOnInsert: { ...p, createdAt: now, updatedAt: now } }, { upsert: true });
    if (r.upsertedCount) added.push(p.code);
  }
  return added;
}
