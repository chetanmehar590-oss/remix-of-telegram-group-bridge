import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { getForwardTask, controlForwardTask, deleteForwardTask } from '@/lib/backend/forwarding.server';
export const Route = createFileRoute('/api/me/forwarding/$id')({ server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "forwarding", db => getForwardTask(db, actor, params['id'] ?? '')); }),
 POST: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "forwarding", db => controlForwardTask(db, actor, params['id'] ?? '', body)); }),
 DELETE: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "forwarding", db => deleteForwardTask(db, actor, params['id'] ?? '')); }),
} } });
