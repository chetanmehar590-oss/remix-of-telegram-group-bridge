import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { audiencePreview } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/admin/notifications/audience')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => audiencePreview(db, o.tgId, body)); }),
} } });
