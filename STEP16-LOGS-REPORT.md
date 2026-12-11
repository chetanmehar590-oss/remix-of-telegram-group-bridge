# STEP 16 – Logs & Reports Manager

## Implemented
- **Owner dashboard** `/admin/logs` (existing layout kept; all sample data and fake charts removed). Tiles counted live from MongoDB: Total Activities, User Actions, Forwarding Logs, Successful Messages, Failed Messages, Broadcast History, Scheduled Tasks, Login Activities, Security Events, API Errors.
- **Log tabs**: User Activity, Forwarding, Broadcasts, Scheduler, Scheduler Retries, Security, API Errors, Worker Errors, Financial Transactions.
- **Forwarding logs**: source chat, target chat, Telegram account, source message ID, sent message IDs, status, time, attempts, FloodWait flag, failure details. The worker now writes one outcome log per job attempt (sent / failed / retry / unknown).
- **Broadcast report**: totals for recipients, delivered, failed, pending, cancelled and delivery %, plus per-broadcast start/completion time in the Broadcasts tab.
- **Scheduler report (Step 14)**: task counts by status, execution history (`task_execution_logs`) and retry history (`task_retries`).
- **Security logs (Step 15)**: Owner logins, failed sign-ins, suspicious activity, blocks, session revocations, settings changes (`security_logs`).
- **User activity**: existing logging for login, subscription changes, groups, accounts, forwarding, referrals and support; added a `register` entry. Mini App users can read only their own activity at `/api/me/activity` (no internal details).
- **Search & filters**: Telegram ID, @username (looked up in users), activity type, status, success/failure, date range (UTC, inclusive), pagination (25 per page), newest/oldest sorting.
- **CSV export**: activity, forwarding, broadcast, scheduler, security and financial transactions. Uses the open tab's filters, up to 10,000 rows. Credential-like fields are redacted and spreadsheet formulas escaped. Each export is recorded in `report_exports`.
- **API errors**: 5xx responses are logged best-effort to `system_error_logs`, deduplicated per route/message/minute, with IDs and secrets stripped.
- **Retention**: Owner sets 7–730 days per log collection. The worker purges hourly. Money and queue records are never deleted.
- **Worker**: logging failures never block forwarding (caught). Unique `dedupe_key` prevents duplicate logs after restarts.

## MongoDB collections
Reused: `activity_logs`, `forwarding_logs` (new indexes incl. unique sparse `dedupe_key`), `broadcast_logs`/`broadcasts`, `task_execution_logs` (serves as **scheduler_logs**), `task_retries`, `security_logs`, `system_logs` (worker errors), `transactions`.
New: `system_error_logs` (unique fingerprint+minute, TTL 30 days), `report_exports` (TTL 180 days), `logs_settings` (retention).

## API endpoints
- `GET /api/admin/logs` (Owner): kind, q, type, status, outcome, from, to, page, size, dir
- `GET/PUT /api/admin/logs/summary` (Owner): dashboard counts / retention settings
- `GET /api/admin/logs/export` (Owner): sanitized CSV
- `GET /api/me/activity` (signed-in user): own activity only

## Test results (actually run)
- `src/lib/backend/logs.server.test.ts`: **13 passed**. Covers query validation, pagination and sorting, search by ID/username/type/date, success/failure filtering, FloodWait details, redaction, summary counts, broadcast percentages, CSV escaping and export record, Owner-only list/export (401/403/200), user privacy, API error dedupe, worker dedupe, retention purge and bounds.
- Full Vitest: **513 passed** (38 files; removed the old sample-log tests). Worker `node --test`: **67 passed**. Typecheck: passed.
- Browser (API stubbed, 485×1839 and 1280×1800): pagination, tab switch, username filter sent to the server, CSV download. No page errors, no horizontal overflow.

## Remaining live testing
Not run against live Atlas, Telegram or Koyeb (no credentials here). After deploying, run Owner `db-init` once to create the new indexes and TTL policies. Then send a real forwarding task and broadcast, and confirm the logs and counts appear. Restart the worker to confirm retention runs.
