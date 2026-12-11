# Step 18 — Stage 4 verified fixes

Date: 2026-12-10. This is a stage report, not final Step 18 acceptance.

Historical storage prerequisites are superseded by `MONGODB-BACKUP-REPORT.md`; current backups use only MongoDB and no external storage credentials.

## Delivered without rebuilding Steps 1–17

- Owner Dashboard uses the existing protected `/api/admin/stats` endpoint, now backed by `dashboard.server.ts`. Users, activity, acknowledged forwarding queue entries, verified payments, credited referral rewards and UTC daily chart readings come from MongoDB. Missing readings display unavailable placeholders, not sample counts. Worker readiness requires a recent running heartbeat; payment-provider readiness remains explicitly unverified.
- Dashboard navigation now opens Database, Integrations and Logs; search filters available sections and System Tools opens Database. The narrow-phone banner no longer compresses its main text between fixed-width content.
- Mini App Analytics uses scoped forwarding APIs and reports, actual task statuses, acknowledged/failed/uncertain results and recorded logs. CSV exports contain loaded user records, escape formula-leading values and download directly within user activation. Combined export is one CSV rather than several delayed downloads. Live speed and recipient reads are not claimed. Tabs scroll to the corresponding sections or reveal logs.
- Profile uses authenticated user/plan/wallet data and scoped activity. Group usage counts the same non-removed user scope as group limits, not the stale user mirror. Editing, photo uploads, security controls and logout on this page remain explicitly unavailable; no fake account changes. Notification preferences link to their existing screen.
- Tools keeps its presentation but is information-only. It no longer stores pretend server settings or labels a browser JSON file as a database backup. Real settings/preferences links are provided; sensitive controls cannot claim protection. Tabs navigate the corresponding sections.
- Generic Owner collection writes reject `support_tickets`, `faqs` and `templates`; specialized validated APIs remain the only supported write path for these collections.
- Notification expansion transactionally writes its parent before inserting recipient/Telegram jobs, fences on occurrence/revision/lease, and serializes with existing Owner controls. Full batches return immediately to Queued with their cursor preserved. Pre-submit checks fence on parent status and claim state. Pausing includes claimed unsent jobs. Late outcomes require the original sending owner/state, so recovered unknown outcomes cannot be overwritten. Already submitted Telegram copies cannot be recalled.
- The existing single worker drains active account authorization jobs before restore. Shared lifecycle helpers clear forwarding task markers in `finally`, including errors. No second worker created.

## Audit correction

Stage 1 incorrectly described Forwarding Control's group catalogue as browser-only. Inspection confirmed `group-store.ts` already adapts authenticated MongoDB APIs. That connection was deliberately left unchanged.

## Actual checks

- Full app tests: **567 passed, 42 files, 0 failures**.
- Worker tests: **70 passed, 0 failures**.
- New regression coverage: dashboard real/verified counts, stale heartbeat and ping failure; own/non-removed profile usage; protected collection-write rejection; 501-user consecutive notification batches; parent pause/cancel and cancellation before expansion; late acknowledgement fencing; task-marker cleanup and bounded account-job drain.
- Independent review completed. Its confirmed profile group-count issue was fixed and covered by a regression test. Latest platform build/typecheck entry: **build OK, 2026-12-10T08:10:35Z**.
- Browser checks: **485×1839 and 1280×1800**, using explicit intercepted API fixtures only. Exercised Dashboard links/counts, Profile reads/unavailable edit/activity, Analytics logs and actual CSV download contents, Tools save/restore explanations and preferences link. No captured page runtime errors. Screenshots inspected; Tools had no horizontal page overflow. These are UI checks, not live database/provider integration.
- Actual local signed-out `/api/admin/stats` call returned **401**. Signed-out Dashboard displayed sign-in guidance rather than fabricated statistics.
- Initial failures were real: wrong preferences URL type, a race assertion assuming the first recipient was the sent recipient, stand-in date timezone support, Telegram SDK overwriting browser fixture initData, and Profile hydration mismatch. Corrected and rerun; no unresolved failure from those checks remains.

## Held by Owner choice

Owner chose small fixes only. Shared Telegram bot cooldown and unified notification setting/feature delivery gates are NOT changed. Notification preferences/audience totals, repeating-expiry semantics, lazy subscription expiry consumers and effective forwarding-limit unification remain broader audit questions, not silently changed features. API & Integrations remains its non-secret preview, not a new live provider manager.

## Deployment and next stage

Live Atlas, Telegram, S3, QR authorization, Koyeb restore/restart and real provider delivery are not certified here. Supply the previously documented server-only environment variables, use one Koyeb worker replica, run Owner db-init and test with authorized accounts/groups and a private S3 bucket. Atlas transactions are required for notification serialization and safe restore. Backup cap remains 12 MiB. No database data or schema was changed in this stage.

Stage 5 final full-system acceptance/report is still pending. No Step 19 started. Source changes are saved in Git; publishing/deployment is separate.
