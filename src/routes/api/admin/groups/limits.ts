import { createFileRoute } from "@tanstack/react-router";
import { api, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { setGroupLimit } from "@/lib/backend/groups.server";
export const Route = createFileRoute("/api/admin/groups/limits")({ server: { handlers: {
 POST: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => setGroupLimit(db, actor, body)); }),
} } });
