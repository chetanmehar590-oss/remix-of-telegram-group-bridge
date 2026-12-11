import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
export const Route = createFileRoute('/api/me/support/tickets/$id/messages')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const s = await requireUser(request); return withGatedDb(request, 'support', async db => { await requireActiveUser(db, s); const { body, files } = await sup.readSupportBody(db, request); return sup.userSendMessage(db, s.tgId, params['id'] ?? '', body, files); }); }),
} } });
