import { createFileRoute } from "@tanstack/react-router";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";

// Owner-only live check of create/read/update/delete against the real database.
export const Route = createFileRoute("/api/admin/selftest")({
  server: { handlers: { POST: api(async ({ request }) => {
    await requireOwner(request);
    return withDb(async (db) => {
      const col = db.collection("system_logs");
      const steps: Record<string, boolean> = {};
      await db.command({ ping: 1 }); steps["ping"] = true;
      const ins = await col.insertOne({ kind: "selftest", value: 1, createdAt: new Date() }); steps["write"] = ins.acknowledged;
      steps["read"] = (await col.findOne({ _id: ins.insertedId }))?.["value"] === 1;
      await col.updateOne({ _id: ins.insertedId }, { $set: { value: 2 } });
      steps["update"] = (await col.findOne({ _id: ins.insertedId }))?.["value"] === 2;
      steps["delete"] = (await col.deleteOne({ _id: ins.insertedId })).deletedCount === 1;
      return { passed: Object.values(steps).every(Boolean), steps };
    });
  }) } },
});
