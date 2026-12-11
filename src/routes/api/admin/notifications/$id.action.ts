import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { notificationAction } from '@/lib/backend/notifications.server';
// Owner-only: send, pause, resume, cancel, retry failed Telegram deliveries.
export const Route = createFileRoute('/api/admin/notifications/$id/action')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => notificationAction(db, o.tgId, params['id'] ?? '', body)); }),
} } });
