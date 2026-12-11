import { createFileRoute } from "@tanstack/react-router";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { parseLogQuery } from "@/lib/backend/logs";
import { exportLogs } from "@/lib/backend/logs.server";

// Owner-only CSV report; exportLogs records the export and applies the row limit.
export const Route = createFileRoute("/api/admin/logs/export")({
  server: { handlers: { GET: api(async ({ request }) => {
    const owner = await requireOwner(request);
    const query = parseLogQuery(new URL(request.url).searchParams);
    const report = await withDb(db => exportLogs(db, owner.tgId, query));
    return new Response(report.csv, { headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${report.filename}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    } });
  }) } },
});
