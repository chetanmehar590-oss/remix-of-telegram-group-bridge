import { createFileRoute } from "@tanstack/react-router";
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from "@/lib/backend/http.server";
import { listGroups } from "@/lib/backend/groups.server";
export const Route = createFileRoute("/api/me/groups/export")({
 server: { handlers: { GET: api(async ({ request }) => {
 const actor = { ...await requireUser(request), isOwner: false };
 return withGatedDb(request, "groups", db => listGroups(db, actor, Object.fromEntries(new URL(request.url).searchParams)));
 }) } },
});
