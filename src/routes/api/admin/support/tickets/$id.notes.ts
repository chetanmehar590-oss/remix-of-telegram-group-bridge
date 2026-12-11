import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/admin/support/tickets/$id/notes')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const s = await requireOwner(request); const b = await readJson(request); return withDb(db => sup.ownerAddNote(db, s.tgId, params['id'] ?? '', b)); }),
} } });
