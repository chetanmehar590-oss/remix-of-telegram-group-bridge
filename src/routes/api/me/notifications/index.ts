import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import { userNotifications } from '@/lib/backend/notifications.server';
// Signed-in user's own notifications only; the user id always comes from the verified session.
export const Route = createFileRoute('/api/me/notifications/')({ server: { handlers: {
  GET: api(async ({ request }) => { const s = await requireUser(request); return withGatedDb(request, 'notifications', async db => { await requireActiveUser(db, s); return userNotifications(db, s.tgId, Object.fromEntries(new URL(request.url).searchParams)); }); }),
} } });
