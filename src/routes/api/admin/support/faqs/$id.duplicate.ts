import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/admin/support/faqs/$id/duplicate')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const s = await requireOwner(request); return withDb(db => sup.duplicateFaq(db, s.tgId, params['id'] ?? '')); }),
} } });
