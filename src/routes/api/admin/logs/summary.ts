import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { loadRetention, logsSummary, saveRetention } from "@/lib/backend/logs.server";

// Owner-only dashboard totals and bounded retention settings.
export const Route = createFileRoute("/api/admin/logs/summary")({
  server: { handlers: {
    GET: api(async ({ request }) => {
      await requireOwner(request);
      return withDb(async db => ({ ...await logsSummary(db), retention: await loadRetention(db) }));
    }),
    PUT: api(async ({ request }) => {
      const owner = await requireOwner(request);
      const body = await readJson(request);
      return withDb(db => saveRetention(db, owner.tgId, body));
    }),
  } },
});
