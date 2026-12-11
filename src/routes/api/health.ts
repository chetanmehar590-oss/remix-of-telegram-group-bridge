import { createFileRoute } from "@tanstack/react-router";
import { withDb } from "@/lib/backend/mongo.server";

// Public health check: reports status only, never configuration values.
export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const started = Date.now();
        let database: "connected" | "not_configured" | "unreachable" = "not_configured";
        if (process.env["MONGO_URI"]) {
          try { await withDb(async (db) => { await db.command({ ping: 1 }); }); database = "connected"; }
          catch { database = "unreachable"; }
        }
        const ok = database === "connected";
        return Response.json(
          { server: "ok", database, auth: { session: !!process.env["SESSION_SECRET"], telegram: !!process.env["TELEGRAM_BOT_TOKEN"], owner: !!process.env["OWNER_TELEGRAM_ID"] }, latencyMs: Date.now() - started, time: new Date().toISOString() },
          { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
        );
      },
    },
  },
});
