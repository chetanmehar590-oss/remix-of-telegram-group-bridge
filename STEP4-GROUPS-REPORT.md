# Step 4 — Groups & Channels integration

## Implemented

- Existing `/admin/groups` and `/groups` retain their page styling, navigation, tables and controls. Group catalogue fixtures and hardcoded group counts were removed.
- Owner: add groups/channels for a Telegram user, edit display name, delete, search name/username/chat/user ID, CSV import/export, multi-select bulk add/import/delete, active/access toggles, forwarding/source permissions, priority/delay, per-user group limits, recorded dates, connection errors and activity.
- Mini App: own groups only, add group/channel by chat ID or username, edit name/requested active status, remove, search/filter, multi-select/select-all, source/target filters, refresh and per-group verify/sync/information.
- Authenticated API reads refresh every 15 seconds and after mutations. Shared Mini App and Owner forwarding selectors use verified records, active/access state and source/target capabilities; disabled groups cannot be selected.
- Telegram verification calls `getChat`, `getMe`, `getChatMember` for the bot and assigned user, and `getChatMemberCount`. Assigned users must be chat administrators/creators; basic membership or possession of a chat ID is insufficient. Non-admin bots can be connected when Telegram permits access; posting remains disabled without actual send rights. Missing member counts are null.
- No message is sent by adding/syncing a group. Provider permission failures are returned and recorded, and FloodWait is not bypassed. Auto Join/Force Join controls remain disabled: bots cannot automatically join users to chats.
- Koyeb Express adapter, production build configuration and Atlas driver architecture remain intact; no new hosting dependencies. Persistent worker now checks scoped group access, active user, current Telegram permissions and Owner switches before each message.

## APIs

| Endpoint | Method | Operation |
|---|---|---|
| `/api/admin/groups/` | GET | Owner list/search/filter/counts, bounded pagination |
| `/api/admin/groups/` | POST | Verified single/bulk add or import `{ groups: [...] }` (1–100) |
| `/api/admin/groups/` | PATCH | Bulk delete/update/sync; sync batches at most 10 |
| `/api/admin/groups/:id` | GET | Group detail + last 50 audit events |
| `/api/admin/groups/:id` | PATCH | Details, status/access, permissions, priority/delay |
| `/api/admin/groups/:id` | DELETE | Delete group record |
| `/api/admin/groups/:id` | POST | Verify and sync Telegram information |
| `/api/admin/groups/export` | GET | Authorized paginated export records |
| `/api/admin/groups/limits` | POST | Owner sets a user's group limit |
| `/api/me/groups/` | GET / POST / PATCH | Own list/search, verified add/import, scoped bulk actions |
| `/api/me/groups/:id` | GET / PATCH / DELETE / POST | Own details, edits, remove, verify/sync |
| `/api/me/groups/export` | GET | Own paginated export records |

All Owner routes check the server-recomputed Owner identity. User routes scope queries to the signed session and check active account state. Generic Owner CRUD cannot write `groups` or bypass verification. User patches cannot set ownership, bot evidence or Owner permissions.

## MongoDB operations

- Reuses `groups` with `user_id`, `telegram_chat_id`, `group_name`, `username`, `group_type`, `member_count`, `connection_status`, `permissions`, `is_active`, `created_at`, `updated_at`, `last_synced_at`, plus Owner access, bot capabilities, error, retry time, priority/delay and removal state.
- Owner `/api/admin/db-init` installs group validation and indexes: unique `(user_id, telegram_chat_id)`, user/date, availability/connection, username and chat ID. It removes the legacy global `chatId` unique index. Legacy records without verified ownership are not exposed or automatically treated as connected; re-add them through verification.
- Add/import verifies every row before writes, then uses an Atlas transaction for per-user cap serialization, duplicate checks, inserts/restores and audit entries. An import fails without group inserts if any verification fails. A configured plan/Owner limit is required; no hardcoded fallback statistics or caps.
- Edits and deletes include audit writes. User removal archives the record to retain Owner restrictions; a re-add restores it without clearing Owner access/forwarding blocks. Owner deletion removes the record.
- Wallets, plans and other completed modules were not rebuilt.

## Tests actually performed

- Full automated suite: **268 tests passed in 27 files**. Includes 42 new group validation/provider/driver-contract/CSV-selector checks, plus existing forwarding regressions. Unit tests use isolated provider/driver doubles only; they are not live connection evidence.
- Worker access tests: **4 passed**; worker syntax check passed.
- Local API guard checks: unsigned Owner/user list and export requests returned **401**; a server-signed non-Owner test session returned **403** on the Owner list; server-signed Owner/user requests returned **503 — MONGO_URI missing**. These guard checks do not constitute genuine Telegram sign-in.
- Desktop/mobile browser checks: group page and Add dialog opened; invalid empty Save disabled; member count is read-only; source filter works; unconfigured state displayed without sample records; no runtime errors; Mini App has no horizontal overflow at 485px.
- Build validation is supplied by the preview harness; no Koyeb deployment or new production build is claimed for this step.

## Pending live acceptance — Step 4 is not yet live-certified

`MONGO_URI` and `TELEGRAM_BOT_TOKEN` are not configured. Add them securely to the application environment and the Koyeb web/worker services; never paste them into chat or commit them. Existing Owner/session secrets remain server-only. Atlas must support transactions and the deployment network must have Atlas access.

After credentials are configured: run Owner db-init, sign in genuinely through Telegram, verify a real authorized group and channel, test Atlas save/read/update/delete, search/import/export, active/access/forwarding toggles, group cap concurrency, connection errors, and Owner changes read back through the signed-in Mini App and selectors. Supply actual chat references through the group page, not fake test groups.

**No live database connection, live Telegram group verification, message delivery, GitHub push or Koyeb deployment has been claimed. Step 5 remains held until Step 4 live acceptance.**