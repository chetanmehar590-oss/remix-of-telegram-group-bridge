import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, requireUser } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { myActivity } from "@/lib/backend/logs.server";

// A signed-in user's own activity history only; read-only.
export const Route = createFileRoute("/api/me/activity")({
  server: { handlers: { GET: api(async ({ request }) => {
    const s = await requireUser(request); const page = z.coerce.number().int().min(1).max(500).catch(1).parse(new URL(request.url).searchParams.get("page"));
    return withDb(db => myActivity(db, s.tgId, page));
  }) } },
});
