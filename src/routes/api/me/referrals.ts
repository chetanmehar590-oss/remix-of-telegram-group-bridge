import { createFileRoute } from "@tanstack/react-router";
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, requireActiveUser, requireUser } from "@/lib/backend/http.server";
import { myReferrals } from "@/lib/backend/referrals.server";

// Signed-in user's own referral link, stats, history and rewards. Never accepts a user id from the browser.
export const Route = createFileRoute("/api/me/referrals")({
  server: { handlers: {
    GET: api(async ({ request }) => { const s = await requireUser(request); return withGatedDb(request, "referrals", async (db) => { await requireActiveUser(db, s); return myReferrals(db, s.tgId); }); }),
  } },
});
