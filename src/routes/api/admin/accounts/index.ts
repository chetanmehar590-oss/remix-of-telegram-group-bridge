import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { listAccounts, createAccount, bulkAccounts } from '@/lib/backend/accounts.server';
export const Route = createFileRoute('/api/admin/accounts/')({ server: { handlers: {
 GET: api(async ({ request }) => { const actor = await requireOwner(request); return withDb(db => listAccounts(db, actor, Object.fromEntries(new URL(request.url).searchParams))); }),
 POST: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => createAccount(db, actor, body)); }),
 PATCH: api(async ({ request }) => { const actor = await requireOwner(request); const body = await readJson(request); return withDb(db => bulkAccounts(db, actor, body)); }),
 } } });
