import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { getContentRecord, updateContent, deleteContent } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/$id')({ server: { handlers: {
  GET: api(async ({ request, params }) => { const o = await requireOwner(request); return withDb(db => getContentRecord(db, o.tgId, params['id'] ?? '')); }),
  PATCH: api(async ({ request, params }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => updateContent(db, o.tgId, params['id'] ?? '', body)); }),
  DELETE: api(async ({ request, params }) => { const o = await requireOwner(request); return withDb(db => deleteContent(db, o.tgId, params['id'] ?? '')); }),
} } });
