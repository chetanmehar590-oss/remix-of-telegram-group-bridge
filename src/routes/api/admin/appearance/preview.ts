import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { previewAppearance } from '@/lib/backend/appearance.server';
export const Route = createFileRoute('/api/admin/appearance/preview')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => previewAppearance(db, o.tgId, body)); }),
} } });
