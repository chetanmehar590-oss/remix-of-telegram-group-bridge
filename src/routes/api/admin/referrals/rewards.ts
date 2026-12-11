import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { rewardDecision } from "@/lib/backend/referrals";
import { decideRewards } from "@/lib/backend/referrals.server";

export const Route = createFileRoute("/api/admin/referrals/rewards")({
  server: { handlers: {
    POST: api(async ({ request }) => { const s = await requireOwner(request); const b = rewardDecision.parse(await readJson(request)); return withDb((db) => decideRewards(db, s.tgId, b.ids, b.action, b.note)); }),
  } },
});
