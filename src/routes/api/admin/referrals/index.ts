import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { referralLinkAction } from "@/lib/backend/referrals";
import { ownerReferralOverview, updateReferralLinks } from "@/lib/backend/referrals.server";

export const Route = createFileRoute("/api/admin/referrals/")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); const q = z.string().trim().max(100).optional().parse(new URL(request.url).searchParams.get("q") || undefined); return withDb((db) => ownerReferralOverview(db, q)); }),
    POST: api(async ({ request }) => { const s = await requireOwner(request); const b = referralLinkAction.parse(await readJson(request)); return withDb((db) => updateReferralLinks(db, s.tgId, b.ids, b.action)); }),
  } },
});
