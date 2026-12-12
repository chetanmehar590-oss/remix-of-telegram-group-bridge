import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { saveForwardSettings, getForwardingSettings } from '@/lib/backend/forwarding.server';
import { requireAuthorizedUser } from '@/lib/backend/authorization.server';
export const Route = createFileRoute('/api/me/forwarding/settings')({ server: { handlers: {
 GET: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; return withGatedDb(request, "forwarding", async db => { await requireAuthorizedUser(db, actor); return getForwardingSettings(db); }); }),
 PATCH: api(async ({ request }) => { const actor = { ...await requireUser(request), isOwner: false }; const body = await readJson(request); return withGatedDb(request, "forwarding", db => saveForwardSettings(db, actor, body, false)); }),
} } });
