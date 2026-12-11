import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, readJson, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import * as sch from '@/lib/backend/scheduler.server';
// Signed-in user's own schedules only; identity comes from the verified session.
const run = <T,>(request: Request, fn: (db: import('mongodb').Db, a: sch.Actor) => Promise<T>) => requireUser(request).then(s => withGatedDb(request, 'scheduler', async db => { await requireActiveUser(db, s); return fn(db, { tgId: s.tgId, isOwner: s.isOwner }); }));
export const Route = createFileRoute('/api/me/scheduler/tasks/$id')({ server: { handlers: {
  PUT: api(async ({ request, params }) => { const b = await readJson(request); return run(request, (db, a) => sch.editTask(db, a, params['id'] ?? '', b)); }),
  DELETE: api(({ request, params }) => run(request, (db, a) => sch.deleteTask(db, a, params['id'] ?? ''))),
} } });
