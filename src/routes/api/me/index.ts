import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, requireUser } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { canUseProtected } from "@/lib/backend/users";
import { profileUsage } from "@/lib/backend/profile.server";
import { toRow } from "@/lib/backend/users.server";
import { authorizationFor } from "@/lib/backend/authorization.server";

export const Route = createFileRoute("/api/me/")({
  server: { handlers: { GET: api(async ({ request }) => {
    const s = await requireUser(request);
    return withDb(async (db) => {
      const [user, wallet, transactions, usage] = await Promise.all([
        db.collection("users").findOne({ telegram_id: s.tgId }),
        db.collection("wallets").findOne({ telegramId: s.tgId }),
        db.collection("transactions").find({ telegramId: s.tgId }).sort({ createdAt: -1 }).limit(20).toArray(),
        profileUsage(db, s.tgId),
      ]);
      if (!user) throw new HttpError(404, "User not found");
      await db.collection("users").updateOne({ telegram_id: s.tgId }, { $set: { last_active: new Date() } });
      const [plan, authorization] = await Promise.all([db.collection("plans").findOne({ code: user["subscription_id"] ?? "free" }), authorizationFor(db, s.tgId)]);
      return { user: toRow({ ...user, is_owner: s.isOwner, authorization, connected_accounts: usage.connectedAccounts, joined_groups: usage.joinedGroups, wallet_balance: wallet?.["balance"] ?? 0 }, new Map(plan ? [[String(plan["code"]), plan]] : [])), authorization, access: canUseProtected(user as { account_status?: string }), wallet: { balance: wallet?.["balance"] ?? 0, held: wallet?.["held"] ?? 0 }, transactions, isOwner: s.isOwner };
    });
  }) } },
});
