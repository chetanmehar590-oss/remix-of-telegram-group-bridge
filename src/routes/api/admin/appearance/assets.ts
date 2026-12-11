import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { uploadBrandingAsset } from '@/lib/backend/appearance.server';
export const Route = createFileRoute('/api/admin/appearance/assets')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => uploadBrandingAsset(db, o.tgId, request)); }),
} } });
