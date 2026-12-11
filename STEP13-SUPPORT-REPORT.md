# Step 13 – Support & Help Desk Report

## Implemented
- MongoDB collections: support_tickets, support_messages, support_categories, support_faqs, support_settings, support_activity_logs, GridFS bucket support_files, with unique/partial indexes (ticket_id, user+idempotency key, message_id, ticket+sender+idempotency key, category key, settings key).
- User APIs (/api/me/support, verified session only, feature gate "support"): config, create ticket (JSON or multipart with files), list/search/filter own tickets, ticket detail (internal notes hidden), send message with attachments, close, reopen, published FAQs, attachment download (owner of ticket or Owner only).
- Owner APIs (/api/admin/support, server-side Owner check): tickets list with search (ticket ID, @username, Telegram ID), filters and dashboard counts; detail with activity; reply with attachments; internal notes; status/priority/category update; delete spam; categories CRUD/enable/disable (ticket and FAQ); FAQ create/edit/duplicate/publish/order/search/delete; settings; reports.
- Rules: unique sequential ticket IDs with Owner prefix; per-user create lock + max open tickets; support/new-ticket switches; default priority; auto reply; lazy auto-close of resolved tickets; allowed types, size limit and byte-signature checks; duplicate submits/messages return the original; status-guarded transitions so repeated clicks create no events.
- Notifications (Step 12 Notifications Center): Ticket Created, Owner Replied, Status Changed, Resolved, Reopened, Closed — created only after the change is stored, keyed per event to prevent duplicates, respecting user preferences.
- Every Owner action is written to support_activity_logs and activity_logs.
- UI: Mini App /support and Admin /admin/support connected to these APIs with the existing design; Admin gained Categories and Reports tabs.

## Tests actually run
- Vitest: 30 support tests (create, ID generation, history, messaging, Owner reply, attachments, priority/status, resolve/close/reopen, FAQ CRUD, category CRUD, settings, notifications, duplicate protection, privacy, Owner auth) — passed. Full suite: 471 passed.
- Worker tests: 67 passed. Typecheck passed.
- Browser (stubbed API, 485×1839 and 1280×1800): ticket creation, conversation view, FAQ open, Admin internal note display and Resolve (PATCH sent); no horizontal overflow. The only page error came from Telegram's own script reacting to the test stub.

## Not verified
- Live MongoDB Atlas, Telegram sign-in and real uploads: need MONGO_URI, TELEGRAM_BOT_TOKEN, SESSION_SECRET on Koyeb.
- The Owner must run db-init once on the existing database so new support indexes are created.
