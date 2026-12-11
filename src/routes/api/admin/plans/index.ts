import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { logActivity, withDb } from "@/lib/backend/mongo.server";
import { oid } from "@/lib/backend/crud.server";
import { deletePlan, listPlans, savePlan, setPlansActive } from "@/lib/backend/billing.server";

const bulk = z.object({ bulk: z.enum(["activate", "deactivate", "delete"]), ids: z.array(z.string()).min(1).max(100) });
export const Route = createFileRoute("/api/admin/plans/")({
  server: { handlers: {
    GET: api(async ({ request }) => {
      await requireOwner(request);
      return withDb(async (db) => ({ plans: await listPlans(db), history: await db.collection("activity_logs").find({ action: /^plan_/ }).sort({ createdAt: -1 }).limit(50).toArray() }));
    }),
    POST: api(async ({ request }) => {
      const s = await requireOwner(request);
      const body = await readJson(request);
      return withDb(async (db) => {
        const b = bulk.safeParse(body);
        if (!b.success) return savePlan(db, body, s.tgId);
        const ids = b.data.ids.map(oid);
        if (b.data.bulk !== "delete") return { changed: await setPlansActive(db, ids, b.data.bulk === "activate", s.tgId) };
        const errors: string[] = []; let deleted = 0;
        for (const id of ids) { try { await deletePlan(db, id, s.tgId); deleted++; } catch (e) { errors.push(e instanceof Error ? e.message : "Failed"); } }
        await logActivity(db, { telegramId: s.tgId, action: "plan_bulk_delete", meta: { deleted, failed: errors.length } });
        return { deleted, errors };
      });
    }),
  } },
});
