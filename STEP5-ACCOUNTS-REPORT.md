# Step 5 — Telegram Accounts Management

## Acceptance status

Integration code is implemented. **Live acceptance is blocked**, not certified complete: MongoDB and Telegram credentials are not configured, and no Koyeb deployment or real account authorization was tested. Step 6 remains on hold.

## Implemented

- Existing Mini App `/accounts` and Owner `/admin/accounts` retain their colors, overall layout and navigation; sample account rows and fabricated speeds are removed.
- API-backed account lists, real counters, username/Telegram-ID/Owner-ID search, details, creation/last-active/check timestamps, enable/disable, forwarding controls, usage, activity/error history and bulk operations.
- Safe label-only CSV imports create disconnected account records, never verified identities. Metadata exports contain no sessions or credentials.
- Official Telegram MTProto QR authorization through the maintained `teleproto` library in the separate Node/Koyeb worker. Profile identity comes from Telegram, never from browser-supplied fields. QR login can require a separate device.
- Two-step passwords are requested only when Telegram issues that challenge, encrypted temporarily, consumed once, cleared after completion/failure and expired with the authorization request. OTP and session imports are not collected; two-step verification is never bypassed.
- AES-256-GCM session envelopes with random nonces and account-owner/Telegram-ID binding. Session strings are never returned to either page, stored in browser storage or included in exports.
- Real provider profile refresh, authentication-failure classification, reconnection and logout/revocation handling. Revocation disables sending and pauses affected tasks immediately; provider outages do not produce a successful logout/removal status.
- Owner management cannot read credentials or invent account-owner consent. Assignment requires the verified account owner to grant the target user's Telegram ID first. Withdrawing consent invalidates access. Owner disable switches cannot be undone by ordinary users.
- Account assignment to existing database forwarding tasks; one account per task, exclusive MongoDB leases, user/plan/account limits, fresh session verification, protected-content and group-access checks, deterministic Telegram message identifiers and FloodWait deferral. Account failures pause tasks and never fall back to sending as the bot.
- Account sending currently requires the connected account to administer permitted source/target chats. Private-recipient messaging and automatic rotation/session imports remain unavailable. Broader forwarding UI/scheduler completion belongs to Step 6 and later.

## MongoDB operations and collections

The existing **`telegram_accounts`** collection is reused; no parallel `accounts` collection is created.

Persisted fields include `user_id`, verified `telegram_user_id`, `telegram_username`, `first_name`, `last_name`, `account_status`, `connection_status`, encrypted session reference, timestamps, ownership/consent assignment, Owner restrictions, usage counters, limits, leases and errors.

Index/validator definitions are added to the existing Owner database initialization operation: globally unique sparse verified Telegram ID, owner/time, username, assignment and status/check indexes. Unverified legacy metadata is not treated as connected. Removed/revoked records can be replaced by their original app owner after new Telegram approval.

**`telegram_account_jobs`** stores short-lived authorization/refresh/revocation jobs and encrypted conditional challenges, with actor/account indexes and a TTL expiry index. Existing `users`, `plans`, `forwarding_tasks`, `activity_logs` and `system_logs` supply limits, task assignment and audit history.

Account creation/cap checks, settings/audits, authorization persistence and revocation requests use transactions; account leases and counters use conditional atomic updates. Bulk operations are individually audited and report partial completion if a later operation fails. **These database definitions/operations have not been executed against live Atlas here.**

## Backend APIs

| Endpoint | Methods / purpose |
|---|---|
| `/api/me/accounts/` | GET scoped list/search/statistics; POST add disconnected label; PATCH bulk management |
| `/api/me/accounts/:id` | GET details/usage/history/errors; PATCH settings/consent; POST connect, refresh, revoke or remove; DELETE revoke/remove |
| `/api/admin/accounts/` | Owner-only GET all/search, POST add own record, PATCH bulk management |
| `/api/admin/accounts/:id` | Owner-only details, limits, enable/disable, assignment/unassignment, refresh, revoke/remove; QR reconnection remains restricted to the original account owner |
| `/api/me/account-jobs/:id` | GET caller-bound challenge/progress; POST conditional two-step response |
| `/api/me/tasks/:id/account` | PATCH authorized account assignment to an editable task owned by the caller |

Generic account/session reads and writes are blocked. Generic forwarding-task creation is blocked pending the dedicated validated Step 6 task APIs. Mini App account APIs remain user-scoped even when the signed-in person is the Owner. Existing user/profile counters now read connected-account totals from MongoDB.

## Checks actually passed

- **301 Vitest tests across 30 files**, including 30 account rule/API contract tests and 3 safe-import tests, plus existing regressions. Contract tests use isolated doubles; they are not live database or Telegram login tests.
- **11 Node worker tests**, covering consent/ownership, stale/revoked sessions, exclusive leases, provider FloodWait, deterministic message identifiers, one-attempt SDK configuration and existing group gates.
- Worker syntax/import checks passed. Worker startup correctly refused missing `MONGO_URI` and `TELEGRAM_BOT_TOKEN`.
- Local HTTP checks: unsigned and forged account requests **401**; signed non-Owner calls to Owner account APIs **403**; generic account reads **403**, including for Owner. Controlled signed Owner and user database calls returned **503** for missing MongoDB configuration. Controlled signed sessions are not genuine Telegram login certification.
- Playwright checked both account pages at **485×1839** and **1280×1800**: no page runtime errors or horizontal page overflow, no sample accounts, explicit sign-in/unavailable state. Real authenticated account CRUD/QR flows could not be exercised.
- Preview compilation/type checking was checked after the final correction; no separate production deployment or new Koyeb build certification is claimed.

## Missing configuration and pending live tests

Required private environment variables: **`MONGO_URI`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `ACCOUNT_SESSION_KEY`**. `OWNER_TELEGRAM_ID` and the app signing secret already exist in this project. Set the account key/Telegram credentials on both Koyeb services; set `OWNER_TELEGRAM_ID` on the worker too. The AES key must encode exactly 32 cryptographic bytes in base64; no key is committed or supplied in this report.

`DEPLOYMENT.md` and `.env.example` document setup. Keep HTTPS and disable request-body logging for the password challenge endpoint. Do not rotate the encryption key without re-encrypting or revoking existing sessions. Telegram Settings → Devices provides independent revocation after an interrupted worker authorization.

Still pending: live Atlas initialization/CRUD/unique-index/transaction checks; genuine Mini App login; QR approval and conditional two-step verification; real profile/status refresh; revoked/expired session detection; logout/removal; user isolation and Owner changes read back through the Mini App; consent-based assignment; real account forwarding/FloodWait/concurrency; and Koyeb web/worker deployment. No messages were sent and no live account connection is claimed.