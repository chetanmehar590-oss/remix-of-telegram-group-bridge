import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { previewContent } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/preview')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); return previewContent(o.tgId, await readJson(request)); }),
} } });
