import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { uploadNotificationImage } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/admin/notifications/media')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => uploadNotificationImage(db, o.tgId, request)); }),
} } });
