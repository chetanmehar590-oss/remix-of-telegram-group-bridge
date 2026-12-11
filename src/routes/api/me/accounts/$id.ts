import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { getAccount, updateAccount, actOnAccount } from '@/lib/backend/accounts.server';
export const Route = createFileRoute('/api/me/accounts/$id')({ server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "accounts", db => getAccount(db, actor, params['id'] ?? '')); }),
 PATCH: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "accounts", db => updateAccount(db, actor, params['id'] ?? '', body)); }),
 POST: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "accounts", db => actOnAccount(db, actor, params['id'] ?? '', body)); }),
 DELETE: api(async ({ request, params }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "accounts", db => actOnAccount(db, actor, params['id'] ?? '', { action: 'remove' })); }),
 } } });
