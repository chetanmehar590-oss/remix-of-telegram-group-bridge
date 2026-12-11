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

## Account-specific Mini App destinations

- `/api/me/groups/discovery` now requires both `user_id` and the authorized account's actual `telegram_user_id` to match the securely validated Mini App opener, even when the opener is the Owner. The admin endpoint explicitly retains the Owner's broader management view.
- The existing Telegram initData HMAC authentication and persisted-session checks remain the identity boundary. Signed initData with duplicated fields, invalid user IDs or future dates is rejected. Bot API or initData never substitutes for an MTProto session.
- Users without a same-identity authorized account are asked to connect it before scanning. Sync requests without a stored authorized session are rejected.
- The forwarding account selector offers only the opener's own same-identity accounts. Destination and source options come from every page of that account's discovered, accessible catalogue. Account changes clear local source/selection state before loading that account's saved choices.
- `PUT /api/me/groups/destinations` saves zero, one or multiple destination IDs on the owning account after checking ownership and accessible catalogue records. Disconnected or Owner-disabled accounts, other-account records, inaccessible chats, duplicates and malformed input are rejected. Saved choices read back with discovery status.
- Task creation resolves selected catalogue IDs against the task owner and selected account and stores only those destination chat IDs. Existing task persistence, queue uniqueness, rate limits and acknowledgement-only success remain unchanged.
- Discovered input peers stay server-only; the worker uses them to resolve private chats without depending on a partial 200-dialog lookup. Peer refresh failures request Sync Now rather than pretend a truncated scan succeeded.
- MTProto checks the selected account identity, membership, protected source content, basic-group membership, supergroup sending restrictions and channel posting rights. A normal supergroup member need not be an administrator if Telegram allows sending. Merely seeing a channel does not grant posting rights.
- The worker rejects queue destinations or account IDs not selected in the saved task. Account/user access and discovered visibility are checked again before submission. Existing Owner restrictions override visible dialogs; legacy group verification paths remain supported.
- All Mini App legacy group list/detail/export/write endpoints now use personal scope rather than inheriting Owner-wide management access.
- No UI redesign, joining, privacy bypass, mock catalogue, or new Telegram sending engine was added.


## Automated verification for this update

- **106 app tests passed** across discovery, saved selection, forwarding, Telegram identity, group and account management.
- **66 worker tests passed** across discovered peer permissions, pagination, isolation, selected-destination/account enforcement, existing queue behavior and QR/phone authorization.
- These are isolated MongoDB-driver contracts, in-memory account fixtures and scripted Telegram SDK responses, not live Telegram accounts. No fixture data is inserted into production or rendered as a real Mini App catalogue.
- Coverage includes multiple-account same-chat isolation, every catalogue page, a 255-dialog SDK fixture requiring six main/archive pages, FLOOD_WAIT, inaccessible/left/restricted chats, identity mismatch, saved selections and readback, unselected destinations, Owner restrictions, session requirements, duplicate rejection and acknowledgement-only sent state.
- Browser checks at **651×1578**, **390×844** and **1280×1800** verified existing Mini App/group layouts without horizontal overflow or runtime errors. Sync Now and Save Destinations are disabled signed-out. Actual browser GET discovery and PUT selection requests return **401**. These are signed-out checks only, not a verified authorized-account workflow.
- Latest preview build/typecheck: **build OK**.

## Real Telegram verification: not performed

No real account authorization, dialog scan, signed-in manual sync, or signed-in Owner discovery view was verified in this sandbox. `MONGO_URI`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, and `ACCOUNT_SESSION_KEY` are unavailable here, and there is no authorized Koyeb connection. No production responses or completed production scans are fabricated.

## Koyeb acceptance checklist

1. Redeploy the web service and existing worker from this revision. Keep the existing MongoDB and MTProto secrets; no new secret is required.
2. Sign in with two real Telegram accounts using QR/phone. Confirm each login immediately queues its own discovery.
3. Confirm each account's normal and archived groups/channels, including private chats visible to that account, appear under that account only.
4. Use an account with more than 100 dialogs to verify persisted page progress and compare the final catalogue with Telegram.
5. Confirm completion appears only after both folders finish. Inaccessible records should produce a partial result, not false success.
6. Select each account and use Sync Now; confirm counters/time read back from MongoDB and the other account remains isolated.
7. Open the Mini App as each of those two different Telegram users. Confirm only the opener's same-identity account catalogue appears; repeat as the Owner in the Mini App and confirm the admin-wide catalogue does not leak.
8. Select an account, a source and one or multiple destinations; Save Destinations, reopen the app, and verify selections read back. Switch accounts and verify choices cannot mix.
9. Create a forwarding task and confirm only the saved task's selected destinations receive Telegram-acknowledged messages from the correct session. Test a member-only supergroup and a read-only channel; only Telegram-authorized sends may succeed.
10. Confirm FLOOD_WAIT respects the displayed retry time, restart resumes without duplicates, and Owner access/forwarding restrictions remain unchanged.

**Pending:** real multi-account acceptance requires deployed credentials and authorized access; automated fixtures are not live Telegram evidence.