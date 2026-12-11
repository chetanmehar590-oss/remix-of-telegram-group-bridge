# Step 17 — Database & Backup Manager

Historical implementation report. Storage details below are superseded by `MONGODB-BACKUP-REPORT.md`: the current app uses MongoDB-only encrypted backup files, no external storage dependency or credentials.

## Status
Implementation delivered, existing Mini App/Admin colors, navigation and shell preserved. Step 18 not started. **Live MongoDB, S3, Telegram and Koyeb acceptance remains blocked by credentials and deployment.** This is a bounded application snapshot/restore manager, not an unlimited Atlas cluster disaster-recovery service.

## Features
- `/admin/database` no longer uses sample records or invented statistics. Owner-only `/api/admin/database` supplies ping response time, actual database name, collection/document counts, indexes, storage/index bytes when permitted, last completed backup, job status/failures, restore history and recorded database errors. Unavailable metrics say unavailable; pool text reports only what the per-request connection proves, not fabricated server-wide telemetry.
- Read-only collection search/detail/count/index inspection; unsafe generic record editing/import/delete/optimization controls removed.
- Manual jobs with request idempotency keys; automatic daily, Monday weekly and first-of-month monthly schedules with local time/IANA timezone; settings saved in MongoDB, automatic backups OFF by default.
- Existing persistent Koyeb worker handles encrypted backup jobs, progress/attempt/lease state, bounded temporary-error retries and restart recovery. Deterministic schedule keys plus a global durable lease prevent duplicate job execution. Restores never automatically retry uncertain outcomes.
- Private S3-compatible object storage via HTTPS/path-style SigV4 requests; no temporary Koyeb disk dependence. AES-256-GCM, unique IV, authenticated format header, canonical EJSON and SHA-256 ciphertext verification; an object is read back and verified before Completed status.
- Owner can prepare 60-second signed encrypted downloads, verify integrity, inspect restore counts/exclusions, explicitly confirm restoration and explicitly confirm deletion. Latest successful and restore-related/safety backups are protected. Retention deletes only eligible old completed files; failed retention deletion is recorded without blocking other queued jobs.
- Restore requires unscheduled maintenance and exact `RESTORE <backup ID>`. Worker drains existing delivery engines, verifies a fresh safety backup, rejects changed collection/index/validator metadata and replaces eligible collections in a majority-committed snapshot transaction. Any insertion error rolls the whole transaction back. Restore history and Step 16 activity audit are written.
- Logs/security settings/current blocks/maintenance preserved; current disabled/banned/inactive user status preserved. Authentication sessions, login attempts, rate buckets, QR authorization jobs and credential fields omitted. Accounts reconnect; task/schedule execution stays paused; pending notification/broadcast copies cancel, forwarding copies skip, interrupted sends remain unknown.
- Backup completion/final failure uses deduplicated Step 12 automatic Owner notifications; settings and bot-contact eligibility still apply. No alert is claimed delivered without existing Telegram acknowledgement logic.
- Restored missing Step 16 `/api/admin/logs`, `/summary`, `/export` handlers (their absence caused pre-existing type errors). Intentionally stage these ignored `logs/` source files so they survive GitHub delivery.

## Collections and metadata
New/control collections: `backups`, `backup_jobs`, `backup_settings`, `backup_runtime`, `restore_history`. Owner database initialization installs indexes for deduplication, job claims, history and settings. Existing `activity_logs`, `system_logs` and `worker_health` hold operation audit/health.

Snapshots dynamically include application collections: users/plans/subscriptions/wallets/transactions/payments/withdrawals, groups/accounts, forwarding tasks/queues/logs/settings, broadcasts/recipients/templates, referrals/rewards, notifications/inbox/templates/queue, support/messages/categories/FAQs/settings, scheduler tasks/rules/execution/retries, security settings/blocks/logs, activity/system/API logs, app/registration/feature/maintenance/limits settings, appearance/themes/versions and GridFS files/chunks. Collection options/validators/index definitions are preserved in manifests. Credential/session collections and backup control metadata are excluded. Views/system collections are not copied. Current audit/security collections are kept rather than overwritten on restoration.

## Architecture and deliberate safeguards
- Backend remains Node/Express + TanStack API routes + existing MongoDB driver; final deployment remains GitHub/Koyeb. Browser never receives storage credentials, encryption keys or MONGO_URI.
- One existing worker replica required. No duplicate backup worker. A persistent restore gate plus local drain hook prevents the existing worker's queues from submitting during replacement.
- **12 MiB plaintext maximum**: backup capture and encryption fail rather than truncate larger databases. This bounds memory and transaction size. Restore additionally requires unchanged collection sets/indexes/validators; it does not recreate schema outside a transaction or overwrite production automatically.
- Captures consistent document data in a MongoDB snapshot transaction; metadata is collected separately and checked against current metadata at restore. Atlas transactions and sufficient permissions are prerequisites.
- Credentials are intentionally absent, so these snapshots cannot recover account authentication or external secrets. Keep environment secrets in a separate secure recovery process. Keep the AES key securely outside MongoDB; losing it makes retained snapshots unreadable. This implementation has no historical key rotation support.
- Safety backups are never automatically retained away. Owner should leave maintenance enabled and inspect accounts/tasks after restoring. Do not edit production data concurrently with a restore. Use a staging database for acceptance before enabling production recovery.

## Actual verification
- New tests: **41 backup/security/schedule/restore tests + 4 MongoDB connection tests = 45**.
- Full Vitest: **555 passed, 39 files; 0 failed**. Removed 3 obsolete database-demo tests.
- Existing worker tests: **67 passed; 0 failed** (`node --test --test-concurrency=2 worker/*.test.mjs`).
- Latest harness build/typecheck: **build OK**; no manual expensive build executed.
- Browser: **485×1839 and 1280×1800**, `/admin/database`: anonymous access disabled; isolated test responses exercised manual queue creation, settings save/readback, collection search/index view, integrity preview, typed restore confirmation/history readback, encrypted download preparation and typed deletion. **No runtime errors or horizontal overflow**; screenshots visually inspected.
- Browser connected-state results used explicit test response stubs, NOT live MongoDB/S3 or a real Owner session. Real authenticated end-to-end backup/restore/delivery cannot be claimed.
- Independent review findings resolved: canonical EJSON version normalization, TypeScript narrowing, restored queue replay prevention, preserved blocks/disabled users. Regression tests cover those fixes.
- Early tests genuinely failed (canonical version, stand-in document IDs and BSON number expectations); corrected and rerun to the passing results above. No test result fabricated.

## Storage/deployment prerequisites and remaining acceptance
The available project secret names do not include `MONGO_URI`, `TELEGRAM_BOT_TOKEN` or any backup storage/encryption settings. No accessible storage connector exists. Provider/bucket selection was asked and is still unanswered.

Configure BOTH Koyeb services with:
- existing `MONGO_URI`, `MONGO_DB_NAME`, `TELEGRAM_BOT_TOKEN`, `OWNER_TELEGRAM_ID`, `SESSION_SECRET` and existing account/payment secrets as needed;
- `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `BACKUP_ENCRYPTION_KEY` (32 random bytes, base64).

Use a private bucket with GetObject/PutObject/DeleteObject on `yonic-backups/*`, HTTPS/path-style compatibility, and lifecycle rules that do not erase protected safety backups. Run Owner `POST /api/admin/db-init` after upgrade; reconcile existing duplicate/conflicting indexes if Atlas reports them. Deploy one existing worker replica with the updated Dockerfile. Test a real Owner manual backup, signed download, tampering rejection, scheduled execution/restart, notifications and transaction rollback/restore in staging. Verify database size is within the documented cap; larger datasets require an expanded backup strategy before production acceptance. Nothing was deployed or published in this turn.
