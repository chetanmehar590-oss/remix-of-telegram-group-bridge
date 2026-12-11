import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import { markRead } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/me/notifications/read')({ server: { handlers: {
  POST: api(async ({ request }) => { const s = await requireUser(request); const body = await readJson(request); return withGatedDb(request, 'notifications', async db => { await requireActiveUser(db, s); return markRead(db, s.tgId, body); }); }),
} } });
