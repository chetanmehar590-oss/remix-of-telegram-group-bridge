import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { listGateways, saveGateway } from "@/lib/backend/billing.server";

// Gateway config only. Secrets are never sent here — a gateway names the server secret that holds its key.
export const Route = createFileRoute("/api/admin/gateways/")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); return withDb((db) => listGateways(db)); }),
    POST: api(async ({ request }) => { const s = await requireOwner(request); const body = await readJson(request); return withDb((db) => saveGateway(db, body, s.tgId)); }),
  } },
});
