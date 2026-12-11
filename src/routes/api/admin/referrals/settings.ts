import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { getReferralSettings, saveReferralSettings } from "@/lib/backend/referrals.server";

export const Route = createFileRoute("/api/admin/referrals/settings")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); return withDb(getReferralSettings); }),
    PUT: api(async ({ request }) => { const s = await requireOwner(request); const body = await readJson(request); return withDb((db) => saveReferralSettings(db, body, s.tgId)); }),
  } },
});
