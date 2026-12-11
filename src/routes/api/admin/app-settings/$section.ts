import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { loadSettingsWithMeta, parseSection, saveSettings, setMaintenance } from "@/lib/backend/app-config.server";
import { sectionNames, type SettingsSection } from "@/lib/app-settings-store";

// Owner-only section updates: general | registration | limits | features | maintenance.
// POST /maintenance with {action:"enable"|"disable"} switches maintenance mode.
const section = (v: string | undefined): SettingsSection => { if (!v || !(sectionNames as string[]).includes(v)) throw new HttpError(404, "Unknown settings section"); return v as SettingsSection; };
export const Route = createFileRoute("/api/admin/app-settings/$section")({
  server: { handlers: {
    PATCH: api(async ({ request, params }) => { const actor = await requireOwner(request); const s = section(params["section"]); const patch = parseSection(await readJson(request)); return withDb(async db => { const r = await saveSettings(db, actor, patch, [s]); return { ...(await loadSettingsWithMeta(db)), changed: r.changed }; }); }),
    POST: api(async ({ request, params }) => { const actor = await requireOwner(request); if (section(params["section"]) !== "maintenance") throw new HttpError(405, "Only maintenance supports enable/disable"); const body = await readJson(request); return withDb(async db => { const r = await setMaintenance(db, actor, body); return { ...(await loadSettingsWithMeta(db)), changed: r.changed }; }); }),
  } },
});
