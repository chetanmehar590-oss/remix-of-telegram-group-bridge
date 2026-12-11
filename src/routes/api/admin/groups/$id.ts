import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { getGroup, updateGroup, deleteGroups, syncGroup } from "@/lib/backend/groups.server";
export const Route = createFileRoute("/api/admin/groups/$id")({
 server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => getGroup(db, actor, params["id"] ?? "")); }),
 PATCH: api(async ({ request, params }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => updateGroup(db, actor, params["id"] ?? "", body)); }),
 DELETE: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => deleteGroups(db, actor, [params["id"] ?? ""])); }),
 POST: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => syncGroup(db, actor, params["id"] ?? "")); }),
 } },
});
