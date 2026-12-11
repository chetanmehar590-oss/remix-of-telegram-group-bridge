import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/admin/support/categories/')({ server: { handlers: {
  GET: api(async ({ request }) => { const s = await requireOwner(request); return withDb(db => sup.ownerCategories(db, s.tgId)); }),
  POST: api(async ({ request }) => { const s = await requireOwner(request); const b = await readJson(request); return withDb(db => sup.saveCategory(db, s.tgId, b)); }),
} } });
