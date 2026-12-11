import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { getSettings, saveSettings } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/admin/notifications/settings')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => getSettings(db, o.tgId)); }),
  PUT: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => saveSettings(db, o.tgId, body)); }),
} } });
