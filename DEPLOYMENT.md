# Deploying Yonic Forward Pro to Koyeb (from GitHub)

## Repository layout
```
src/                 UI (Mini App + Owner Admin Panel) and API routes (src/routes/api, src/lib/backend)
server/express.mjs   Express web server that hosts the production build
worker/worker.mjs    Always-on worker: forwarding queue, scheduled tasks and Telegram account authorization
worker/account-runtime.mjs    Node-only MTProto QR authorization, profile verification and session revocation
worker/account-forwarding.mjs Authorized-account sending, exclusive leases and provider waits
worker/forwarding-engine.mjs  Durable task preparation, per-message queue, recovery and acknowledgements
worker/forwarding-core.mjs    Queue transition, retry, timing and acknowledgement rules
worker/session-crypto.mjs     Shared AES-256-GCM session/challenge envelopes
Dockerfile           Web service image
Dockerfile.worker    Worker service image
.env.example         Every environment variable (no real values)
```

## 1. MongoDB Atlas
1. Create a cluster and a database user.
2. Network Access → allow Koyeb egress (or 0.0.0.0/0 with a strong password).
3. Copy the `mongodb+srv://…` string → `MONGO_URI`.

## 2. Koyeb web service
1. Create Service → GitHub → this repository, branch `main`.
2. Builder: **Dockerfile** (`Dockerfile`). Port **8000**, protocol HTTP, health check path `/api/health`.
3. Environment variables (as Secrets): `MONGO_URI`, `MONGO_DB_NAME`, `TELEGRAM_BOT_TOKEN`, `OWNER_TELEGRAM_ID`, `SESSION_SECRET`, plus gateway secrets you use.
4. Deploy, open `https://<app>.koyeb.app/api/health` → `database` must read `connected`.
5. Call `POST /api/admin/db-init` once as Owner (from the Admin Panel) to create collections and indexes.

## 3. Koyeb worker service
1. Create Service → same repository → service type **Worker**.
2. Builder: Dockerfile, path `Dockerfile.worker` (start command `node worker/worker.mjs`). If the worker service was built from the web `Dockerfile` instead, set `SERVICE_ROLE=worker` on it (the logs must say "background worker starting", never "web listening on :8000"). Same `MONGO_URI`, `MONGO_DB_NAME`, `TELEGRAM_BOT_TOKEN`, `OWNER_TELEGRAM_ID`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `ACCOUNT_SESSION_KEY` as the web service.
3. Run **one** instance (task claiming is atomic, but one instance keeps Telegram rates predictable).

## 4. Telegram
- BotFather → `/setmenubutton` / `/newapp` → Mini App URL `https://<app>.koyeb.app/`.
- Add the bot to every target group/channel (admin in channels); the worker cannot post anywhere else.
- Payment webhooks point to `https://<app>.koyeb.app/api/public/...` routes.

## Local production check
```
npm install
npm run build:koyeb
PORT=8000 npm start         # web
npm run worker              # worker (needs MONGO_URI + TELEGRAM_BOT_TOKEN)
```

## What the worker does today
- Processes validated `forwarding_tasks` with `schemaVersion: 2` only. Legacy unvalidated tasks and generic `scheduled_tasks` are not silently executed. Other scheduler kinds belong to Step 14.
- Uses authorized MTProto accounts (not a silent Bot API fallback) to send custom text or forward existing source text/photo/video/document/media messages to permitted groups/channels.
- Persists source snapshots and unique per-target/message jobs in `forwarding_queue`, plus audit history in `forwarding_logs`; successful counts require Telegram message IDs.
- Starts one-off tasks at their stored `runAt`/`nextAttemptAt` time. Authorized automatic tasks poll for new source messages with a persisted source cursor and never resend the same task/target/source-message pair.
- Enforces user daily/monthly plan caps, Owner/account/group delays and FloodWait, and checks pause/stop/cancel signals before submitting each message. An already submitted Telegram request cannot be unsent.
- Recovers expired pre-submit claims. Interrupted submissions become `unknown` and pause instead of pretending to have succeeded or blindly resending. After manual Telegram inspection, cancel/recreate uncertain work only when safe; no exactly-once network-delivery guarantee is claimed.
- Uses task/account/job leases, renewable while a provider request is outstanding, with bounded Telegram request deadlines. SIGTERM/SIGINT stop new claims, preserve unsent jobs and abort waiting QR flows.
- Publishes `worker_health` heartbeats; the authenticated forwarding screen/API reports active versus stale/offline heartbeats. A heartbeat proves worker liveness, not message delivery.

## Forwarding rollout (Step 6)
1. Supply the MongoDB, bot and account environment variables described below; run the existing Owner database initialization to create Step 6 indexes/validators.
2. Verify the source and target groups and authorize the sending account. Account forwarding and a positive account daily limit are required.
3. Owner → Forwarding Control → enable forwarding and save safe limits. Defaults are disabled, one account per task, a five-second requested delay and duplicate protection enabled.
4. Create a draft with a source, targets, account and either text or source message IDs/recent-message count. Start it, optionally at a future schedule time.
5. For the first real test, use one controlled group and one message. Read its returned Telegram message ID and confirm it in that group before testing media, recovery and provider waits.
6. Only run one worker initially. The queue has conditional leases, but multi-instance real-network recovery is not certified here.
7. Review `STEP6-FORWARDING-REPORT.md`. Missing credentials mean no live forwarding or new Koyeb deployment acceptance has been claimed.

## Telegram user accounts (Step 5)
- Obtain an application API ID and API hash from **my.telegram.org → API development tools**. These are different from the BotFather bot token.
- Set `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` and `ACCOUNT_SESSION_KEY` as private environment variables on **both** Koyeb services. `ACCOUNT_SESSION_KEY` must be a base64-encoded 32-byte cryptographic key; no key is supplied or committed by the application.
- Keep `OWNER_TELEGRAM_ID` identical on both services. The worker rechecks who the Owner is instead of trusting a stored role.
- Initialize the indexes with the existing authenticated `POST /api/admin/db-init`. Atlas transactions require a replica set (Atlas clusters supply one).
- Connect accounts inside the signed-in Mini App with Telegram's QR device-link flow. Only when Telegram requires two-step verification does the app request that password. The temporary challenge is encrypted, consumed once, cleared on completion/failure, and expires with its five-minute authorization request. OTPs and exported session strings are not collected.
- Existing `telegram_accounts` is reused. Unverified legacy metadata is not promoted into a connected account. A globally unique verified Telegram ID prevents duplicate credentials. A removed, revoked record can be replaced only by its original app owner after new QR approval.
- Owner assignment to another user requires the account owner to grant that user's Telegram ID first. Removing that grant immediately invalidates task eligibility.
- Set a positive account daily limit and enable forwarding before assigning it to a task. Zero is a safe default that permits no sending. User subscription caps still apply. Account tasks require the connected account to administer the permitted source/target chats; private recipients and protected-content forwarding are rejected.
- Only one account per task is currently selected; leases block conflicting tasks and status checks. Accounts must have been verified within fifteen minutes before selection. Refresh does a real Telegram profile check.
- Revoke/remove first disables sending and pauses affected tasks. A removed account is hidden only after Telegram logout succeeds or Telegram confirms its session is already invalid. Provider outages leave the account disabled with an error rather than claiming logout succeeded.
- Do **not** change `ACCOUNT_SESSION_KEY` without an explicit re-encryption process or revoking all existing sessions first. A different key cannot decrypt existing sessions. Telegram's own **Settings → Devices** remains the independent way to revoke a session, including one interrupted during a worker crash.
- Use HTTPS for both pages and APIs. Do not enable request-body logging for the two-step verification endpoint, and do not expose raw database backups containing session envelopes.
- Step 5 has unit/contract and local negative-authorization checks, **not** live Telegram/Atlas acceptance or a new Koyeb deployment certification. Follow `STEP5-ACCOUNTS-REPORT.md` for the pending live checklist.


## Broadcast rollout (Step 8)
- The existing Koyeb worker now runs the broadcast queue alongside forwarding and account authorization. Its Docker image includes the timezone library used by scheduling.
- Set `MONGO_URI`, `TELEGRAM_BOT_TOKEN`, and the same `OWNER_TELEGRAM_ID` on the worker and web service; keep `SESSION_SECRET` and `TELEGRAM_WEBHOOK_SECRET` on the web service. Broadcasting does not require MTProto account credentials.
- Run the existing authenticated `POST /api/admin/db-init` to create broadcast indexes/validators. It requires Atlas transactions. Re-register the bot webhook through `POST /api/admin/telegram/webhook` at the deployed HTTPS origin; allowed updates now include `message`, `pre_checkout_query`, and `my_chat_member`.
- Only verified private inbound bot messages establish contact. Legacy `botContactAllowed` flags without verified contact timestamps are deliberately ineligible until the user contacts the bot again. Mini App login is not bot consent.
- Upload media through the Owner composer; files persist in MongoDB GridFS (20 MB maximum), never an ephemeral worker filesystem or public URL. The worker reuses Telegram's returned file ID after an acknowledged media send. GridFS files/chunks must be included in future backups.
- Begin with a single, controlled user who has started the bot. Preview the audience, create a draft, and confirm one text send; check its actual Telegram message ID and the chat before testing photo/video/document, scheduling or retry behavior.
- Broadcasts reserve a shared MongoDB bot throttle at one send per second, with persisted provider `retry_after` cooldowns. Actual throughput may be lower. Telegram can still impose further restrictions; no speed or delivery guarantee is made.
- The recipient queue deduplicates by broadcast/user. Timeouts, malformed acknowledgements and expired submitted leases become `unknown`, pause the broadcast and cannot be retried automatically. Inspect Telegram before cancelling/recreating any uncertain message. Pause/cancel cannot recall an already submitted request.
- Draft/schedule edits stop once recipient preparation starts. Drafts and cancelled broadcasts without sent/uncertain records may be deleted; acknowledged delivery history is retained. Repeated schedules create separate occurrences with independent acknowledgement reports; stopping repetition cancels future unsent occurrences.
- Do not enable HTTP request-body or Telegram URL logging: request media and bot tokens are private. Owner media reads are authenticated and served as attachments with `nosniff`.
- No real Atlas/Telegram or Koyeb acceptance is claimed without credentials. See `STEP8-BROADCASTS-REPORT.md` for actual test results and pending live checks.

## Step 17 — encrypted Database & Backup

Backups persist only in the application's MongoDB Atlas database, as bounded encrypted BSON Binary documents in `backup_files`. No external object-storage service, bucket, storage credentials or additional paid service is used. Keep the same `BACKUP_ENCRYPTION_KEY` on web and worker: this is an encryption secret, not a storage-provider setting. Retain the key securely outside the database; do not rotate it while retaining old backups. Losing the key makes backups unreadable. The existing protected Owner API validates each download, returns a private encrypted attachment, and the screen prepares a local browser download valid for 60 seconds. No public or signed external download links exist.

Run the existing Owner `db-init` after upgrading to install the `backup_files` index and existing backup indexes. Use **one replica of the existing Koyeb worker**, not a separate backup service. No object-storage package is installed in its Dockerfile. Backup settings default to OFF; enable only after MongoDB access and the AES key are configured. Stored legacy provider metadata is normalized to MongoDB on reads; new settings cannot select an external provider. Daily runs use local backup time; weekly runs are Monday, monthly runs the first day, with IANA timezone/DST handling. Durable jobs serialize through a database lease and use deterministic occurrence keys. Failed MongoDB saves retry up to three attempts; interrupted restores never blindly repeat. No notification proves Telegram delivery; the existing notification engine records provider acknowledgements.

Snapshots use a consistent MongoDB snapshot transaction and canonical BSON EJSON, AES-256-GCM and SHA-256 ciphertext verification, preserving application collection options/indexes. Authentication sessions, login attempts, rate buckets, QR jobs and backup control metadata (including `backup_files`) are excluded, so backups never recursively contain backups and restore never overwrites its own safety copy. Credential fields are removed recursively; accounts require reconnecting. Interrupted sends become unknown and pending copies are cancelled/skipped; tasks remain paused. GridFS file/chunk collections are included. A **12 MiB complete serialized plaintext maximum** deliberately fails closed (encrypted bytes add 32 bytes), below MongoDB's 16 MiB single-document limit. BSON EJSON expansion means the raw application data may hit this cap earlier, especially media. No truncated snapshot is accepted. Full capture/encryption/download use memory and CPU; large collections/transactions can time out or exhaust server resources. This is a bounded application restore tool, not an unlimited full-cluster backup.

To restore, enable **unscheduled maintenance**, select/verify a completed backup, review the preview and type its exact confirmation. The worker pauses and drains its existing delivery engines, verifies a fresh encrypted safety backup, checks that current application collection sets/indexes/validators match, and replaces restorable data in one majority-committed Atlas transaction. Any validation/insertion failure aborts the whole replacement. Changed metadata is rejected rather than modified outside the transaction. Current logs, security controls, user blocks/disable status and maintenance settings are preserved. Atlas replica-set transactions and adequate database privileges are required. Leave maintenance enabled until inspecting the result. Account credentials and sessions are deliberately not restored.

Retention removes only old completed non-safety files and never the latest successful backup or a backup involved in a queued/running restore. Safety backups are protected for manual disaster recovery; they are not automatically aged out. Each retained/safety copy consumes Atlas storage and I/O, potentially increasing usage of the existing Atlas plan; no claim of unlimited or zero-cost Atlas storage is made. Files and live data share the same database: loss of that database also loses its stored backups, so this is not independent disaster recovery. Download copies locally and keep the encryption key separately for personal safekeeping; the current UI restores stored MongoDB snapshots, not arbitrary uploaded files. An offline copy cannot currently be imported through this screen. Previous files held outside MongoDB are not migrated or accessed; their metadata cannot produce a verified download/restore and will fail safely. No external files are deleted by this code. Monitor backup history and run an actual Owner backup/download/verify/restore/restart test in a staging Atlas database before allowing production restoration.
