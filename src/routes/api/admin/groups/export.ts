import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { listGroups } from "@/lib/backend/groups.server";
export const Route = createFileRoute("/api/admin/groups/export")({
 server: { handlers: { GET: api(async ({ request }) => {
 const actor = await requireOwner(request);
 return withDb(db => listGroups(db, actor, Object.fromEntries(new URL(request.url).searchParams)));
 }) } },
});
