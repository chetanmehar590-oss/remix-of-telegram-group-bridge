import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { logActivity, withDb } from "@/lib/backend/mongo.server";
import { oid } from "@/lib/backend/crud.server";
import { decision } from "@/lib/backend/schemas";
import { creditPayment, failPayment } from "@/lib/backend/billing.server";

// Owner's manual verification of a pending deposit (e.g. UPI checked in the bank app). Credits the wallet exactly once.
export const Route = createFileRoute("/api/admin/payments/$id")({
  server: { handlers: { POST: api(async ({ request, params }) => {
    const s = await requireOwner(request);
    const { action, note } = decision.parse(await readJson(request));
    return withDb(async (db) => {
      const id = oid(params["id"]);
      const p = action === "approve" ? await creditPayment(db, id, "owner_manual", { decidedBy: s.tgId, ...(note ? { note } : {}) }) : await failPayment(db, id, note ?? "Rejected by Owner", { decidedBy: s.tgId });
      if (!p) throw new HttpError(409, "Payment is not pending");
      await logActivity(db, { telegramId: s.tgId, action: `payment_${action}`, meta: { id: params["id"] } });
      return { _id: String(p["_id"]), status: p["status"] };
    });
  }) } },
});
