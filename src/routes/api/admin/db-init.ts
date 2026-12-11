import { createFileRoute } from "@tanstack/react-router";
import { api, requireOwner } from "@/lib/backend/http.server";
import { ensureCollections, logActivity, withDb } from "@/lib/backend/mongo.server";
import { seedDefaultPlans } from "@/lib/backend/billing.server";

export const Route = createFileRoute("/api/admin/db-init")({
  server: { handlers: { POST: api(async ({ request }) => {
    const s = await requireOwner(request);
    return withDb(async (db) => {
      // Seed plans first so a setup (index/validator) failure on an existing database cannot block them.
      const plansAdded = await seedDefaultPlans(db);
      let setup: Record<string, unknown> = {}; let setupError: string | undefined;
      try { setup = { ...(await ensureCollections(db)) }; } catch (e) { setupError = e instanceof Error ? e.message : String(e); console.error("db-init setup failed", e); }
      const r = { ...setup, plansAdded, ...(setupError ? { setupError } : {}) };
      await logActivity(db, { telegramId: s.tgId, action: "db_init", meta: r }).catch(() => {});
      return r;
    });
  }) } },
});
