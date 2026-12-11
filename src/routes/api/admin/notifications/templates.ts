import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { listTemplates, saveTemplate, resetTemplate } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/admin/notifications/templates')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => listTemplates(db, o.tgId)); }),
  PUT: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => saveTemplate(db, o.tgId, body)); }),
  DELETE: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => resetTemplate(db, o.tgId, new URL(request.url).searchParams.get('event') ?? '')); }),
} } });
