# Step 14 – Scheduler & Automation Report

## Features implemented
- Owner dashboard (/admin/scheduler): total, pending, running, completed, failed and paused counts; next scheduled execution; tabs for all tasks, recurring, forwarding, broadcasts, notifications, automation rules and task logs.
- Task management: create, edit (revision-checked), delete, pause, resume, run now, cancel, duplicate (created paused), search (name, source, user ID) and status filter. Every Owner action is written to activity_logs.
- Scheduling: one-time, daily, weekly, monthly and repeat-interval (≥15 min); local date/time in a chosen timezone (DST-safe, non-existent times rejected); start and optional expiry.
- Telegram automation through existing engines only: Message Forwarding and Group Messages (a fresh forwarding job cloned from an existing forwarding task), Broadcasts (a fresh queued broadcast, audience recalculated at run time), Notifications (a fresh queued notification), Content Delivery (a published content item delivered as an in-app notification). The scheduler never calls Telegram; rate limits, FloodWait and delivery confirmation stay with those engines.
- Automation rules: triggers New user registered / Plan expiring soon / User inactive (N days); action = notification; execution time and repeat schedule; repeat condition once-per-user or every run; enable/disable; retries and failure handling.
- Failure handling per task/rule: max retries (0–5), exponential retry delay, then mark failed / pause / skip to next run. Permanent problems (deleted source, inactive owner, empty audience) are not retried.
- Mini App /schedule: real data; users pick one of their own forwarding tasks, set date/time/timezone/repeat/duration, and can edit, pause, resume, run now, cancel, duplicate, delete and view history.

## MongoDB collections
scheduled_tasks, automation_rules, task_execution_logs, task_retries (indexes on status/enabled/next_run_at, lease expiry, user, per-creator idempotency key, unique rule-hit dedupe key). Run db-init once on the existing Atlas database to create them.

## API endpoints
- User (session + Scheduler feature gate): GET/POST /api/me/scheduler/tasks; PUT/DELETE /api/me/scheduler/tasks/:id; POST …/:id/control (pause|resume|run_now|cancel); POST …/:id/duplicate; GET …/:id/logs; GET /api/me/scheduler/sources.
- Owner (server-side Owner check): the same under /api/admin/scheduler plus GET /logs, GET/POST /rules, PUT/PATCH/DELETE /rules/:id.

## Worker integration
worker/scheduler-engine.mjs runs every 2 s inside worker/worker.mjs: recovers expired leases, claims due items with a 60 s lease, re-checks feature flags and maintenance, hands off with deterministic keys `sched:<kind>:<id>:<occurrence>` (a restart can never create a second job), then advances the next run. Owner pause/cancel wins because the finish step only writes while the worker still holds the running lease. Jobs already handed off are controlled from Forwarding/Broadcasts/Notifications.

## Server-side limits
Users: only their own forwarding tasks; plan `scheduledTasks` and App Settings `maxScheduledTasks`; Scheduler switch; banned/inactive users refused. At run time the plan's active forwarding-task limit is checked; daily/monthly message, account and group limits are enforced by the forwarding engine when sending.

## Tests actually run
- Vitest: 18 new scheduler tests (create/edit, timezone conversion and DST, recurrences and expiry, pause/resume/run-now/cancel/duplicate/delete, duplicate prevention, restart recovery without duplicate hand-off, retry backoff and failure handling, maintenance stop, Owner-pause-during-run, user/Owner authorization, plan and global limits, automation rules). Full suite: 484 passed, 0 failed.
- Worker node tests: 67 passed. Typecheck passed. Build OK.
- Browser (stubbed API, 485×1839 and 1280×1800): Mini App create and pause, Admin create and logs; no page errors, no horizontal overflow.

## Remaining live deployment requirements
- MONGO_URI, TELEGRAM_BOT_TOKEN, SESSION_SECRET, OWNER_TELEGRAM_ID on Koyeb web and worker services; deploy Dockerfile.worker as a Worker.
- Run db-init once. Live Atlas, Telegram delivery, FloodWait under load and Koyeb restarts have not been tested.
