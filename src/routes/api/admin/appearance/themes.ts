import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { createTheme } from '@/lib/backend/appearance.server';
export const Route = createFileRoute('/api/admin/appearance/themes')({ server: { handlers: {
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => createTheme(db, o.tgId, body)); }),
} } });
