import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/admin/support/tickets/$id/reply')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const s = await requireOwner(request); return withDb(async db => { const { body, files } = await sup.readSupportBody(db, request); return sup.ownerReply(db, s.tgId, params['id'] ?? '', body, files); }); }),
} } });
