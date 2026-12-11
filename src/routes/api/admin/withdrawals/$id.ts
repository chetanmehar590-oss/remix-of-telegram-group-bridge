import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { oid } from "@/lib/backend/crud.server";
import { withdrawalDecision } from "@/lib/backend/billing";
import { decideWithdrawal } from "@/lib/backend/billing.server";

// Owner approves (processing), completes (after paying, with a payout reference) or rejects (hold refunded) a withdrawal.
export const Route = createFileRoute("/api/admin/withdrawals/$id")({
  server: { handlers: { POST: api(async ({ request, params }) => {
    const s = await requireOwner(request);
    const d = withdrawalDecision.parse(await readJson(request));
    return withDb((db) => decideWithdrawal(db, oid(params["id"]), s.tgId, d));
  }) } },
});
