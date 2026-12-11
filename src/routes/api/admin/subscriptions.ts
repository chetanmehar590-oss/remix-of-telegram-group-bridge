import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { ownerSubscriptionAction } from "@/lib/backend/billing";
import { listSubscriptions, ownerSubscriptionAction as act } from "@/lib/backend/billing.server";

const q = z.object({ view: z.enum(["all", "active", "expired", "renewals"]).default("all"), telegramId: z.coerce.number().int().positive().optional() });
export const Route = createFileRoute("/api/admin/subscriptions")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); const p = q.parse(Object.fromEntries(new URL(request.url).searchParams)); return withDb((db) => listSubscriptions(db, p.view, p.telegramId)); }),
    POST: api(async ({ request }) => { const s = await requireOwner(request); const a = ownerSubscriptionAction.parse(await readJson(request)); return withDb((db) => act(db, s.tgId, a)); }),
  } },
});
