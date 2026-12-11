# Step 10 – App Settings Manager report

## Built
- Admin `/admin/app-settings` (same layout/tabs) loads from and saves to MongoDB. New fields: logo URL, Mini App URL, support username, contact info, date format, Telegram login, require verified user (username), welcome message, referral registration, monthly limit, max scheduled tasks, max message length, allowed media, max upload size, account daily usage limit, plan-wise effective limits, maintenance start/end, Enable/Disable Maintenance buttons and status.
- Mini App syncs from `GET /api/public/app-config` every 15 s (and on focus). Owner is never gated.

## MongoDB
`app_settings`, `registration_settings`, `system_limits`, `feature_flags`, `maintenance_settings` — one `{key:"global", values, updated_by, created_at, updated_at}` doc each, unique `key` index, `$jsonSchema` validators, writes in an Atlas transaction with an `activity_logs` audit. Generic CRUD writes to these collections are refused.

## APIs
| Method | Path | Access |
|---|---|---|
| GET | /api/admin/app-settings | Owner |
| PUT | /api/admin/app-settings | Owner (all sections) |
| PATCH | /api/admin/app-settings/{general,registration,limits,features,maintenance} | Owner |
| POST | /api/admin/app-settings/maintenance `{action:"enable"|"disable"}` | Owner |
| GET | /api/public/app-config | Public (no user data) |

## Server-side enforcement
- Every `/api/me/*` route (groups, accounts, account jobs, forwarding, referrals, wallet/deposits/withdrawals, subscription) checks maintenance (503), its feature flag (403) and force-join membership via Bot API `getChatMember` (cached 10 min).
- Sign-in: Telegram login off, registrations closed, username requirement, referral registration off.
- Limits: account cap = min(plan, global); group cap = min(plan, global) and group creation toggle; scheduler flag, max scheduled tasks, message length and media for forwarding tasks; upload size/media types for content uploads; worker applies global daily/monthly and account-daily caps and pauses forwarding during maintenance / when forwarding is off, and broadcasts when Broadcast Features is off.

## Tests actually run
- Vitest: 423/423 passed (11 new Step 10 rule tests + updated store tests). Typecheck and build OK. Worker node tests: 67/67 passed; syntax checks OK.
- HTTP: all Owner endpoints 401 unsigned/forged; public config 503 (MONGO_URI missing).
- Browser at 485×1839 and 1280×1800: admin page and Mini App load, no runtime errors, no horizontal overflow.

## Pending live tests (credentials missing)
MongoDB CRUD of settings, Owner sign-in and save, Mini App sync from real data, force-join verification, maintenance blocking a real user, worker gates — need `MONGO_URI`, `TELEGRAM_BOT_TOKEN`, opening inside Telegram and the deployed worker.
