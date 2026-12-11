import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { logActivity, withDb } from "@/lib/backend/mongo.server";
import { moveBalance } from "@/lib/backend/billing.server";
import { walletAdjust } from "@/lib/backend/schemas";

// Atomic Owner balance adjustment: debits never exceed the balance, the ledger key blocks double-processing, every change is logged.
export const Route = createFileRoute("/api/admin/wallet/adjust")({
  server: { handlers: { POST: api(async ({ request }) => {
    const s = await requireOwner(request);
    const { telegramId, amount, reason, idempotencyKey } = walletAdjust.parse(await readJson(request));
    return withDb(async (db) => {
      if (!(await db.collection("users").findOne({ telegram_id: telegramId }))) throw new HttpError(404, "User not found");
      const key = `adj:${idempotencyKey}`;
      if (await db.collection("transactions").findOne({ idempotencyKey: key })) throw new HttpError(409, "Already processed");
      const wallet = await moveBalance(db, telegramId, amount);
      if (!wallet) throw new HttpError(400, "Insufficient balance — a wallet can never go below zero");
      try { await db.collection("transactions").insertOne({ idempotencyKey: key, telegramId, amount, type: amount > 0 ? "admin_credit" : "admin_debit", reason, status: "success", by: s.tgId, createdAt: new Date() }); }
      catch (e) { await moveBalance(db, telegramId, -amount); throw e; }
      await db.collection("users").updateOne({ telegram_id: telegramId }, { $set: { wallet_balance: wallet["balance"], updated_at: new Date() } });
      await logActivity(db, { telegramId: s.tgId, action: "wallet_adjust", meta: { target: telegramId, amount, reason } });
      return { balance: wallet["balance"], held: wallet["held"] ?? 0 };
    });
  }) } },
});
