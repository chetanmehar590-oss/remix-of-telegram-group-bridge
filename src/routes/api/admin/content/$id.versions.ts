import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { contentVersions } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/$id/versions')({ server: { handlers: {
  GET: api(async ({ request, params }) => { const o = await requireOwner(request); return withDb(db => contentVersions(db, o.tgId, params['id'] ?? '')); }),
} } });
