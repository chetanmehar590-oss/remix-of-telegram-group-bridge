import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { assignTaskAccount } from '@/lib/backend/accounts.server';
export const Route = createFileRoute('/api/me/tasks/$id/account')({ server: { handlers: {
 PATCH: api(async ({ request, params }) => { const actor = await requireUser(request); const body = await readJson(request); return withGatedDb(request, "accounts", db => assignTaskAccount(db, actor, params['id'] ?? '', body)); }),
} } });
