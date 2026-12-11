import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { saveForwardSettings, getForwardingSettings } from '@/lib/backend/forwarding.server';
import { requireActiveUser } from '@/lib/backend/http.server';
export const Route = createFileRoute('/api/admin/forwarding/settings')({ server: { handlers: {
 GET: api(async ({ request }) => { const actor = await requireOwner(request); return withDb(async db => { await requireActiveUser(db, actor); return getForwardingSettings(db); }); }),
 PATCH: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => saveForwardSettings(db, actor, body, true)); }),
} } });
