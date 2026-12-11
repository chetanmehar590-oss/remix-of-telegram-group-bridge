import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { loadSettingsWithMeta, parseFull, saveSettings } from "@/lib/backend/app-config.server";
import { sectionNames } from "@/lib/app-settings-store";

// Owner-only: read all settings with audit metadata, or save every section at once.
export const Route = createFileRoute("/api/admin/app-settings/")({
  server: { handlers: {
    GET: api(async ({ request }) => { await requireOwner(request); return withDb(db => loadSettingsWithMeta(db)); }),
    PUT: api(async ({ request }) => { const actor = await requireOwner(request); const patch = parseFull(await readJson(request)); return withDb(async db => { const r = await saveSettings(db, actor, patch, sectionNames); return { ...(await loadSettingsWithMeta(db)), changed: r.changed }; }); }),
  } },
});
