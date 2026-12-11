import { createFileRoute } from '@tanstack/react-router';
import { withGatedDb } from '@/lib/backend/app-config.server';
import { api, requireActiveUser, requireUser } from '@/lib/backend/http.server';
import * as sch from '@/lib/backend/scheduler.server';
// Signed-in user's own schedules only; identity comes from the verified session.
const run = <T,>(request: Request, fn: (db: import('mongodb').Db, a: sch.Actor) => Promise<T>) => requireUser(request).then(s => withGatedDb(request, 'scheduler', async db => { await requireActiveUser(db, s); return fn(db, { tgId: s.tgId, isOwner: s.isOwner }); }));
export const Route = createFileRoute('/api/me/scheduler/tasks/$id/duplicate')({ server: { handlers: {
  POST: api(({ request, params }) => run(request, (db, a) => sch.duplicateTask(db, a, params['id'] ?? ''))),
} } });
