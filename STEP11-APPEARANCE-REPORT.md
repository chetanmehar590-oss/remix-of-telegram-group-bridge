# Step 11 – Appearance & Theme Manager: Implementation Report

## What was built
- **Owner page `/admin/appearance`** (same shell, header, bands, 3-column layout): sections Theme, Colors, Branding, Typography, Background, Buttons, Cards, Sidebar, Header, Navigation, Mobile Layout; live Mobile/Desktop preview of real Mini App pages; Themes panel (Use, Create, Edit/Update, Duplicate, Delete); Published Versions with Restore; Reset to Default, Save Draft, Publish Theme, Preview Full App.
- **Colors** (picker + HEX): primary, secondary, accent, background, card, text, border, button, active menu, gradient start/end. New colors default to "Automatic" so the original look is unchanged.
- **Themes**: built-in Dark and Light (read-only, can be duplicated) and custom themes in MongoDB.
- **Branding**: brand name, tagline, login-screen title/subtitle (shown on the Mini App home when the visitor is not signed in), dashboard label, app logo, header logo, Mini App icon, favicon.
- **UI options**: button radius, card radius, border style, shadow style, font family/size, button style, card style, sidebar, header, icon stroke style, page spacing, menu style/icons, mobile padding/tagline.

## Draft vs published
Edits stay local until **Save Draft** (stored in MongoDB as the draft). Users only receive the **published** snapshot; **Publish** copies the draft and records a new `theme_versions` entry. **Restore** republishes an older version as a new version. **Reset** resets the draft only. All writes use optimistic versions (409 on stale edits), Atlas transactions and `activity_logs` audit entries.

## MongoDB
| Collection | Contents |
|---|---|
| appearance_settings | `_id: "current"`: draft, published, version, published_version, timestamps |
| themes | custom themes (`key` unique, name, settings, version, owner_id, timestamps) |
| theme_versions | published snapshots (unique version), action, owner_id, created_at |
| branding_assets | image metadata (kind, mime, size, width, height, owner_id, created_at); bytes in GridFS bucket `branding_files` |
Validators and indexes are created by the existing db-init. All four are excluded from generic CRUD.

## APIs
Owner-only: `GET/PUT /api/admin/appearance` (current theme / save draft), `POST /api/admin/appearance/action` (publish, reset, restore), `POST /api/admin/appearance/preview`, `POST /api/admin/appearance/themes` (create), `PATCH/DELETE /api/admin/appearance/themes/:id`, `POST /api/admin/appearance/themes/:id/action` (duplicate, apply to draft), `POST /api/admin/appearance/assets` (upload).
Public: `GET /api/appearance/current` (published only), `GET /api/appearance/assets/:id` (only images used by the published theme; Owner may view draft images). `/api/app/config` now returns the published theme.

## Image security
PNG/JPEG/WebP only, ≤ 2 MB, magic bytes must match the declared type, real pixel size read from the file, size limits per kind, icons/favicons must be square. SVG and URLs/inline data are rejected. Served with `nosniff` and a sandbox CSP.

## Mini App sync
The Mini App polls the published theme every 30 seconds (and on focus); colors, branding, logos, favicon, buttons and cards update without reinstalling. Before anything is published the original design is shown.

## Test results (actual)
- New tests: 31 passed (store, image validation, MongoDB contracts covering primary/secondary changes, dark/light/custom, fonts, buttons, cards, draft isolation, publish, restore, reset, theme CRUD, duplicate names, built-in protection, stale-edit 409, public image rule, Owner-only 403).
- Full suite: 39 files, 439 tests passed. Typecheck passed.
- Browser at 485×1839 and 1280×1800: page renders, no horizontal overflow, no runtime errors; without Owner sign-in the page shows an alert and Save/Publish stay disabled. Mini App home looks unchanged.

## Pending live tests (credentials missing)
`MONGO_URI` and `TELEGRAM_BOT_TOKEN` are not configured here and the Owner cannot sign in from this preview, so these were **not** run live: real MongoDB CRUD, logo upload to GridFS, publish → open Mini App sync, restore on Atlas. Run them after deploying to Koyeb with those variables set and opening `/admin/appearance` from Telegram as Owner 1000000001.
