import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import * as sch from '@/lib/backend/scheduler.server';
// Owner only: verified server-side on every request.
const run = <T,>(request: Request, fn: (db: import('mongodb').Db, a: sch.Actor) => Promise<T>) => requireOwner(request).then(s => withDb(db => fn(db, { tgId: s.tgId, isOwner: true })));
import { z } from 'zod';
export const Route = createFileRoute('/api/admin/scheduler/rules/$id')({ server: { handlers: {
  PUT: api(async ({ request, params }) => { const b = await readJson(request); return run(request, (db, a) => sch.saveRule(db, a, b, params['id'] ?? '')); }),
  PATCH: api(async ({ request, params }) => { const { enabled } = z.object({ enabled: z.boolean() }).parse(await readJson(request)); return run(request, (db, a) => sch.toggleRule(db, a, params['id'] ?? '', enabled)); }),
  DELETE: api(({ request, params }) => run(request, (db, a) => sch.deleteRule(db, a, params['id'] ?? ''))),
} } });
