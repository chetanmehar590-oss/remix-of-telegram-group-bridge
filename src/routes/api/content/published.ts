import { createFileRoute } from '@tanstack/react-router';
import { api } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { publishedContent } from '@/lib/backend/content.server';
// Public: live published Mini App content only (no user data), so the welcome screen renders before sign-in.
export const Route = createFileRoute('/api/content/published')({ server: { handlers: {
  GET: api(async ({ request }) => withDb(db => publishedContent(db, new URL(request.url).searchParams.get('lang') ?? 'en'))),
} } });
