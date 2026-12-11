import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { userAction } from "@/lib/backend/users";
import { applyUserAction, deleteUser, getUserDetail } from "@/lib/backend/users.server";

const idOf = (p: Record<string, string>) => { const n = Number(p["id"]); if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, "Invalid Telegram ID"); return n; };

export const Route = createFileRoute("/api/admin/users/$id")({
  server: { handlers: {
    GET: api(async ({ request, params }) => { await requireOwner(request); const id = idOf(params); return withDb((db) => getUserDetail(db, id)); }),
    PATCH: api(async ({ request, params }) => {
      const s = await requireOwner(request); const id = idOf(params);
      const action = userAction.parse(await readJson(request));
      return withDb((db) => applyUserAction(db, s.tgId, id, action));
    }),
    DELETE: api(async ({ request, params }) => {
      const s = await requireOwner(request); const id = idOf(params);
      const { confirm } = z.object({ confirm: z.number() }).parse(await readJson(request));
      if (confirm !== id) throw new HttpError(400, "Confirmation does not match this user");
      return withDb((db) => deleteUser(db, s.tgId, id));
    }),
  } },
});
