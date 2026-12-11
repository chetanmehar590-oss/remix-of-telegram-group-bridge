import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { getAccount, updateAccount, actOnAccount } from '@/lib/backend/accounts.server';
export const Route = createFileRoute('/api/admin/accounts/$id')({ server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => getAccount(db, actor, params['id'] ?? '')); }),
 PATCH: api(async ({ request, params }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => updateAccount(db, actor, params['id'] ?? '', body)); }),
 POST: api(async ({ request, params }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => actOnAccount(db, actor, params['id'] ?? '', body)); }),
 DELETE: api(async ({ request, params }) => { const actor = await requireOwner(request); return withDb(db => actOnAccount(db, actor, params['id'] ?? '', { action: 'remove' })); }),
 } } });
