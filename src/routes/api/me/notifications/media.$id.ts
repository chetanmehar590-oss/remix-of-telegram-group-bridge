import { createFileRoute } from '@tanstack/react-router';
import { api, requireUser } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { notificationImage } from '@/lib/backend/notifications.server';
// Image only for the Owner or a user who received a notification that uses it.
export const Route = createFileRoute('/api/me/notifications/media/$id')({ server: { handlers: {
  GET: api(async ({ request, params }) => { const s = await requireUser(request); return withDb(db => notificationImage(db, s.tgId, s.isOwner, params['id'] ?? '')); }),
} } });
