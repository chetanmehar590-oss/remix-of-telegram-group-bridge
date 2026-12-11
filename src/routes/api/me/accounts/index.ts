import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { listAccounts, createAccount, bulkAccounts } from '@/lib/backend/accounts.server';
export const Route = createFileRoute('/api/me/accounts/')({ server: { handlers: {
 GET: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "accounts", db => listAccounts(db, actor, Object.fromEntries(new URL(request.url).searchParams))); }),
 POST: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "accounts", db => createAccount(db, actor, body)); }),
 PATCH: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "accounts", db => bulkAccounts(db, actor, body)); }),
 } } });
