# MongoDB-only backup and restore

Date: 2026-12-10. This report supersedes external-storage instructions in the historical Step 17/18 reports.

## Delivered

- Removed the application's external object-storage implementation, `aws4fetch` dependency, worker Docker dependency and all storage-provider environment variables from `.env.example` and deployment instructions. No new paid service or database was added.
- Encrypted backup files now persist as BSON Binary in the existing Atlas database's `backup_files` collection. Individual file writes are atomic. The worker reads the saved bytes back, verifies SHA-256 and AES-256-GCM authentication/manifest before marking the backup Completed.
- Existing manual/scheduled jobs, leases, bounded retries, retention and restore safety behavior remain. The existing single Koyeb worker is reused; the screen, navigation and layout were not redesigned.
- `backup_files` is excluded from snapshots and restore, preventing recursive growth and preserving the original/safety backup during replacement of application data.
- The existing Owner-only `/api/admin/database` action validates bytes before returning a private `application/octet-stream` attachment with `nosniff` and `no-store`. The screen prepares a Blob first, then offers its existing download action for 60 seconds to preserve user activation. No external signed URL is used.
- Restore still requires exact confirmation, current unscheduled maintenance, matching database/collection/index/validator metadata, verified fresh safety backup, drained delivery/account work and an atomic Atlas transaction. Current security/audit controls remain protected; credentials are not restored and queued messages do not become resendable.
- Stored historical provider settings are normalized to MongoDB on reads; new settings reject any external provider. Historical external backup files are not fetched, migrated or deleted. Metadata without a MongoDB file fails safely rather than claiming a successful download or restoration.

## Credentials and deployment

MongoDB Atlas remains the only database and backup storage. `MONGO_URI` and existing application authentication/worker configuration are still required. Keep the same **`BACKUP_ENCRYPTION_KEY`** (base64 32-byte AES key) on web and worker; this is an encryption secret, not a storage-provider credential. Do not discard/rotate the key while retaining encrypted backups. The project secret-name check found no external-storage credentials to remove; Koyeb's separately configured environment was not inspected. Remove obsolete storage-provider variables there if previously added.

Run the existing authenticated Owner `db-init` to create the new collection/index; no live schema or data was changed here. Deploy the existing web service and one worker replica. Atlas transactions and sufficient storage/privileges remain prerequisites.

## Honest limits

- Complete serialized plaintext snapshot cap: **12 MiB**, encrypted envelope adds **32 bytes**. BSON Binary storage is below MongoDB's 16 MiB document cap. Oversize snapshots fail without truncation. BSON EJSON/media expansion may reach the cap earlier than raw database size suggests.
- Capture, serialize, encrypt, verification and browser download buffer full bounded files in memory. Large collections/transactions may be slow or fail under resource/time limits; throughput is not guaranteed.
- Each retained/safety backup consumes the existing Atlas storage and I/O allowance. Safety backups are protected and can accumulate. This adds no external paid service, but does **not** promise free/unlimited Atlas usage.
- Live data and backups are in the same Atlas database. Losing that database loses these backups too: this is application rollback, **not independent disaster recovery**. Keep personal downloaded copies and the encryption key separately if needed.
- The current restore screen restores verified snapshots stored in MongoDB; it has no import/upload workflow for a downloaded offline file. None was added or implied.
- A failure between writing file bytes and marking metadata Completed can leave an unreferenced file; retries reuse the same job/file key rather than creating repeated keys. Completed retention/safety rules remain; this is not a full storage garbage-collection tool.
- Previous backups held externally are inaccessible to this implementation. No live external files were removed; their safety depends on the owner's existing copies/provider state.

## Verification

- Backup regression suite: **48 passed** (41 existing plus 7 new), including MongoDB Binary persistence, no external requests, size rejection, private validated download bytes, corruption/missing-file refusal, safety-file-preserving restore, legacy setting normalization and default worker MongoDB storage.
- The first new restore assertion failed on preserved BSON Int32 representation; corrected it to compare the numeric value, then all 48 passed. This was a test assertion issue, not fabricated success.
- Independent code review completed with **no retained findings**; numeric-range and typecheck checks passed.
- Browser checks at **485×1839 and 1280×1800** used explicitly intercepted API fixtures. They exercised MongoDB provider text/settings save, create action, exact restore confirmation gating, and an actual downloaded encrypted `.ybk` fixture byte-for-byte with `YBK1` header. No page errors, hydration warnings or horizontal overflow were captured; phone screenshot inspected. These are UI/actual-file-download checks, **not live Atlas/restore acceptance**.
- Full app regression suite: **574 passed, 42 files, 0 failed**. Worker suite: **70 passed, 0 failed, 0 skipped**. Latest source-check entry: **build OK, 2026-12-10T14:34:28Z**; the platform also checks this report-only update. No additional production/Koyeb build was run.
- The application dependency and worker image no longer install `aws4fetch`. The framework's generic `unstorage` package still advertises it as an optional peer in the package-manager lockfile; no resolved `aws4fetch` package or application usage remains. Framework optional-provider metadata is not an enabled external-storage integration.

Live Atlas backup, restore, storage/performance, Koyeb worker restart and production download checks remain unverified because credentials/deployment are unavailable. No S3/R2/Backblaze or other paid storage integration is introduced.