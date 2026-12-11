import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { ownerOverview, createNotification } from '@/lib/backend/notifications.server';
// Owner-only: dashboard stats, notification list and queue health; create notification (draft or submit).
export const Route = createFileRoute('/api/admin/notifications/')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => ownerOverview(db, o.tgId, Object.fromEntries(new URL(request.url).searchParams))); }),
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => createNotification(db, o.tgId, body)); }),
} } });
