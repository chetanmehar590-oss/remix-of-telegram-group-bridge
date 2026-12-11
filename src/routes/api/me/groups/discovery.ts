import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { listDiscovery, requestDiscovery } from '@/lib/backend/dialog-discovery.server';
export const Route = createFileRoute('/api/me/groups/discovery')({ server: { handlers: {
  GET: api(async ({ request }) => { const actor = await requireUser(request); return withGatedDb(request, 'groups', db => listDiscovery(db, actor, Object.fromEntries(new URL(request.url).searchParams))); }),
  POST: api(async ({ request }) => { const actor = await requireUser(request); const body = await readJson(request); return withGatedDb(request, 'groups', db => requestDiscovery(db, actor, body)); }),
} } });