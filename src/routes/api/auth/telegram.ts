import { safeAutoNotify } from "../../../../worker/notification-core.mjs";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, HttpError, readJson, SESSION_COOKIE } from "@/lib/backend/http.server";
import { logActivity, withDb } from "@/lib/backend/mongo.server";
import { loadSettings, registrationDecision } from "@/lib/backend/app-config.server";
import { attributeNewUser } from "@/lib/backend/referrals.server";
import { parseStartCode, referralCodeFor } from "@/lib/backend/referrals";
import { AuthError, isOwnerId, signSession, verifyInitData } from "@/lib/backend/telegram-auth";
import { assertNotReplayed, assertUserAllowed, createSession, loadSecuritySettings, loginGuard, recordLoginFailure } from "@/lib/backend/security.server";
import { ensureAuthorization } from "@/lib/backend/authorization.server";
import { clientIp, sha256Hex } from "@/lib/backend/security";

const body = z.object({ initData: z.string().min(10).max(4096) });

export const Route = createFileRoute("/api/auth/telegram")({
  server: {
    handlers: {
      POST: api(async ({ request }) => {
        const botToken = process.env["TELEGRAM_BOT_TOKEN"];
        const secret = process.env["SESSION_SECRET"];
        if (!botToken || !secret) throw new HttpError(503, "Telegram sign-in is not configured");
        const ip = clientIp(request.headers); const ua = request.headers.get("user-agent") ?? "";
        const raw = await readJson(request);
        const sid = crypto.randomUUID();
        let ttl = 0; let isOwner = false; let userId = 0;
        const profile = await withDb(async (db) => {
          const now = new Date();
          const sec = await loadSecuritySettings(db);
          const guard = await loginGuard(db, ip, now);
          let verified: Awaited<ReturnType<typeof verifyInitData>>;
          try { verified = await verifyInitData(body.parse(raw).initData, botToken); }
          catch (e) {
            await recordLoginFailure(db, { ip, ua, reason: e instanceof AuthError ? e.message : "Invalid sign-in request" }, sec, now);
            if (guard.blocked) throw new HttpError(429, "Too many failed sign-in attempts. Try again later");
            throw e instanceof AuthError ? e : new AuthError("Invalid sign-in request");
          }
          const { user, startParam } = verified;
          isOwner = isOwnerId(user.id, process.env["OWNER_TELEGRAM_ID"]); userId = user.id;
          // A temporary IP block never locks out the verified Owner.
          if (guard.blocked && !isOwner) throw new HttpError(429, "Too many failed sign-in attempts. Try again later");
          const initHash = await sha256Hex(body.parse(raw).initData);
          await assertNotReplayed(db, initHash);
          if (!isOwner) await assertUserAllowed(db, user.id, now);
          const settings = await loadSettings(db);
          const exists = !!(await db.collection("users").findOne({ telegram_id: user.id }, { projection: { _id: 1 } }));
          const refusal = registrationDecision(settings, { isOwner, exists, username: user.username });
          if (refusal) throw new HttpError(403, refusal, { code: "registration" });
          let created = false;
          const doc = await db.collection("users").findOneAndUpdate(
            { telegram_id: user.id },
            { $set: { username: user.username ?? null, first_name: user.first_name ?? null, last_name: user.last_name ?? null, profile_photo: user.photo_url ?? null, last_active: now, updated_at: now },
              $setOnInsert: { telegram_id: user.id, account_status: "active", subscription_id: "free", wallet_balance: 0, registration_date: now, created_at: now,
                forwarding_used: 0, connected_accounts: 0, referral_code: referralCodeFor(user.id), botContactAllowed: false } },
            { upsert: true, returnDocument: "after", includeResultMetadata: true },
          ).then((r) => { if (r.lastErrorObject?.["upserted"]) created = true; return r.value; });
          if (doc?.["account_status"] === "banned") throw new HttpError(403, "This account is banned");
          // Every non-Owner profile has exactly one record; missing records always start Pending.
          if (!isOwner) await ensureAuthorization(db, user.id, now);
          await db.collection("wallets").updateOne({ telegramId: user.id }, { $setOnInsert: { telegramId: user.id, balance: 0, held: 0, createdAt: now } }, { upsert: true });
          if (created) await logActivity(db, { telegramId: user.id, action: "register", meta: {} });
          if (created) await safeAutoNotify(db, { event: "welcome", userId: user.id, key: String(user.id) });
          if (created && settings.referralRegistration && settings.features.referrals) await attributeNewUser(db, user.id, parseStartCode(startParam));
          await logActivity(db, { telegramId: user.id, action: isOwner ? "owner_login" : "login", meta: { sid, ua: ua.slice(0, 200) } });
          ttl = sec.sessionTimeoutMinutes * 60;
          await createSession(db, { sid, tgId: user.id, isOwner, ua, ip, initHash }, sec, now);
          return doc;
        });
        const token = await signSession({ tgId: userId, sid, exp: Math.floor(Date.now() / 1000) + ttl }, secret);
        return new Response(JSON.stringify({ ok: true, data: { token, isOwner, user: profile } }), {
          headers: { "content-type": "application/json", "cache-control": "no-store",
            "set-cookie": `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${ttl}` },
        });
      }),
    },
  },
});
