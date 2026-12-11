import { createFileRoute } from '@tanstack/react-router';
import { api, getSession } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { brandingAsset } from '@/lib/backend/appearance.server';
// Public: serves an image only while the published theme uses it; the signed-in Owner may also view draft images.
export const Route = createFileRoute('/api/appearance/assets/$id')({ server: { handlers: {
  GET: api(async ({ request, params }) => { const owner = await getSession(request).then(s => !!s?.isOwner, () => false); return withDb(db => brandingAsset(db, params['id'] ?? '', owner)); }),
} } });
