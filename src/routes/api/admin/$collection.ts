import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { logActivity, withDb } from "@/lib/backend/mongo.server";
import { listDocs, readableCollection, validateCreate, writableCollection } from "@/lib/backend/crud.server";

export const Route = createFileRoute("/api/admin/$collection")({
  server: { handlers: {
    GET: api(async ({ request, params }) => {
      await requireOwner(request);
      const name = readableCollection(params["collection"]);
      return withDb((db) => listDocs(db, name, new URL(request.url)));
    }),
    POST: api(async ({ request, params }) => {
      const s = await requireOwner(request);
      const name = writableCollection(params["collection"]);
      const doc = validateCreate(name, await readJson(request));
      return withDb(async (db) => {
        const now = new Date();
        const r = await db.collection(name).insertOne({ ...doc, createdAt: now, updatedAt: now });
        await logActivity(db, { telegramId: s.tgId, action: `create:${name}`, meta: { id: String(r.insertedId) } });
        return { _id: r.insertedId, ...doc };
      });
    }),
  } },
});
