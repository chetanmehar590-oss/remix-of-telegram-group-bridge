import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { deleteGateway } from "@/lib/backend/billing.server";

export const Route = createFileRoute("/api/admin/gateways/$key")({
  server: { handlers: { DELETE: api(async ({ request, params }) => {
    const s = await requireOwner(request);
    const key = params["key"] ?? "";
    if (!/^[a-z0-9_-]{2,40}$/.test(key)) throw new HttpError(400, "Invalid gateway");
    await withDb((db) => deleteGateway(db, key, s.tgId));
    return { deleted: key };
  }) } },
});
