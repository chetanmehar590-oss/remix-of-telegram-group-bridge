import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { listCategories, createCategory, deleteCategory } from '@/lib/backend/content.server';
export const Route = createFileRoute('/api/admin/content/categories')({ server: { handlers: {
  GET: api(async ({ request }) => { const o = await requireOwner(request); return withDb(db => listCategories(db, o.tgId)); }),
  POST: api(async ({ request }) => { const o = await requireOwner(request); const body = await readJson(request); return withDb(db => createCategory(db, o.tgId, body)); }),
  DELETE: api(async ({ request }) => { const o = await requireOwner(request); const name = new URL(request.url).searchParams.get('name') ?? ''; return withDb(db => deleteCategory(db, o.tgId, name)); }),
} } });
