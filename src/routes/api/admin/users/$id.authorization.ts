import { createFileRoute } from "@tanstack/react-router";
import { authorizationFor, authorizationHistory, setAuthorization } from "@/lib/backend/authorization.server";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";

const idOf = (value: string | undefined) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Invalid Telegram ID");
  return id;
};

export const Route = createFileRoute("/api/admin/users/$id/authorization")({
  server: { handlers: {
    GET: api(async ({ request, params }) => {
      await requireOwner(request);
      const id = idOf(params["id"]);
      return withDb(async (db) => ({ authorization: await authorizationFor(db, id), history: await authorizationHistory(db, id) }));
    }),
    POST: api(async ({ request, params }) => {
      const actor = await requireOwner(request);
      const id = idOf(params["id"]);
      const input = await readJson(request);
      return withDb((db) => setAuthorization(db, actor, id, input));
    }),
  } },
});
