import { createFileRoute } from "@tanstack/react-router";
import { api, requireOwner } from "@/lib/backend/http.server";
import { dashboardStats } from "@/lib/backend/dashboard.server";
import { withDb } from "@/lib/backend/mongo.server";

export const Route = createFileRoute("/api/admin/stats")({
  server: { handlers: { GET: api(async ({ request }) => {
    await requireOwner(request);
    return withDb(async (db) => {
      return dashboardStats(db);
    });
  }) } },
});
