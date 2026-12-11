import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { contentAction } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/$id/action')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => contentAction(db, o.tgId, params['id'] ?? '', body)); }),
} } });
