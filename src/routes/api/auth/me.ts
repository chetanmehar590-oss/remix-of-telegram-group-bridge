import { createFileRoute } from "@tanstack/react-router";
import { api, getSession } from "@/lib/backend/http.server";

export const Route = createFileRoute("/api/auth/me")({
  server: { handlers: { GET: api(async ({ request }) => {
    const s = await getSession(request).catch(() => null);
    return s ? { signedIn: true, telegramId: s.tgId, isOwner: s.isOwner } : { signedIn: false, isOwner: false };
  }) } },
});
