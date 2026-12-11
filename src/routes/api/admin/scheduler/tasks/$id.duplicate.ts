import { createFileRoute } from '@tanstack/react-router';
import { withDb } from '@/lib/backend/mongo.server';
import { api, requireOwner } from '@/lib/backend/http.server';
import * as sch from '@/lib/backend/scheduler.server';
// Owner only: verified server-side on every request.
const run = <T,>(request: Request, fn: (db: import('mongodb').Db, a: sch.Actor) => Promise<T>) => requireOwner(request).then(s => withDb(db => fn(db, { tgId: s.tgId, isOwner: true })));
export const Route = createFileRoute('/api/admin/scheduler/tasks/$id/duplicate')({ server: { handlers: {
  POST: api(({ request, params }) => run(request, (db, a) => sch.duplicateTask(db, a, params['id'] ?? ''))),
} } });
