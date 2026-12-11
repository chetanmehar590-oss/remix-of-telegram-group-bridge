# Step 7 – Referral & Rewards Manager

## Implemented
- Unique code per Telegram ID (`YF…`), link `https://t.me/AdsFarming_bot?start=CODE`.
- Attribution only for brand-new users: Mini App signed `start_param` at first sign-in, or bot `/start CODE` webhook (secret-verified). Self-referral, banned referrers, cycles and re-attribution are blocked; `referred_by` set once.
- Up to 3 levels stored in `referrals` (unique referred+level). Multi-level OFF stores/pays level 1 only.
- Rewards (`rewards`, unique `key`): signup bonus, deposit commission L1–L3, first-deposit bonus (L1), invite milestones. Deposit rewards are created only from `creditPayment` (verified Stars/HMAC webhook/Owner manual check).
- Settings (`referral_settings`): rates, signup/first-deposit bonus, min deposit, min withdrawal, validity days, max single reward, 30-day cap per user, eligible plans, promos, system/links/rewards/multi-level toggles. Owner changes are audited.
- Approval: status-guarded pending→approved, ledger entry `reward:<id>` (unique) + wallet `$inc` in one Atlas transaction. Expired rewards cannot be approved. `referral_transactions` is an insert-only event log.
- Generic CRUD blocked for referrals/rewards.

## APIs
- `GET /api/me/referrals` – own code, link, stats (total/active/pending), history, rewards, settings.
- `GET|POST /api/admin/referrals` – overview + search (username/Telegram ID/code); activate/deactivate/delete links.
- `GET|PUT /api/admin/referrals/settings`, `POST /api/admin/referrals/rewards` (approve/reject),
  `GET /api/admin/referrals/tree/:telegramId`, `GET /api/admin/referrals/export?kind=referrals|rewards`.

## Tests actually passed
- 11 new rule tests (link/code, start parsing, chain L1–L3, self-referral, cycles, L1/L2/L3 commission, first-deposit bonus, multi-level off, system off, min deposit, plans, caps, signup bonus, 100% limit). Full suite: 344 passed. Typecheck/build OK.
- Browser (485px): both pages render, show "not connected", no runtime errors or overflow. Unsigned API calls → 401.

## Pending (credentials missing)
Live MongoDB CRUD, real referral sign-up, verified deposit commission, approval credit and Mini App sync with real data need `MONGO_URI` and `TELEGRAM_BOT_TOKEN`. Minimum withdrawal eligibility is stored and shown; withdrawals are still governed by wallet withdrawal rules.
