import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import { supportFile } from '@/lib/backend/support.server';
// Attachment download: ticket owner (visible messages only) or the Owner.
export const Route = createFileRoute('/api/me/support/files/$id')({ server: { handlers: {
  GET: api(async ({ request, params }) => { const s = await requireUser(request); return withDb(async db => { if (!s.isOwner) await requireActiveUser(db, s); return supportFile(db, s.tgId, s.isOwner, params['id'] ?? ''); }); }),
} } });
