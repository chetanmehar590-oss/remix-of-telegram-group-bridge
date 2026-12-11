import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { HttpError } from '@/lib/backend/http.server';
import { duplicateTheme, applyThemeToDraft } from '@/lib/backend/appearance.server';
// Owner-only: duplicate a theme, or load it into the draft (users see it only after Publish).
export const Route = createFileRoute('/api/admin/appearance/themes/$id/action')({ server: { handlers: {
  POST: api(async ({ request, params }) => { const o = await requireOwner(request); const body = await readJson(request) as { action?: string }; const id = params['id'] ?? '';
    if (body.action === 'duplicate') return withDb(db => duplicateTheme(db, o.tgId, id));
    if (body.action === 'apply') return withDb(db => applyThemeToDraft(db, o.tgId, id, body));
    throw new HttpError(400, 'Unknown theme action'); }),
} } });
