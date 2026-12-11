import { createFileRoute } from "@tanstack/react-router";
import { getSession, SESSION_COOKIE } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { revokeSession } from "@/lib/backend/security.server";

// Secure logout: revokes the server-side session (its initData can't be replayed) and clears the cookie.
export const Route = createFileRoute("/api/auth/logout")({
  server: { handlers: { POST: async ({ request }) => {
    const s = await getSession(request).catch(() => null);
    if (s) await withDb(db => revokeSession(db, { tgId: s.tgId, sid: s.sid }, s.sid, "logout")).catch(() => {});
    return new Response(JSON.stringify({ ok: true, data: { revoked: !!s } }), {
      headers: { "content-type": "application/json", "cache-control": "no-store", "set-cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0` },
    });
  } } },
});
