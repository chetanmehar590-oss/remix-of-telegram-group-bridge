import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import { getPrefs, savePrefs } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/me/notifications/preferences')({ server: { handlers: {
  GET: api(async ({ request }) => { const s = await requireUser(request); return withGatedDb(request, 'notifications', db => getPrefs(db, s.tgId)); }),
  PUT: api(async ({ request }) => { const s = await requireUser(request); const body = await readJson(request); return withGatedDb(request, 'notifications', async db => { await requireActiveUser(db, s); return savePrefs(db, s.tgId, body); }); }),
} } });
