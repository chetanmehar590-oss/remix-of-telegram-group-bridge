# Step 9 – Content & Templates Manager

## Implemented
- **Owner page `/admin/content`** (same layout): MongoDB list with search, type tabs, category and status filters; create, edit, delete, duplicate, enable/disable, bulk enable/disable/delete; preview (server-validated) before publish; confirmed publish and unpublish; version history with restore; custom categories (add/delete, blocked while in use).
- **Fields**: name, type, category (Welcome, Start, Help, Payment, Subscription, Referral, Forwarding, Notification, Support, Maintenance, Custom + custom), placement, title, body, inline buttons (text + HTTPS URL, max 8), photo/video/document (GridFS upload up to 20 MB with content-signature checks, or HTTPS link), language, display order, enabled, start date, expiry date.
- **Formatting**: `**bold**`, `__italic__`, `[link](https://…)`, emoji; rendered as safe React elements (no raw HTML).
- **Mini App sync** (refresh every 30 s, language from App Settings): Welcome + Dashboard (home), Help Center + Support Page (`/support`), Subscription Page (`/plans`), Payment Page (`/wallet`), Referral Page (`/referrals`), Forwarding Page (`/settings`), Notification Center (`/notifications`), composer labels and template picker. Variables use the signed-in user's real values; unknown values render blank.

## MongoDB
- `content_templates` – draft, published snapshot, version, owner_id, timestamps; unique `name_key`; validator.
- `app_content` – live published snapshots only; unique `content_id`, unique sparse `placement_key` (one per single placement + language); window fields `start_at`/`expires_at`.
- `content_versions` – every create/save/publish/unpublish/enable/disable/restore/delete snapshot; unique (content_id, version).
- `content_categories` – custom categories; unique `name_key`.
- `content_media.*` – GridFS files.
- All four collections are excluded from generic CRUD. Writes run in transactions with optimistic version checks (stale edits → 409) and activity_logs audit entries.

## APIs
Owner-only: `GET/POST /api/admin/content`, `GET/PATCH/DELETE /api/admin/content/:id`, `POST /api/admin/content/:id/action` (publish, unpublish, duplicate, enable, disable, restore), `GET /api/admin/content/:id/versions`, `POST /api/admin/content/preview`, `GET/POST/DELETE /api/admin/content/categories`, `POST /api/admin/content/media`, `GET /api/admin/content/media/:id`.
Public (no user data): `GET /api/content/published?lang=`, `GET /api/content/media/:id` (only while a live published item references it).

## Test results (actual)
- Vitest full suite: **36 files, 412 tests passed** (incl. 23 new content tests: validation, unsafe links, formatting, live window, Owner-only 403, draft vs publish, stale-version 409, duplicate, name/placement conflicts, disable/delete, restore, schedule/expiry hiding, media/category checks, CRUD exclusion, indexes).
- Typecheck: passed.
- HTTP: all 10 Owner routes return 401 unsigned; public routes return 503 (database not configured).
- Browser 360 px and 1280 px: page renders, no runtime errors, no horizontal overflow; outside Telegram the page shows the sign-in requirement instead of data.

## Pending live tests
Live MongoDB CRUD/publish/media upload and Mini App readback need `MONGO_URI`; Owner sign-in needs `TELEGRAM_BOT_TOKEN` and opening the app in Telegram. Not tested live; no deployment claimed. No Telegram messages are sent by this module.
