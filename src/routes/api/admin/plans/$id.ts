import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { oid } from "@/lib/backend/crud.server";
import { deletePlan, duplicatePlan, savePlan } from "@/lib/backend/billing.server";

export const Route = createFileRoute("/api/admin/plans/$id")({
  server: { handlers: {
    PUT: api(async ({ request, params }) => { const s = await requireOwner(request); const id = oid(params["id"]); const body = await readJson(request); return withDb((db) => savePlan(db, body, s.tgId, String(id))); }),
    POST: api(async ({ request, params }) => { const s = await requireOwner(request); const id = oid(params["id"]); return withDb((db) => duplicatePlan(db, id, s.tgId)); }),
    DELETE: api(async ({ request, params }) => { const s = await requireOwner(request); const id = oid(params["id"]); await withDb((db) => deletePlan(db, id, s.tgId)); return { deleted: String(id) }; }),
  } },
});
