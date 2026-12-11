import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { listContent, createContent } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => listContent(db, o.tgId, Object.fromEntries(new URL(request.url).searchParams))); }),
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => createContent(db, o.tgId, body)); }),
} } });
