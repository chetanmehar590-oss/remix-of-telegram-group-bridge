import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { listDiscovery, requestDiscovery } from '@/lib/backend/dialog-discovery.server';
export const Route = createFileRoute('/api/admin/groups/discovery')({ server: { handlers: {
  GET: api(async ({ request }) => { const actor = await requireOwner(request); return withDb(db => listDiscovery(db, actor, Object.fromEntries(new URL(request.url).searchParams), true)); }),
  POST: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => requestDiscovery(db, actor, body, true)); }),
} } });