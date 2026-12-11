import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { getWithdrawalRules, saveWithdrawalRules } from "@/lib/backend/billing.server";

export const Route = createFileRoute("/api/admin/withdrawal-rules")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); return withDb((db) => getWithdrawalRules(db)); }),
    PUT: api(async ({ request }) => { const s = await requireOwner(request); const body = await readJson(request); return withDb((db) => saveWithdrawalRules(db, body, s.tgId)); }),
  } },
});
