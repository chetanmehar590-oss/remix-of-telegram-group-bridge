import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import * as sch from '@/lib/backend/scheduler.server';
// Owner only: verified server-side on every request.
const run = <T,>(request: Request, fn: (db: import('mongodb').Db, a: sch.Actor) => Promise<T>) => requireOwner(request).then(s => withDb(db => fn(db, { tgId: s.tgId, isOwner: true })));
export const Route = createFileRoute('/api/admin/scheduler/rules/')({ server: { handlers: {
  GET: api(({ request }) => run(request, (db, a) => sch.listRules(db, a))),
  POST: api(async ({ request }) => { const b = await readJson(request); return run(request, (db, a) => sch.saveRule(db, a, b)); }),
} } });
