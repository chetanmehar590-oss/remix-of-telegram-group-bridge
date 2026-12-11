import { createFileRoute } from "@tanstack/react-router";
import { api, requireUser } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { loadSettings, publicConfig } from "@/lib/backend/app-config.server";
import { publishedAppearance } from "@/lib/backend/appearance.server";

// Everything the Mini App needs from Owner settings; read fresh on each request so Admin changes show immediately.
export const Route = createFileRoute("/api/app/config")({
  server: { handlers: { GET: api(async ({ request }) => {
    await requireUser(request);
    return withDb(async (db) => {
      const [plans, settings, theme, templates, faqs] = await Promise.all([
        db.collection("plans").find({ active: true }).sort({ sortOrder: 1 }).toArray(),
        loadSettings(db),
        publishedAppearance(db),
        db.collection("templates").find({ enabled: true }).toArray(),
        db.collection("faqs").find({ enabled: true }).sort({ order: 1 }).toArray(),
      ]);
      return { plans, settings: publicConfig(settings), theme: theme.theme, templates, faqs };
    });
  }) } },
});
