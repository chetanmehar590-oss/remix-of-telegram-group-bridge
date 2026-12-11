import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { listForwardTasks, createForwardTask } from '@/lib/backend/forwarding.server';
export const Route = createFileRoute('/api/me/forwarding/')({ server: { handlers: {
 GET: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "forwarding", db => listForwardTasks(db, actor, Object.fromEntries(new URL(request.url).searchParams))); }),
 POST: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "forwarding", db => createForwardTask(db, actor, body)); }),
} } });
