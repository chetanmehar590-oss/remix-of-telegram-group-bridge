// MongoDB referral operations. Attribution only happens for brand-new users; rewards have unique keys,
// are created only from verified deposits or attribution, and credit wallets only on Owner approval in a transaction.
import { ObjectId, type Db, type Document } from "mongodb";
import { safeAutoNotify } from "../../../worker/notification-core.mjs";
import { HttpError } from "./http.server";
import { buildChain, defaultReferralSettings, depositRewards, levelRate, referralCodeFor, referralLink, referralSettingsSchema, signupReward, type Beneficiary, type ReferralSettings } from "./referrals";

const BOT = "AdsFarming_bot";
const isDup = (e: unknown) => (e as { code?: unknown })?.code === 11000;
const DAY = 86400000;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function getReferralSettings(db: Db): Promise<ReferralSettings> {
  const doc = await db.collection("referral_settings").findOne({ key: "global" });
  const parsed = referralSettingsSchema.safeParse({ ...defaultReferralSettings, ...(doc?.["value"] ?? {}) });
  return parsed.success ? parsed.data : defaultReferralSettings;
}
export async function saveReferralSettings(db: Db, raw: unknown, owner: number) {
  const prev = await getReferralSettings(db);
  const value = referralSettingsSchema.parse({ ...prev, ...(raw as object) });
  await db.collection("referral_settings").updateOne({ key: "global" }, { $set: { value, updatedAt: new Date(), updatedBy: owner } }, { upsert: true });
  await db.collection("activity_logs").insertOne({ telegramId: owner, action: "owner:referral_settings", meta: { before: prev, after: value }, createdAt: new Date() });
  return value;
}

async function earnedLast30(db: Db, telegramId: number) {
  const [r] = await db.collection("rewards").aggregate([{ $match: { telegramId, status: { $in: ["pending", "approved"] }, createdAt: { $gte: new Date(Date.now() - 30 * DAY) } } }, { $group: { _id: null, t: { $sum: "$amount" } } }]).toArray();
  return Number(r?.["t"] ?? 0);
}
async function beneficiary(db: Db, telegramId: number, level: 1 | 2 | 3): Promise<Beneficiary> {
  const u = await db.collection("users").findOne({ telegram_id: telegramId }, { projection: { account_status: 1, subscription_id: 1 } });
  return { telegramId, level, active: u?.["account_status"] === "active", plan: String(u?.["subscription_id"] ?? "free"), earnedLast30: await earnedLast30(db, telegramId) };
}
async function insertReward(db: Db, s: ReferralSettings, r: Document & { key: string; telegramId: number; amount: number }) {
  const now = new Date();
  try {
    const { insertedId } = await db.collection("rewards").insertOne({ ...r, status: "pending", createdAt: now, expiresAt: new Date(now.getTime() + s.rewardValidityDays * DAY) });
    await db.collection("referral_transactions").insertOne({ rewardId: String(insertedId), key: r.key, event: "created", telegramId: r.telegramId, amount: r.amount, createdAt: now });
    return true;
  } catch (e) { if (isDup(e)) return false; throw e; }
}

/** Links a brand-new user to the owner of `code` (up to 3 levels). Returns the number of levels recorded. */
export async function attributeNewUser(db: Db, newUser: number, code: string | null) {
  if (!code) return 0;
  const s = await getReferralSettings(db);
  if (!s.enabled) return 0;
  const ref = await db.collection("users").findOne({ referral_code: code }, { projection: { telegram_id: 1, account_status: 1 } });
  const direct = Number(ref?.["telegram_id"]);
  if (!ref || !direct || direct === newUser || ref["account_status"] === "banned") return 0;
  // Only set once, only on a user without an existing referrer.
  const claimed = await db.collection("users").updateOne({ telegram_id: newUser, referred_by: { $exists: false } }, { $set: { referred_by: direct, referred_at: new Date() } });
  if (!claimed.modifiedCount) return 0;
  const ups = new Map<number, number | null>();
  for (let cur = direct, i = 0; i < 3; i++) {
    const u = await db.collection("users").findOne({ telegram_id: cur }, { projection: { referred_by: 1 } });
    const next = u?.["referred_by"] == null ? null : Number(u["referred_by"]);
    ups.set(cur, next); if (next == null) break; cur = next;
  }
  const chain = buildChain(newUser, direct, (id) => ups.get(id) ?? null).slice(0, s.multiLevel ? 3 : 1);
  const now = new Date();
  let n = 0;
  for (const [i, referrer] of chain.entries()) {
    try { await db.collection("referrals").insertOne({ referrerTelegramId: referrer, referredTelegramId: newUser, level: i + 1, code, status: "active", qualified: false, createdAt: now }); n++; }
    catch (e) { if (!isDup(e)) throw e; }
  }
  const b = await beneficiary(db, direct, 1);
  const bonus = signupReward(s, b);
  if (bonus > 0) await insertReward(db, s, { key: `signup:${newUser}`, telegramId: direct, sourceTelegramId: newUser, type: "signup", level: 1, rate: 0, baseAmount: 0, amount: bonus });
  if (s.enabled && s.rewardsEnabled && b.active) {
    const count = await db.collection("referrals").countDocuments({ referrerTelegramId: direct, level: 1, status: "active" });
    for (const m of s.milestones) if (count >= m.invites && m.bonus > 0)
      await insertReward(db, s, { key: `milestone:${direct}:${m.invites}`, telegramId: direct, type: "milestone", level: 1, rate: 0, baseAmount: m.invites, amount: Math.min(m.bonus, s.maxRewardAmount) });
  }
  await db.collection("activity_logs").insertOne({ telegramId: newUser, action: "referral:attributed", meta: { referrer: direct, levels: n }, createdAt: now });
  return n;
}

/** Called after creditPayment marks a deposit verified. Unique reward keys make retries harmless. */
export async function recordDepositCommissions(db: Db, payment: Document) {
  const payer = Number(payment["telegramId"]); const amount = Number(payment["amount"]); const pid = String(payment["_id"]);
  const s = await getReferralSettings(db);
  const links = await db.collection("referrals").find({ referredTelegramId: payer, status: "active" }).sort({ level: 1 }).toArray();
  if (!links.length) return 0;
  const first = await db.collection("referrals").updateMany({ referredTelegramId: payer, qualified: false }, { $set: { qualified: true, qualifiedAt: new Date(), firstPaymentId: pid } });
  const isFirst = first.modifiedCount > 0;
  const chain = await Promise.all(links.map((l) => beneficiary(db, Number(l["referrerTelegramId"]), Number(l["level"]) as 1 | 2 | 3)));
  let n = 0;
  for (const r of depositRewards(s, amount, isFirst, chain))
    if (await insertReward(db, s, { key: `${r.type}:${pid}:L${r.level}`, telegramId: r.telegramId, sourceTelegramId: payer, paymentId: pid, type: r.type, level: r.level, rate: r.rate, baseAmount: r.baseAmount, amount: r.amount })) n++;
  return n;
}

export async function decideRewards(db: Db, owner: number, ids: string[], action: "approve" | "reject", note?: string) {
  const s = await getReferralSettings(db);
  const results: { id: string; status: string; error?: string }[] = [];
  for (const id of ids) {
    const _id = new ObjectId(id); const now = new Date();
    if (action === "reject") {
      const r = await db.collection("rewards").findOneAndUpdate({ _id, status: "pending" }, { $set: { status: "rejected", decidedAt: now, decidedBy: owner, note: note ?? "" } });
      if (r) await db.collection("referral_transactions").insertOne({ rewardId: id, event: "rejected", telegramId: r["telegramId"], amount: r["amount"], by: owner, createdAt: now });
      results.push(r ? { id, status: "rejected" } : { id, status: "skipped", error: "Not pending" }); continue;
    }
    if (!s.enabled || !s.rewardsEnabled) { results.push({ id, status: "skipped", error: "Referral rewards are disabled" }); continue; }
    const expired = await db.collection("rewards").updateOne({ _id, status: "pending", expiresAt: { $lte: now } }, { $set: { status: "expired", decidedAt: now } });
    if (expired.modifiedCount) { results.push({ id, status: "expired", error: "Reward validity has passed" }); continue; }
    const session = db.client.startSession();
    try {
      let done = false;
      await session.withTransaction(async () => {
        const r = await db.collection("rewards").findOneAndUpdate({ _id, status: "pending" }, { $set: { status: "approved", decidedAt: now, decidedBy: owner, note: note ?? "" } }, { session });
        if (!r) return;
        const tg = Number(r["telegramId"]); const amount = Number(r["amount"]);
        await db.collection("transactions").insertOne({ idempotencyKey: `reward:${id}`, telegramId: tg, amount, type: "referral_reward", ref: id, reason: String(r["type"]), by: owner, status: "success", createdAt: now }, { session });
        await db.collection("wallets").updateOne({ telegramId: tg }, { $inc: { balance: amount }, $set: { updatedAt: now }, $setOnInsert: { held: 0, createdAt: now } }, { upsert: true, session });
        await db.collection("referral_transactions").insertOne({ rewardId: id, event: "approved", telegramId: tg, amount, by: owner, createdAt: now }, { session });
        done = true;
      });
      results.push(done ? { id, status: "approved" } : { id, status: "skipped", error: "Not pending" });
      if (done) { const rw = await db.collection("rewards").findOne({ _id }); if (rw) await safeAutoNotify(db, { event: "referral_reward", userId: Number(rw["telegramId"]), key: id, vars: { amount: Number(rw["amount"]) } }); }
    } catch (e) { if (isDup(e)) results.push({ id, status: "skipped", error: "Already credited" }); else throw e; }
    finally { await session.endSession(); }
  }
  await db.collection("activity_logs").insertOne({ telegramId: owner, action: `owner:reward_${action}`, meta: { ids, results }, createdAt: new Date() });
  return results;
}

/* ---------- read models ---------- */
const name = (u: Document | undefined, id: number) => (u?.["username"] ? `@${String(u["username"])}` : String(id));
async function usersById(db: Db, ids: number[]) {
  const docs = await db.collection("users").find({ telegram_id: { $in: [...new Set(ids)] } }, { projection: { telegram_id: 1, username: 1, account_status: 1, referral_code: 1 } }).toArray();
  return new Map(docs.map((d) => [Number(d["telegram_id"]), d]));
}
async function mapLinks(db: Db, links: Document[]) {
  const ids = links.flatMap((l) => [Number(l["referrerTelegramId"]), Number(l["referredTelegramId"])]);
  const [users, invites] = await Promise.all([usersById(db, ids), db.collection("referrals").aggregate([{ $match: { referrerTelegramId: { $in: links.map((l) => Number(l["referredTelegramId"])) }, level: 1 } }, { $group: { _id: "$referrerTelegramId", n: { $sum: 1 } } }]).toArray()]);
  const inv = new Map(invites.map((i) => [Number(i["_id"]), Number(i["n"])]));
  return links.map((l) => { const rid = Number(l["referredTelegramId"]); const u = users.get(rid); return {
    id: String(l["_id"]), telegramId: rid, user: name(u, rid), referrerTelegramId: Number(l["referrerTelegramId"]), referrer: name(users.get(Number(l["referrerTelegramId"])), Number(l["referrerTelegramId"])),
    code: String(l["code"] ?? ""), level: Number(l["level"]) as 1 | 2 | 3, active: l["status"] === "active" && u?.["account_status"] === "active", qualified: !!l["qualified"], invites: inv.get(rid) ?? 0, joined: l["createdAt"] }; });
}
async function mapRewards(db: Db, rows: Document[]) {
  const users = await usersById(db, rows.flatMap((r) => [Number(r["telegramId"]), Number(r["sourceTelegramId"] ?? 0)]));
  return rows.map((r) => ({ id: String(r["_id"]), telegramId: Number(r["telegramId"]), user: name(users.get(Number(r["telegramId"])), Number(r["telegramId"])),
    source: r["sourceTelegramId"] ? name(users.get(Number(r["sourceTelegramId"])), Number(r["sourceTelegramId"])) : "", type: String(r["type"]), level: Number(r["level"] ?? 1),
    rate: Number(r["rate"] ?? 0), baseAmount: Number(r["baseAmount"] ?? 0), amount: Number(r["amount"]), status: String(r["status"]), note: String(r["note"] ?? ""), createdAt: r["createdAt"], expiresAt: r["expiresAt"] ?? null }));
}
function publicSettings(s: ReferralSettings) {
  return { ...s, rates: ([1, 2, 3] as const).map((l) => levelRate(s, l)) as [number, number, number] };
}

export async function myReferrals(db: Db, telegramId: number) {
  const s = await getReferralSettings(db);
  const me = await db.collection("users").findOne({ telegram_id: telegramId }, { projection: { referral_code: 1 } });
  let code = String(me?.["referral_code"] ?? "");
  if (!code) { code = referralCodeFor(telegramId); await db.collection("users").updateOne({ telegram_id: telegramId, referral_code: { $exists: false } }, { $set: { referral_code: code } }); }
  const [links, rewards] = await Promise.all([db.collection("referrals").find({ referrerTelegramId: telegramId }).sort({ createdAt: -1 }).limit(500).toArray(), db.collection("rewards").find({ telegramId }).sort({ createdAt: -1 }).limit(500).toArray()]);
  const refs = await mapLinks(db, links); const rws = await mapRewards(db, rewards);
  const sum = (st: string[]) => rws.filter((r) => st.includes(r.status)).reduce((a, r) => a + r.amount, 0);
  return { code, link: s.enabled && s.linksEnabled ? referralLink(BOT, code) : null, settings: publicSettings(s), referrals: refs, rewards: rws,
    stats: { total: refs.length, active: refs.filter((r) => r.active && r.qualified).length, pending: refs.filter((r) => !r.qualified).length, direct: refs.filter((r) => r.level === 1).length,
      earned: sum(["approved"]), pendingRewards: sum(["pending"]), available: sum(["approved"]) } };
}

export async function ownerReferralOverview(db: Db, q?: string) {
  const filter: Document = {};
  if (q) {
    const re = new RegExp(escapeRe(q), "i");
    const ids = (await db.collection("users").find({ $or: [{ username: re }, { referral_code: re }, ...(/^\d+$/.test(q) ? [{ telegram_id: Number(q) }] : [])] }, { projection: { telegram_id: 1 } }).limit(200).toArray()).map((u) => Number(u["telegram_id"]));
    filter["$or"] = [{ referrerTelegramId: { $in: ids } }, { referredTelegramId: { $in: ids } }, { code: re }];
  }
  const [links, totals, rewardTotals, settings] = await Promise.all([
    db.collection("referrals").find(filter).sort({ createdAt: -1 }).limit(500).toArray(),
    db.collection("referrals").aggregate([{ $group: { _id: null, total: { $sum: 1 }, active: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "active"] }, "$qualified"] }, 1, 0] } } } }]).toArray(),
    db.collection("rewards").aggregate([{ $group: { _id: "$status", t: { $sum: "$amount" }, n: { $sum: 1 } } }]).toArray(),
    getReferralSettings(db),
  ]);
  const referrals = await mapLinks(db, links);
  const rf: Document = q ? { $or: [{ telegramId: { $in: [...new Set(referrals.flatMap((r) => [r.telegramId, r.referrerTelegramId]))] } }, { sourceTelegramId: { $in: referrals.map((r) => r.telegramId) } }] } : {};
  const rewards = await mapRewards(db, await db.collection("rewards").find(rf).sort({ createdAt: -1 }).limit(500).toArray());
  const rt = new Map(rewardTotals.map((r) => [String(r["_id"]), { t: Number(r["t"]), n: Number(r["n"]) }]));
  return { settings, referrals, rewards, stats: { total: Number(totals[0]?.["total"] ?? 0), active: Number(totals[0]?.["active"] ?? 0), approved: rt.get("approved")?.t ?? 0, pendingAmount: rt.get("pending")?.t ?? 0, pending: rt.get("pending")?.n ?? 0 } };
}

export async function referralTree(db: Db, telegramId: number) {
  const upline: number[] = [];
  for (let cur: number | null = telegramId; upline.length < 3;) {
    const u: Document | null = await db.collection("users").findOne({ telegram_id: cur }, { projection: { referred_by: 1 } });
    cur = u?.["referred_by"] == null ? null : Number(u["referred_by"]); if (cur == null) break; upline.push(cur);
  }
  const down = await mapLinks(db, await db.collection("referrals").find({ referrerTelegramId: telegramId }).sort({ level: 1, createdAt: -1 }).limit(1000).toArray());
  const users = await usersById(db, upline);
  const rewards = await mapRewards(db, await db.collection("rewards").find({ telegramId }).sort({ createdAt: -1 }).limit(200).toArray());
  return { telegramId, upline: upline.map((id, i) => ({ level: i + 1, telegramId: id, user: name(users.get(id), id) })), downline: down, rewards };
}

export async function updateReferralLinks(db: Db, owner: number, ids: string[], action: "activate" | "deactivate" | "delete") {
  const _ids = ids.map((i) => new ObjectId(i));
  const r = action === "delete" ? await db.collection("referrals").deleteMany({ _id: { $in: _ids } }) : await db.collection("referrals").updateMany({ _id: { $in: _ids } }, { $set: { status: action === "activate" ? "active" : "inactive", updatedAt: new Date() } });
  await db.collection("activity_logs").insertOne({ telegramId: owner, action: `owner:referral_${action}`, meta: { ids }, createdAt: new Date() });
  return { changed: "deletedCount" in r ? r.deletedCount : r.modifiedCount };
}

export async function exportReferrals(db: Db, kind: "referrals" | "rewards") {
  if (kind === "rewards") return mapRewards(db, await db.collection("rewards").find({}).sort({ createdAt: -1 }).limit(20000).toArray());
  return mapLinks(db, await db.collection("referrals").find({}).sort({ createdAt: -1 }).limit(20000).toArray());
}
export function assertTg(v: string | undefined) { if (!v || !/^\d{1,15}$/.test(v)) throw new HttpError(400, "Invalid Telegram ID"); return Number(v); }
