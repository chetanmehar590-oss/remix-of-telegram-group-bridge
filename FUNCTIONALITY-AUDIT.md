# YONIC FORWARD PRO — Functionality Audit (11 Dec 2026)

## How this was checked
- Automated: 48 app test files / 616 tests passed (vitest); all 8 worker test files passed (node --test). Preview build OK.
- Browser (preview, Telegram APIs stubbed): Mini App Forward screen — account reason line, "Turn on forwarding" button, Start error/progress next to the button, per-task group limit.
- Code scan of every route in src/routes for buttons with no handler, in-memory "saved" messages and demo data.
- NOT done: live Telegram login, live group scan, live forwarding, live MongoDB. No Koyeb logs, MongoDB or Telegram test credentials are available in this workspace. Nothing below claims live success.

## Fixed in this session
| Feature | Problem | Fix |
|---|---|---|
| Start Mass Forward (Mini App) | Rejected connected accounts 15 min after login ("fresh Telegram session check") | Removed the stale-time block at task creation; Worker still verifies the live session (getMe) before sending |
| Start Mass Forward | Generic error, reason hidden | Exact reason shown above the button (account off, disconnected, no daily limit, group limit, no message) |
| Account forwarding off | No way to fix from the Forward screen | "Turn on forwarding for this account" button (real API call) |
| Settings task form | Accounts with forwarding off were hidden | Shown with exact reason + Turn on button |
| Owner Accounts → Forwarding Eligibility | Showed "Unavailable" with no reason | Shows the exact reason |
| Assign account to task | Same stale-time rejection | Same fix as Start |
| 538 groups selected | "Invalid input" | Limit shown, Select All capped, field-named errors |
| Source group | Required for typed messages | Optional for Text |
| Formatting buttons (Bold/Italic/…) | Did nothing | Disabled with "not supported yet" label (messages are plain text) |
| Integrations page Save / Webhook / Mini App URL | Said "saved" but only kept in page memory | Messages now say "updated on this page only — not stored on the server" |

## Working (code + automated tests)
Accounts (QR/phone login jobs, refresh, revoke, remove), group discovery & Sync Now, destination save, forwarding tasks create/pause/resume/stop/history, scheduler, plans/wallet/withdrawals, support tickets, notifications, broadcasts, content, appearance, app settings, security, logs & export, backups, referrals.

## Partially working / still blocked
- Live Telegram login, scanning and sending: unverified live (needs redeploy on Koyeb + a real test).
- Phone-number login: exact Telegram error still unknown without Worker logs.
- Integrations page: preview only (no server storage by design; API keys stay server secrets).
- /users admin page: labeled demo records by design.
- Owner must set a daily sending limit > 0 per account, otherwise Start is blocked (shown as a reason).
