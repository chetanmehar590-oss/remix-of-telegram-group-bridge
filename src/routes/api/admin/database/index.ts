import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import {
  databaseDashboard,
  databaseAction,
  saveBackupSettings,
} from "@/lib/backend/database.server";
export const Route = createFileRoute("/api/admin/database/")({
  server: {
    handlers: {
      GET: api(async ({ request }) => {
        await requireOwner(request);
        return withDb(databaseDashboard);
      }),
      POST: api(async ({ request }) => {
        const s = await requireOwner(request);
        const body = await readJson(request);
        return withDb((db) => databaseAction(db, s.tgId, body));
      }),
      PUT: api(async ({ request }) => {
        const s = await requireOwner(request);
        const body = await readJson(request);
        return withDb((db) => saveBackupSettings(db, s.tgId, body));
      }),
    },
  },
});
