# Automatic Telegram Groups & Channels Discovery

## Implemented

- Successful QR and phone authorization commit `discovery_requested_at` alongside the verified, encrypted Telegram session. Login completes without waiting for a scan.
- The existing Koyeb worker consumes that durable request and scans one page at a time. Already-connected accounts are registered automatically.
- Scans call MTProto `messages.GetDialogs` using that account's decrypted session, with 100-dialog pages, pinned dialogs on the first page, and persisted peer/message/date offsets afterward. Main and archived folders are both scanned.
- A short `DialogsSlice` never proves completion: scanning continues until Telegram returns a terminal `Dialogs` response or an empty page. Missing entities, unsupported dialog types, and repeated offsets fail explicitly instead of claiming completion.
- `telegram_account_dialogs` stores account ID, owning user ID, Telegram chat ID, title, username, basic-group/supergroup/channel type, access status, member count when supplied, and last synced time.
- A unique `(account_id, telegram_chat_id)` index is installed before discovery starts. Separate accounts can discover the same chat without sharing their session or records.
- `telegram_dialog_syncs` persists counters, cursor, run ID, lease, retry time, pagination completion, and last sync time. Page records and checkpoint counters commit in one MongoDB transaction.
- Both existing group managers include account discovery, account selection, Sync Now, discovered/synced/failed counts, pages processed, last sync, next sync, safe errors, and paginated catalogue results.
- Sync Now only queues work. It cannot reset an active retry or bypass an account's Telegram cooldown. Automatic resync runs every six hours after a terminal scan.
- Telegram FLOOD_WAIT persists the provider delay without sleeping through it or shortening it; transient network failures use bounded exponential retries. Expired leases resume the stored cursor.
- Disabled, removed, revoked, inactive-user, changed-session, and lease-lost accounts cannot commit scan results. The worker rechecks group gates and participates in shutdown and backup-restore draining.
- No joining, invitation acceptance, privacy bypass, message sending, or assumed forwarding permissions are added. Inaccessible dialogs remain labelled inaccessible; old records become no-longer-visible only after both folders finish.

## Existing features preserved

Discovery is a separate account-linked catalogue displayed inside the existing managers. It does not rewrite the existing `groups` collection, override Owner restrictions, consume forwarding-group permissions, or make discovered chats eligible for forwarding. Existing bot verification and forwarding controls remain unchanged.

## Automated verification

- **96 worker tests passed**, including all existing worker suites.
- **130 focused app tests passed** across discovery, groups, account management, and database behavior.
- New discovery tests use scripted Telegram responses and in-memory MongoDB contracts. They verify two authorized-account fixtures with the same chat ID, independent main/archive pagination, duplicate counters, six-hour resync, access changes, flood-wait timing, retry bounds, lease recovery, account-disable fencing, and completion rules.
- A 255-dialog SDK-fixture scan requires all six pages, including a short slice and both folder endings. Request serialization uses the actual Telegram SDK; responses are scripted, not obtained from Telegram.
- Existing login tests verify that both successful QR and phone fixtures queue discovery only after authorization/session persistence.
- App tests verify user/Owner scopes, unowned-account rejection, strict inputs, bounded pagination, durable manual requests, cooldown protection, compound uniqueness, and omission of sessions/access hashes/cursors from returned status.
- Desktop (1280 × 1800) and mobile (390 × 844) browser checks show the signed-out Mini App discovery section without overflow or runtime errors; Sync Now is disabled without an account. The Owner page correctly remains inaccessible signed-out. Unsigned discovery POST requests return 401.
- The preview's latest automated build/typecheck reports `build OK`.

## Real Telegram verification: not performed

No real account authorization, dialog scan, signed-in manual sync, or signed-in Owner discovery view was verified in this sandbox. `MONGO_URI`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, and `ACCOUNT_SESSION_KEY` are unavailable here, and there is no authorized Koyeb connection. No production responses or completed production scans are fabricated.

## Koyeb acceptance checklist

1. Redeploy the web service and existing worker from this revision. Keep the existing MongoDB and MTProto secrets; no new secret is required.
2. Sign in with two real Telegram accounts using QR/phone. Confirm each login immediately queues its own discovery.
3. Confirm each account's normal and archived groups/channels, including private chats visible to that account, appear under that account only.
4. Use an account with more than 100 dialogs to verify persisted page progress and compare the final catalogue with Telegram.
5. Confirm completion appears only after both folders finish. Inaccessible records should produce a partial result, not false success.
6. Select each account and use Sync Now; confirm counters/time read back from MongoDB and the other account remains isolated.
7. Confirm FLOOD_WAIT respects the displayed retry time, restart resumes without duplicates, and Owner access/forwarding restrictions remain unchanged.

**Pending:** real multi-account acceptance requires deployed credentials and authorized access; automated fixtures are not live Telegram evidence.