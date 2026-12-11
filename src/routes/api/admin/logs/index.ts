import { createFileRoute } from "@tanstack/react-router";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { parseLogQuery } from "@/lib/backend/logs";
import { listLogs } from "@/lib/backend/logs.server";

// Owner-only, filtered reads over the real log collections.
export const Route = createFileRoute("/api/admin/logs/")({
  server: { handlers: { GET: api(async ({ request }) => {
    await requireOwner(request);
    const query = parseLogQuery(new URL(request.url).searchParams);
    return withDb(db => listLogs(db, query));
  }) } },
});
