import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { exportReferrals } from "@/lib/backend/referrals.server";

export const Route = createFileRoute("/api/admin/referrals/export")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); const kind = z.enum(["referrals", "rewards"]).parse(new URL(request.url).searchParams.get("kind") ?? "referrals"); return withDb((db) => exportReferrals(db, kind)); }),
  } },
});
