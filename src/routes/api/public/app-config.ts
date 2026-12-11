import { createFileRoute } from "@tanstack/react-router";
import { api } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { loadSettings, publicConfig } from "@/lib/backend/app-config.server";

// Public App Configuration for the Mini App (polled). Contains no user data or audit metadata.
export const Route = createFileRoute("/api/public/app-config")({
  server: { handlers: { GET: api(async () => withDb(async db => publicConfig(await loadSettings(db)))) } },
});
