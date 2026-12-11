import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireUser } from '@/lib/backend/http.server';
import { saveDestinations } from '@/lib/backend/dialog-discovery.server';

export const Route = createFileRoute('/api/me/groups/destinations')({ server: { handlers: {
  PUT: api(async ({ request }) => {
    const actor = await requireUser(request);
    const input = await readJson(request);
    return withGatedDb(request, 'groups', db => saveDestinations(db, actor, input));
  }),
} } });