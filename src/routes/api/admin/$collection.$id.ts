import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { logActivity, withDb } from "@/lib/backend/mongo.server";
import { oid, readableCollection, validatePatch, writableCollection } from "@/lib/backend/crud.server";

export const Route = createFileRoute("/api/admin/$collection/$id")({
  server: { handlers: {
    GET: api(async ({ request, params }) => {
      await requireOwner(request);
      const name = readableCollection(params["collection"]);
      const doc = await withDb((db) => db.collection(name).findOne({ _id: oid(params["id"]) }));
      if (!doc) throw new HttpError(404, "Not found");
      return doc;
    }),
    PATCH: api(async ({ request, params }) => {
      const s = await requireOwner(request);
      const name = writableCollection(params["collection"]);
      const set = validatePatch(name, await readJson(request));
      return withDb(async (db) => {
        const doc = await db.collection(name).findOneAndUpdate({ _id: oid(params["id"]) }, { $set: { ...set, updatedAt: new Date() } }, { returnDocument: "after" });
        if (!doc) throw new HttpError(404, "Not found");
        await logActivity(db, { telegramId: s.tgId, action: `update:${name}`, meta: { id: params["id"], fields: Object.keys(set) } });
        return doc;
      });
    }),
    DELETE: api(async ({ request, params }) => {
      const s = await requireOwner(request);
      const name = writableCollection(params["collection"]);
      return withDb(async (db) => {
        const r = await db.collection(name).deleteOne({ _id: oid(params["id"]) });
        if (!r.deletedCount) throw new HttpError(404, "Not found");
        await logActivity(db, { telegramId: s.tgId, action: `delete:${name}`, meta: { id: params["id"] } });
        return { deleted: true };
      });
    }),
  } },
});
