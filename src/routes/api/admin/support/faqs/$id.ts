import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/admin/support/faqs/$id')({ server: { handlers: {
  PUT: api(async ({ request, params }) => { const s = await requireOwner(request); const b = await readJson(request); return withDb(db => sup.saveFaq(db, s.tgId, b, params['id'] ?? '')); }),
  DELETE: api(async ({ request, params }) => { const s = await requireOwner(request); return withDb(db => sup.deleteFaq(db, s.tgId, params['id'] ?? '')); }),
} } });
