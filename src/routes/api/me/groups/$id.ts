import { createFileRoute } from "@tanstack/react-router";
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from "@/lib/backend/http.server";
import { getGroup, updateGroup, deleteGroups, syncGroup } from "@/lib/backend/groups.server";
export const Route = createFileRoute("/api/me/groups/$id")({
 server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "groups", db => getGroup(db, actor, params["id"] ?? "")); }),
 PATCH: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "groups", db => updateGroup(db, actor, params["id"] ?? "", body)); }),
 DELETE: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "groups", db => deleteGroups(db, actor, [params["id"] ?? ""])); }),
 POST: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "groups", db => syncGroup(db, actor, params["id"] ?? "")); }),
 } },
});
