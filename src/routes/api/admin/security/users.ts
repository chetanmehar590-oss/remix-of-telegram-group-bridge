import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { searchUsers, userActivity } from "@/lib/backend/security.server";

const q = z.object({ q: z.string().max(40).optional(), user: z.coerce.number().int().positive().max(1e15).optional() });

// Owner-only user security search (Telegram ID or username) and per-user activity history.
export const Route = createFileRoute("/api/admin/security/users")({
  server: { handlers: { GET: api(async ({ request }) => {
    await requireOwner(request);
    const p = q.parse(Object.fromEntries(new URL(request.url).searchParams));
    return withDb(async db => p.user ? userActivity(db, p.user) : { users: await searchUsers(db, p.q ?? "") });
  }) } },
});
