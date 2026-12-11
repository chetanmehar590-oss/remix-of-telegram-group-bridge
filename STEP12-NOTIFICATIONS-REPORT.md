# Step 12 – Notifications Center: Report

## Built
- **Owner page `/admin/notifications`**: 8 count tiles; create all 11 types (title, message, description, image, button, priority, expiry); 10 audiences, user search, audience preview; send now / schedule with timezone / daily-weekly-monthly repeat; draft, edit, pause, resume, cancel, delete, retry failed Telegram copies.
- **Tabs**: Send Notification, Notification Templates, Auto Alerts, Scheduled, History, Settings, Notification Settings, Reports (CSV export, per-notification failures and activity log).
- **Mini App `/notifications`**: real inbox (All/Unread/Read/History, categories, search, details, images, buttons, mark read/all, delete), unread badge, **Notification Preferences** (Telegram on/off, per-type opt-out; Important and Maintenance always in-app).
- **Automatic notices** after real events with dedupe: welcome, subscription activated/expiring/expired, payment success/failure, referral reward, forwarding started/completed/failed, account disconnected, maintenance started/completed. Support Ticket Reply waits for Step 13 (support not yet database-backed).
- **Worker**: expansion into inbox rows, optional Telegram copies via Bot API queue (~1/sec), retry, recovery, dedupe; only Telegram message-ID acknowledgements count as sent; uncertain sends are never retried.

## MongoDB collections
`notifications`, `notification_recipients`, `notification_queue`, `notification_logs`, `notification_settings`, `notification_templates`, GridFS `notification_media`; user preferences in `users.notification_prefs`.

## Security
Owner-only admin APIs (Owner recomputed from `OWNER_TELEGRAM_ID`), users read/modify only their own rows, banned users excluded, image uploads validated server-side, optimistic revisions on Owner edits.

## Verification (this sandbox)
- Vitest: 447 passed (32 notification tests: targeting, preferences, dedupe, schedules, recurrence, worker delivery, Owner controls). Worker tests: 67 passed. Typecheck/build OK.
- Browser at 485×1839 and 1280×1800: Owner page tabs, Mini App inbox + preferences, home page — no runtime errors, no horizontal overflow. Signed-out state correctly shows "Owner sign-in required" / "Open the Mini App from Telegram".
- Fixed: Owner and Mini App notification pages crashed on load in the browser (mongodb pulled into browser bundle).

## NOT verified (credentials missing)
Live Atlas reads/writes, Owner sign-in, real settings/templates saves, real report counts, Telegram delivery and Koyeb worker running. Needs `MONGO_URI`, `TELEGRAM_BOT_TOKEN`, Owner Telegram sign-in and the deployed worker.

## Known limitations (see codebase notes)
Controls can race with worker expansion; one-minute gaps between batches for very large audiences; repeat series reuse the first expiry; Notifications and Broadcasts keep separate Telegram cooldowns; tiles count different units (notices vs inbox rows vs Telegram jobs).
