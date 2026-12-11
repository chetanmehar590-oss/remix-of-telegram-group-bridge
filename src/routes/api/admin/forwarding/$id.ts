import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { getForwardTask, controlForwardTask, deleteForwardTask } from '@/lib/backend/forwarding.server';
export const Route = createFileRoute('/api/admin/forwarding/$id')({ server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => getForwardTask(db, actor, params['id'] ?? '')); }),
 POST: api(async ({ request, params }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => controlForwardTask(db, actor, params['id'] ?? '', body)); }),
 DELETE: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => deleteForwardTask(db, actor, params['id'] ?? '')); }),
} } });
