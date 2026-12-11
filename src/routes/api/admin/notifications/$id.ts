import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { updateNotification, deleteNotification, deliveryReport } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/admin/notifications/$id')({ server: { handlers: {
  GET: api(async ({ request, params }) => { const o = await requireOwner(request); return withDb(db => deliveryReport(db, o.tgId, params['id'] ?? '')); }),
  PATCH: api(async ({ request, params }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => updateNotification(db, o.tgId, params['id'] ?? '', body)); }),
  DELETE: api(async ({ request, params }) => { const o = await requireOwner(request); return withDb(db => deleteNotification(db, o.tgId, params['id'] ?? '')); }),
} } });
