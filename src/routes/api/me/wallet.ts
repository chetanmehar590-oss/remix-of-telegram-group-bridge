import { createFileRoute } from "@tanstack/react-router";
import { withGatedDb } from "@/lib/backend/app-config.server";
import { api, requireUser } from "@/lib/backend/http.server";
import { myWallet } from "@/lib/backend/billing.server";

export const Route = createFileRoute("/api/me/wallet")({
  server: { handlers: { GET: api(async ({ request }) => { const s = await requireUser(request); return withGatedDb(request, "wallet", (db) => myWallet(db, s.tgId)); }) } },
});
