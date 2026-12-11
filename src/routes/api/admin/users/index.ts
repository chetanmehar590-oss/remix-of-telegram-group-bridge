import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { importUsersInput, listUsersQuery } from "@/lib/backend/users";
import { createUsers, listUsers } from "@/lib/backend/users.server";

export const Route = createFileRoute("/api/admin/users/")({
  server: { handlers: {
    GET: api(async ({ request }) => {
      await requireOwner(request);
      const q = listUsersQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
      return withDb((db) => listUsers(db, q));
    }),
    POST: api(async ({ request }) => {
      const s = await requireOwner(request);
      const { users } = importUsersInput.parse(await readJson(request));
      return withDb((db) => createUsers(db, s.tgId, users));
    }),
  } },
});
