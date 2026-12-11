import { createFileRoute } from "@tanstack/react-router";
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser, requireActiveUser } from "@/lib/backend/http.server";
import { depositInput } from "@/lib/backend/billing";
import { createDeposit } from "@/lib/backend/payments.server";

// Creates a pending payment order. Nothing is credited until the gateway's verification succeeds.
export const Route = createFileRoute("/api/me/deposits")({
  server: { handlers: {
    GET: api(async ({ request }) => {
      const s = await requireUser(request);
      return withGatedDb(request, "wallet", (db) => db.collection("payments").find({ telegramId: s.tgId }, { projection: { invoiceLink: 0 } }).sort({ createdAt: -1 }).limit(50).toArray());
    }),
    POST: api(async ({ request }) => {
      const s = await requireUser(request);
      const input = depositInput.parse(await readJson(request));
      return withGatedDb(request, "wallet", async (db) => { await requireActiveUser(db, s); return createDeposit(db, s.tgId, input); });
    }),
  } },
});
