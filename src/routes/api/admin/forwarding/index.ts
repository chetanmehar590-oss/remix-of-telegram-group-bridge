import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { listForwardTasks, createForwardTask } from '@/lib/backend/forwarding.server';
export const Route = createFileRoute('/api/admin/forwarding/')({ server: { handlers: {
 GET: api(async ({ request }) => { const actor = await requireOwner(request); return withDb(db => listForwardTasks(db, actor, Object.fromEntries(new URL(request.url).searchParams))); }),
 POST: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => createForwardTask(db, actor, body)); }),
} } });
