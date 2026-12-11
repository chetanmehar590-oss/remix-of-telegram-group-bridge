import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { updateTheme, deleteTheme } from '@/lib/backend/appearance.server';
export const Route = createFileRoute('/api/admin/appearance/themes/$id')({ server: { handlers: {
  PATCH: api(async ({ request, params }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => updateTheme(db, o.tgId, params['id'] ?? '', body)); }),
  DELETE: api(async ({ request, params }) => { const o = await requireOwner(request); return withDb(db => deleteTheme(db, o.tgId, params['id'] ?? '')); }),
} } });
