# STEP 15 – Security & Owner Control Manager

## Implemented
- **Owner authentication**: Telegram WebApp initData HMAC verification (existing), Owner recomputed from `OWNER_TELEGRAM_ID` on every request (never from the client). Every signed token must now match a server-side `security_sessions` record that is unrevoked, unexpired, bound to the signing device (User-Agent hash) and under the per-session API rate limit. Session lifetime comes from Security Settings (15 min – 7 days). Logout revokes the server session and clears the cookie (`HttpOnly; Secure; SameSite=None`).
- **Replay protection**: initData used by a revoked/logged-out session cannot open a new session; initData older than 24 h is rejected.
- **Session hijacking protection**: a token used from a different device is revoked immediately, logged as critical and alerted.
- **Login protection**: failed sign-ins recorded per IP; reaching *Maximum login attempts* within the window blocks the IP temporarily (max 60 min, hard bound). A verified Owner sign-in always passes the IP block — the Owner is never locked out.
- **API security**: per-session rate limit (30–1000 req/min) with `429` + `Retry-After`; existing Owner-only checks, user-scoped queries, Zod validation and sanitized JSON errors; generic CRUD cannot reach security collections; CORS limited to the `CORS_ORIGINS` allow-list in `server/express.mjs`.
- **Security dashboard** (`/admin/security`, existing design kept): Security Status, Active Sessions, Recent Login Activity, Failed Logins (24h), Suspicious Requests, Blocked Users, temporary IP blocks, API Security Status, Last Security Check (Run Security Check pings MongoDB and checks env vars without revealing values).
- **Session management**: list sessions with device/IP/created/last-seen, revoke one, revoke all others, force logout everyone.
- **User security**: search by Telegram ID or @username (regex-escaped), status/warnings, block (timed or until unblocked; sessions revoked), unblock, permanently disable (cannot be unblocked or sign in; worker notification/broadcast audiences exclude it), activity history.
- **Security settings**: session timeout, max login attempts, window, block length, API rate limit, 7 alert switches; maintenance security mode and new-registration control write to the existing App Settings collections. Values outside hard bounds are rejected and tampered stored values fall back to defaults — protections cannot be disabled from the UI.
- **Notifications (Step 12)**: Owner alerts for new Owner login, failed logins, suspicious activity, user blocked, security changes, session revoked, unusual API activity — 7 new Important auto events, deduplicated by event key.
- Removed the demo "Admin Roles & Permissions" panels/tab from Users (single Owner only) and the in-memory security demo helpers.
- Removed the real Owner Telegram ID from all source, tests and reports (tests use a placeholder). Older Git commits still contain it in test files.

## MongoDB collections
| Collection | Indexes / expiry |
|---|---|
| security_sessions | tg_id+revoked_at+expires_at, init_hash, revoked_at+last_seen_at; TTL 2 days after `expires_at` |
| security_logs | created_at, user_id+created_at, event+created_at; TTL 90 days |
| login_attempts | kind+ip+created_at, unique block per IP; TTL via `expires_at` (24 h attempts, block length) |
| blocked_users | user_id+active, active+created_at |
| security_settings | unique key |
| rate_limits | TTL via `expires_at` (2 min buckets) |
No passwords, bot tokens, session secrets or raw initData are stored (initData only as SHA-256 hash).

## Protected endpoints
- `GET/POST /api/admin/security` (Owner): dashboard; actions revoke_session, revoke_others, force_logout_all, block_user, unblock_user, disable_user, save_settings, maintenance_mode, registration, run_check.
- `GET /api/admin/security/users` (Owner): search and activity history.
- `POST /api/auth/telegram` (rate-limited sign-in), `POST /api/auth/logout` (revokes session).
- All existing `/api/me/*` and `/api/admin/*` routes now go through the session store check via `getSession`.

## Test results (actually run)
- `src/lib/backend/security.server.test.ts`: **22 passed** — invalid Telegram auth, fake Owner ID in initData, forged/re-signed tokens, non-Owner on Owner routes (403), missing/expired/revoked sessions, revoke-others, device-mismatch hijack, API rate limit + single alert, IP block after failures (≤15 min), Owner bypass of block + secure cookie, replay after logout, blocked/unblocked/temporary/disabled users, Owner cannot be blocked, search escaping, settings bounds and tamper fallback.
- Full Vitest: **503 passed** (38 files). Worker `node --test`: **67 passed**. Typecheck and build: passed.
- Browser (API stubbed, 485×1839 and 1280×1800): session revoke, user search + block, settings save, toggles rendered; no page errors, no horizontal overflow.

## Not verified live / deployment requirements
Live Atlas, Telegram sign-in and Koyeb were **not** tested (no credentials here). On Koyeb set `OWNER_TELEGRAM_ID`, `TELEGRAM_BOT_TOKEN`, `SESSION_SECRET` (32+ chars), `MONGO_URI` (and optional `CORS_ORIGINS`), then run Owner `db-init` once to create the new collections, indexes and TTL policies. Existing sessions from before this step will be asked to sign in again. Rate limiting is a MongoDB-backed counter (no platform rate-limit primitive).
