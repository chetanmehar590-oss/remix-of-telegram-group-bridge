import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { accountJob } from '@/lib/backend/accounts.server';
export const Route = createFileRoute('/api/me/account-jobs/$id')({ server: { handlers: {
 GET: api(async ({ request, params }) => { const actor = await requireUser(request); return withGatedDb(request, "accounts", db => accountJob(db, actor, params['id'] ?? '')); }),
 POST: api(async ({ request, params }) => { const actor = await requireUser(request); const body = await readJson(request); return withGatedDb(request, "accounts", db => accountJob(db, actor, params['id'] ?? '', body)); }),
} } });
