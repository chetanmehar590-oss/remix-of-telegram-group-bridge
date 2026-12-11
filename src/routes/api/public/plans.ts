import { createFileRoute } from "@tanstack/react-router";
import { api } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";

// Active plan catalogue for the Mini App. Public, read-only, no user data.
export const Route = createFileRoute("/api/public/plans")({
  server: { handlers: { GET: api(async () => withDb(async (db) =>
    (await db.collection("plans").find({ active: true }, { projection: { createdAt: 0, updatedAt: 0 } }).sort({ sortOrder: 1, price: 1 }).toArray()).map((p) => ({ ...p, _id: String(p["_id"]) })),
  )) } },
});
