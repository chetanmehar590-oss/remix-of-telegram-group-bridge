import { createFileRoute } from '@tanstack/react-router';
import { api } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { publishedAppearance } from '@/lib/backend/appearance.server';
// Public: the published theme only (no drafts, no user data), so the Mini App is styled before sign-in.
export const Route = createFileRoute('/api/appearance/current')({ server: { handlers: {
  GET: api(async () => withDb(db => publishedAppearance(db))),
} } });
