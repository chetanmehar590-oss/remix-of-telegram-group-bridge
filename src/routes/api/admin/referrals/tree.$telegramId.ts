import { createFileRoute } from "@tanstack/react-router";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { assertTg, referralTree } from "@/lib/backend/referrals.server";

export const Route = createFileRoute("/api/admin/referrals/tree/$telegramId")({
  server: { handlers: {
    GET: api(async ({ request, params }) => { await requireOwner(request); const id = assertTg(params["telegramId"]); return withDb((db) => referralTree(db, id)); }),
  } },
});
