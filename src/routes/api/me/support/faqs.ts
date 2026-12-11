import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import * as sup from '@/lib/backend/support.server';
// Published FAQs only.
export const Route = createFileRoute('/api/me/support/faqs')({ server: { handlers: {
  GET: api(async ({ request }) => { const s = await requireUser(request); return withGatedDb(request, 'support', async db => { await requireActiveUser(db, s); return sup.publishedFaqs(db, new URL(request.url).searchParams.get('q') ?? ''); }); }),
} } });
