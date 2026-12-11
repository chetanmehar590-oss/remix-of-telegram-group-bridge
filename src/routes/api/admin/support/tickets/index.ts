import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, requireOwner } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
// Owner-only: every ticket, filters and dashboard counts.
export const Route = createFileRoute('/api/admin/support/tickets/')({ server: { handlers: {
  GET: api(async ({ request }) => { const s = await requireOwner(request); return withDb(db => sup.ownerTickets(db, s.tgId, Object.fromEntries(new URL(request.url).searchParams))); }),
} } });
