import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { listGroups, createGroups, bulkGroups } from "@/lib/backend/groups.server";
export const Route = createFileRoute("/api/admin/groups/")({
 server: { handlers: {
 GET: api(async ({ request }) => { const actor = await requireOwner(request); return withDb(db => listGroups(db, actor, Object.fromEntries(new URL(request.url).searchParams))); }),
 POST: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => createGroups(db, actor, body)); }),
 PATCH: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => bulkGroups(db, actor, body)); }),
 } },
});
