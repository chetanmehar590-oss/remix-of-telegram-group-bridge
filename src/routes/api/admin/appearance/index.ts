import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { getAdminAppearance, saveDraft } from '@/lib/backend/appearance.server';
// Owner-only: current draft, published theme, saved themes and version history.
export const Route = createFileRoute('/api/admin/appearance/')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => getAdminAppearance(db, o.tgId)); }),
  PUT: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => saveDraft(db, o.tgId, body)); }),
} } });
