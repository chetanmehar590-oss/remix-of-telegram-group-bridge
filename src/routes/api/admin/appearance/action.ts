import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { appearanceAction } from '@/lib/backend/appearance.server';
// Owner-only: publish draft, reset draft to default, or restore a published version.
export const Route = createFileRoute('/api/admin/appearance/action')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => appearanceAction(db, o.tgId, body)); }),
} } });
