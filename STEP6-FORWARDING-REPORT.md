# Step 6 — Telegram Forwarding Engine

## Status

**Integration code and automated checks are implemented; live acceptance is still blocked.** No messages were sent, no genuine Telegram delivery was tested, and no new Koyeb deployment is claimed. Step 7 has not started.

## Existing pages connected

- User `/settings`: real task creation/drafts, authorized source/target/account selection, custom text, existing source-message IDs/recent messages, supported source media, safe delay preferences, scheduling, start/pause/resume/stop/cancel/delete, progress, acknowledgement/failure/uncertainty counts and history.
- Mini App `/`: existing composer/forward button now creates protected tasks; account/source selectors and task history use the same APIs. Forwarding statistics are no longer hardcoded. Appearance/content presentation modules are preserved and are not claimed to be backend-integrated by this step.
- Owner `/admin/forwarding`: all users' tasks, user-ID search, task details, controls/bulk actions, limits, allowed delays, enable/disable, account/group usage, persisted errors/history, CSV reports and worker heartbeat status.
- Existing page colors, navigation and overall layouts remain; controls were connected and small-screen text fitting corrected. Unsupported parallel rotation, session import and caption rewriting do not claim to operate.

## Backend and MongoDB

| Endpoint | Operations |
|---|---|
| `/api/me/forwarding/` | Authenticated user-scoped GET tasks/history/reports/settings/health; POST validated task creation |
| `/api/me/forwarding/:id` | Scoped GET details and queue errors/message IDs; POST start/pause/resume/stop/cancel/retry; DELETE archived task removal |
| `/api/me/forwarding/settings` | GET Owner safety settings; PATCH the caller's allowed preferences |
| `/api/admin/forwarding/` | Owner-only GET all tasks/reports and POST create tasks for a validated user |
| `/api/admin/forwarding/:id` | Owner-only details and controls for any task, checked against its original owner's resources |
| `/api/admin/forwarding/settings` | Owner-only global settings and enable/disable |

Reuse **`forwarding_tasks`**; add definitions for **`forwarding_queue`, `forwarding_logs`, `forwarding_settings`, `worker_health`** through the existing database initializer. Fields include original user ownership, source/targets/account, message selection or text, status, schedule/cursor, timestamps, errors, retries, locks and provider acknowledgement IDs. Session credentials remain confined to the encrypted Step 5 account store.

Task creation/cap checks/audits and control writes use transactions. Creation has a per-user idempotency key. Queue uniqueness is `(taskId, targetChatId, sourceMessageKey)`. Queue progress/report counters are computed from persisted job states, not fabricated task percentages. Deletion archives the task and retains history.

The new schemas/indexes/transactions are **definitions and implemented operations, not live Atlas certification**. Generic task/schedule writes cannot bypass the protected forwarding APIs.

## Worker behavior

- Existing separate Node/Koyeb worker is retained, with modular queue processing rather than long in-memory sending loops.
- Validated version-2 tasks only; no automatic execution of legacy unchecked tasks or unrelated scheduler kinds.
- One-off scheduling and optional authorized polling of new source messages, with a durable snapshot/cursor. Automatic tasks do not repeatedly broadcast the same custom text.
- Task/account/message leases, provider request deadlines, restart recovery and unique queue upserts. Safe unsent claims recover automatically.
- Telegram message acknowledgements are required before a queue row becomes `sent`; returned message IDs are recorded. This is **not** a claim that a human read or received the message.
- An interrupted or otherwise uncertain submission becomes `unknown` and pauses; it is not blindly resent. No exactly-once guarantee across MongoDB and Telegram is claimed. Inspect Telegram before cancelling/recreating uncertain work.
- Source/destination user administration, bot permissions, connected-account administration, Owner restrictions, account consent/assignment and active-user/plan access are checked. Private recipients and protected-content forwarding are rejected.
- Account and user daily/monthly limits reserve real attempts. Owner/account/group intervals and exact provider FloodWait timestamps are honored; waits cannot be overridden by Resume.
- Known pre-submit transient failures have bounded retries; authentication/permanent access errors pause as configured. An account task never falls back to a different sender or bot.
- Heartbeats distinguish active versus stale/offline workers. SIGTERM/SIGINT stop new claims and preserve unsent work; QR waits are aborted. An in-flight request may finish and cannot be unsent.

## Tests actually passed

- **333 Vitest tests in 32 files**, including 12 new pure forwarding-rule tests and 20 new protected API/driver-contract tests, plus existing regressions.
- **30 Node worker tests**: 19 Step 6 queue/recovery/provider tests plus 11 existing account/group tests. Covered acknowledgement-only sent state, due-time scheduling, task locking, restart recovery, unique snapshots, exact FloodWait, no uncertain resends, pause/stop before submission, disabled forwarding, graceful claim shutdown, bounded preparation retries and conservative RPC failure classification.
- Worker syntax/import checks passed.
- Local HTTP: unsigned/forged requests **401**; controlled signed non-Owner calls to Owner APIs **403**. Controlled signed Owner/user database calls returned **503** because MongoDB is not configured. These signed test sessions are not genuine Telegram login acceptance.
- Playwright: `/`, `/settings`, `/admin/forwarding` checked at **360×1600, 485×1839 and 1280×1800**. No page runtime errors or horizontal overflow after fitting corrections. Tabs/history were opened, and unsigned draft submission was rejected rather than showing false success.
- Preview build/type-check log reported **build OK** after corrections.
- Worker startup correctly refused missing MongoDB/bot credentials.

Contract doubles and provider fixtures exist only inside tests; they are **not real accounts, database operations or delivered messages**. The central authenticated real-network flow could not be exercised.

## Live acceptance blockers and next checklist

Missing: **`MONGO_URI`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `ACCOUNT_SESSION_KEY`**, a running Koyeb worker and an authorized source/target test group/account. `OWNER_TELEGRAM_ID` and the app signing secret exist in the project; configure the required matching secrets on Koyeb as documented in `DEPLOYMENT.md`.

Pending live checks:
1. Initialize Atlas collections/indexes and exercise real transaction/idempotency/concurrent-cap behavior.
2. Sign in with genuine Telegram Mini App data, authorize the account and verify source/target permissions.
3. Forward one controlled text message and inspect the actual returned Telegram message ID in the destination.
4. Check source photo/video/document forwarding without bypassing protected content.
5. Start, pause, resume, stop, cancel/delete and read history through both real user and Owner pages.
6. Verify a scheduled task at its due time and a new-source-message automatic task.
7. Restart/terminate the deployed worker during safe pre-submit work, then test uncertainty handling without duplicate sends.
8. Verify real provider waits, rate limits, revoked sessions, expired plans, user isolation and Owner changes read back in the Mini App.

No live-forwarding, production-readiness or Koyeb deployment certification is made until these checks pass.