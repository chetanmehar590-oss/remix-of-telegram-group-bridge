import { createFileRoute } from '@tanstack/react-router';
import { api } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { publicMedia } from '@/lib/backend/content.server';
// Public: serves media only while a live published item references it.
export const Route = createFileRoute('/api/content/media/$id')({ server: { handlers: {
  GET: api(async ({ params }) => withDb(db => publicMedia(db, params['id'] ?? ''))),
} } });
