import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { searchUsers } from '@/lib/backend/notifications.server';
export const Route = createFileRoute('/api/admin/notifications/users')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => searchUsers(db, o.tgId, new URL(request.url).searchParams.get('q') ?? '')); }),
} } });
