# Step 8 — Broadcast & Messages Manager

## Acceptance status

**Implementation and local automated checks completed; live acceptance is blocked.** The existing Owner page, Mini App designs, navigation, theme, Express host and Koyeb worker architecture were retained. No broadcasts or transactions were simulated in the application, and no Telegram messages were sent during development. Step 9 has not started.

The current project has `OWNER_TELEGRAM_ID`, `SESSION_SECRET` and `TELEGRAM_WEBHOOK_SECRET`, but **`MONGO_URI` and `TELEGRAM_BOT_TOKEN` are missing**. A running deployed Koyeb worker and a controlled user who has contacted the bot are also required. Therefore this report does **not** certify live MongoDB CRUD, actual Telegram delivery, real Telegram Owner login, Koyeb deployment or real-network restart behavior.

## Owner page integration

`/admin/broadcasts` no longer imports the sample broadcast store. It reads authenticated MongoDB API results, with periodic refresh and explicit refresh controls.

- Actual registered, eligible, active and inactive user counts, broadcast totals and sent/failed/pending/uncertain totals.
- Worker heartbeat freshness, not an assumed connected status.
- Searchable and date-filtered history, status filters, drafts and scheduled views, pagination and CSV history export for the displayed filtered page.
- Text/photo/video/document/file composition, captions, inline HTTPS buttons, plain/HTML/MarkdownV2 formatting, message/media previews, draft create/edit/delete and duplicate-as-new composition.
- Persistent uploaded media in authenticated MongoDB GridFS; no public media links, bot tokens or volatile filesystem media references are exposed.
- All eligible, selected, Free, Basic, Pro, Premium, Ultra, active, inactive, recently registered and expired-subscription audiences. These match stored plan codes; no missing plan or subscriber list is invented.
- Audience search and preview with total counts and paginated real recipient records; selected recipients must still qualify as verified bot contacts.
- Send now, timezone-aware schedule, daily/weekly repeat, start/pause/resume/cancel, safe failed-message retry and stop-repeat controls.
- Delivery details include total recipients, acknowledged/failed/pending/uncertain counts, percentage, start/completion timestamps and actual provider error classification.
- Searchable, date-filtered, paginated recipient reports and full filtered report export, limited to 100,000 rows; narrow filters for larger datasets. CSV serialization escapes formula fields.
- Without authentication or services, errors and unavailable counts are shown instead of sample statistics or success messages.

## Authenticated API surface

Each handler checks the signed session and recomputes the single Owner from the server environment before reading input/media or connecting to MongoDB. Shared broadcast operations also check the current Owner ID. Browser API calls use the existing in-memory session client; there are no new browser-stored credentials.

| Method | Path | Action |
|---|---|---|
| GET | `/api/admin/broadcasts` | Overview, statistics, templates, filtered history and worker status |
| POST | `/api/admin/broadcasts` | Idempotent draft, immediate queue or schedule creation |
| GET | `/api/admin/broadcasts/:id` | Broadcast details and actual aggregated recipient counts |
| PATCH | `/api/admin/broadcasts/:id` | Validated unprepared draft/schedule edit |
| DELETE | `/api/admin/broadcasts/:id` | Guarded draft/cancelled deletion |
| POST | `/api/admin/broadcasts/:id/control` | `start`, `pause`, `resume`, `cancel`, `retry`, `stop-repeat` |
| POST | `/api/admin/broadcasts/audience-preview` | Eligible audience count and paginated search |
| GET | `/api/admin/broadcasts/reports` | Paginated delivery reports and filters |
| GET | `/api/admin/broadcasts/export` | Full filtered report rows for CSV export |
| POST | `/api/admin/broadcasts/templates` | Create reusable text/button/format template |
| PATCH / DELETE | `/api/admin/broadcasts/templates/:id` | Edit/delete template |
| POST | `/api/admin/broadcasts/media` | Owner-only multipart upload |
| GET | `/api/admin/broadcasts/media/:id` | Owner-only file bytes; `no-store`, attachment, `nosniff` |

Separate scheduler/retry endpoints are unnecessary: these actions use the validated create/edit/control APIs. The list of fourteen method/path combinations was checked against unsigned, forged, non-Owner and test-signed Owner requests.

## MongoDB operations and contracts

The existing `broadcasts` collection is reused. Versioned new records are the only records the worker executes; unvalidated legacy documents are not promoted into executable broadcasts.

- `broadcasts`: Owner, idempotency key, title, content/type/format, stored media reference, buttons, audience specification/filter, selected IDs, schedule/timezone/repeat, state, revision, preparation cursor, counts, leases, timestamps and recurrence root.
- `broadcast_recipients`: **also the durable queue**; no duplicate queue collection. Unique `(broadcast_id, user_id)` index, status/next-attempt/lease indexes, attempts, eligibility identity, provider message ID, acknowledged send time and classified errors.
- `broadcast_logs`: lifecycle and recipient result audits, indexed by broadcast and Owner/time.
- `message_templates`: reusable templates with `kind: broadcast`, validated content/buttons/format and timestamps. Existing unrelated content templates remain untouched.
- `broadcast_runtime`: globally unique bot cooldown key; shared across worker instances and persisted across restarts.
- `broadcast_media.files` and `broadcast_media.chunks`: GridFS file metadata/chunks, private Owner references, validated file size/signatures and acknowledged Telegram reusable file IDs.
- `worker_health`: broadcast-specific liveness heartbeat alongside the existing forwarding heartbeat.
- `users`: verified private-contact timestamp/chat/update ID and allowed/blocked/error fields; existing user and referral data remain in their existing collections.

Broadcast/recipient/template validators and indexes are registered through the existing Owner database initialization. **Run `POST /api/admin/db-init` before enabling the deployed worker.** Atlas transactions are required. Generic CRUD cannot write broadcast or recipient state to bypass the broadcast rules.

Create/edit/control/delete and recipient preparation/submission/result writes use status guards, revisions and Atlas transactions. This provides database consistency, **not atomicity between MongoDB and a Telegram network send**.

## Bot contact proof

The authenticated Telegram webhook now records private inbound contact for both new and existing users, including ordinary `/start` without a referral code. Mini App sign-in alone does not authorize broadcasts.

- Sender and private-chat ID must match; bot senders and group messages do not qualify.
- Only requests with the configured Telegram webhook secret are accepted.
- Monotonic Telegram update IDs prevent an older replay from re-enabling a blocked contact.
- Bot membership changes and actual Bot API blocking responses remove eligibility.
- A membership update alone does not manufacture initial contact proof.
- Legacy editable `botContactAllowed` flags without verified contact timestamps are intentionally insufficient.

Re-register the deployed HTTPS webhook through the existing Owner webhook endpoint; its allowed update list includes `my_chat_member` as well as messages and payment checks. Existing first-user-only referral attribution remains first-user-only.

## Koyeb worker and Telegram safety

The separate existing worker now runs the broadcast engine alongside forwarding and account authorization. Its Docker image includes the timezone dependency. No Telegram sends execute in web requests.

- Durable recipient preparation in transactional batches of at most 500, resumable via a stored user cursor and unique upserts.
- Conditional broadcast/recipient leases and bounded provider request timeouts.
- A global MongoDB reservation limits broadcast submissions to **at most one per second**, often lower in practice. This is a conservative ceiling, not a promised speed or immunity from Telegram restrictions.
- Provider `429 retry_after` persists the exact minimum wait and the shared bot cooldown; at most four total submission attempts per recipient, including manually retried known rejections.
- Contact eligibility and Owner authorization are checked immediately before the guarded submission transition.
- Official Bot API `sendMessage`, `sendPhoto`, `sendVideo` and `sendDocument`, using stored file bytes on first send or the acknowledged Telegram file ID later.
- A returned positive Telegram `message_id` is required for `sent`; this means API acceptance, **not that a user read the message**.
- Blocked/invalid contacts, bot-authentication errors and media errors remain actual failures, with no success fallback or sender switching.
- Expired pre-submit claims return to pending; expired submitted claims, timeouts, malformed acknowledgements and uncertain provider outcomes become `unknown` and pause the broadcast. They **cannot be resumed/retried automatically**.
- Pause/cancel fences unsent work; an already submitted Telegram request cannot be recalled. Its eventual acknowledgement remains recorded even if cancellation occurred meanwhile.
- SIGTERM/SIGINT stops new broadcast claims and lets outstanding bounded work settle before database shutdown. Interrupted work remains recoverable without blindly resending.
- Repeat occurrences receive separate durable records/reports and idempotent occurrence keys. Local wall time is retained across timezone/DST changes; ambiguous/nonexistent selected local times are rejected. Repeat cutoffs are rebuilt from shared audience rules for each occurrence. Stop-repeat cancels future unsent occurrences.

### Deliberate safety restrictions

1. Only unprepared drafts/schedules can be edited; no mid-send recipient/message mutation.
2. Delete is allowed for drafts/cancelled records **without acknowledged, in-flight or uncertain deliveries**. Historical acknowledged delivery records are retained.
3. Retry does not reset the cumulative attempt count, and never includes sent, blocked or unknown results.
4. No exactly-once network delivery guarantee is claimed. MongoDB and Telegram cannot commit atomically; manual Telegram inspection is required for uncertain outcomes.
5. Formatting is passed to Telegram's official parser; Telegram remains authoritative for whether formatted content is valid. Media previews show stored raster/video/file content, and text previews never execute user HTML.

## Actual checks passed

### Application tests

Full Vitest regression suite: **35 files, 408 tests passed**.

New broadcast tests: **64 tests** — 34 audience/validation/contact-proof tests plus 30 MongoDB-operation contracts. These cover selected/plan/status/registration/expiry targeting, blocked/banned exclusions, forged input, message/media validation, schedules/timezones, create/edit/delete/start/pause/resume/cancel/retry, idempotency, safeguards, template persistence, report filters, actual acknowledgement aggregation, indexes and dedicated-API enforcement.

These are isolated rule/driver contracts, **not live Atlas operations**.

### Worker tests

Full Node worker suite: **67 tests passed**, including **37 broadcast tests**. Broadcast coverage includes official text/photo/video/document/file request contracts, multipart bytes/format/buttons, acknowledgement-only delivery, schedule due-time, claiming, unique preparation, batching, global throttle, FloodWait, bounded attempts, blocked/invalid/authentication failures, pause/cancel/eligibility changes, uncertain-result handling, restart recovery, recurrence, DST and shutdown.

Provider/driver adapters used by these tests are test-only fixtures, never application sample data.

### HTTP authorization checks

All fourteen broadcast handler method/path combinations returned:

- Unsigned: **401**.
- Forged token: **401**.
- Test-signed non-Owner session: **403**.
- Test-signed Owner session: **503**, correctly reporting absent MongoDB configuration.

The test-signed sessions exercise server guards only. They are **not a real Telegram login acceptance test**. No session/secret values were logged.

### Browser checks

Playwright checked `/admin/broadcasts` at **360×1600**, **485×1839** and **1280×1800**:

- Existing navigation, theme and page structure render.
- Unauthenticated/unconfigured state shows an error and unavailable statistics, not sample success.
- Real text input appears in previews.
- Save Draft without Telegram sign-in fails honestly; no record is claimed saved.
- Asia/Kolkata scheduling retains the chosen `14:00` wall time.
- Report status selection works; empty/unavailable reports cannot be exported.
- **No runtime page errors or horizontal document overflow** in these checks.

Actual authenticated draft-save/readback, recipient reports and delivery are **not browser-certified** without MongoDB and Telegram credentials.

### Build and startup

- Harness build/typecheck log: **build OK** after edits.
- Worker syntax checks passed.
- Worker startup without credentials exits **1**, stating that MongoDB and Telegram bot configuration are required.
- All 32 content-route heads were inspected; three existing heads received only their missing `og:type`/`twitter:card` metadata. No unrelated page UI changed.
- A new Koyeb deployment, Docker image build or live hosting connection was **not claimed or certified** in this step.

## Pending live acceptance checklist

1. Configure `MONGO_URI` and `TELEGRAM_BOT_TOKEN` in both Koyeb services; preserve the existing Owner/session/webhook secrets and use HTTPS.
2. Initialize indexes/validators with the existing Owner endpoint and verify Atlas transaction support.
3. Register the bot webhook with the secret and allowed updates, then sign in with the real Owner account.
4. Have one controlled user start/contact the bot; read verified bot contact proof and preview that sole eligible recipient.
5. Create, edit, delete and read back real drafts and templates through the Owner page.
6. Confirm one text message, inspect its actual Telegram `message_id` in reports and verify that message in the recipient chat.
7. Verify photo, MP4 video and document uploads/readback/sends and reusable file IDs.
8. Test scheduled due-time and selected timezone, pause/resume/cancel, known rejection retry, bot blocking and provider retry-after with controlled recipients.
9. Restart/terminate the deployed worker before and after submission; confirm pre-submit recovery and uncertain-result pausing, with no blind resend.
10. Read back report filters/CSV, counts and heartbeat through the real authenticated UI. Confirm no duplicate messages and no cross-user/private data exposure.

**Step 9 remains unstarted.** Implementation is ready for credential-backed acceptance; the missing credentials and external Koyeb worker are the outstanding blockers.
