import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/admin/support/reports')({ server: { handlers: {
  GET: api(async ({ request }) => { const s = await requireOwner(request); return withDb(db => sup.supportReports(db, s.tgId)); }),
} } });
