import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { uploadContentMedia } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/media')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => uploadContentMedia(db, o.tgId, request)); }),
} } });
