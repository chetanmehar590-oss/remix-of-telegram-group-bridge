# Current roadmap — Step 18 integration audit

- [x] Replace external backup storage with bounded encrypted MongoDB files; preserve validation, restore safety, Owner-only downloads and the existing screen.
- [x] Remove external storage dependency/configuration; update deployment guidance; 574 app + 70 worker tests and phone/desktop download checks passed. Report: MONGODB-BACKUP-REPORT.md.

- [x] Stages 1–3: functionality, security/database and worker source audits.
- [x] Stage 4: real Dashboard/Analytics/Profile reads, honest Tools controls, generic-write restrictions, notification batch/result fencing and restore drain fixes; tests, browser checks and Git.
- [ ] Shared notification gates and shared Telegram cooldown: deferred by Owner (small fixes only); require separate estimate/approval.
- [x] Stage 5: final report, 567 app + 70 worker tests, typecheck/build, 14 real signed-out phone/desktop screen checks and 25 API rejection checks; narrow Telegram attribute compatibility fixes.
- [ ] Live API & Integrations manager: existing non-secret preview only; awaits separate Owner scope/approval.
- [ ] Live acceptance for Steps 1–17: requires MongoDB Atlas, Telegram, account credentials, backup encryption key and deployed single Koyeb worker; Owner db-init required. Backup snapshot cap remains 12 MiB.

Steps 1–17 remain intact. No Step 19 work.
- [ ] Update OWNER_TELEGRAM_ID, SESSION_SECRET, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET via secure form
- [ ] Koyeb deployment: confirm which secrets must also be set on Koyeb web/worker and webhook re-registration steps
- [ ] Hosting plan: code on GitHub, web + worker on Koyeb; give exact env var placement and post-deploy steps (db-init, webhook register)
- [ ] Secrets form declined by user; values to be entered directly in Koyeb (or Lovable Project Settings > Secrets if preview needs them)
