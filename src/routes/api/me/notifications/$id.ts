import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import { deleteUserNotification } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/me/notifications/$id')({ server: { handlers: {
  DELETE: api(async ({ request, params }) => { const s = await requireUser(request); return withGatedDb(request, 'notifications', async db => { await requireActiveUser(db, s); return deleteUserNotification(db, s.tgId, params['id'] ?? ''); }); }),
} } });
