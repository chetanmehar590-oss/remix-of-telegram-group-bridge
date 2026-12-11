import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { walletOverview } from "@/lib/backend/billing.server";

const q = z.object({ q: z.string().trim().max(100).optional(), status: z.enum(["pending", "success", "failed", "processing", "completed", "rejected"]).optional() });
export const Route = createFileRoute("/api/admin/wallet/")({
  server: { handlers: { GET: api(async ({ request }) => {
    await requireOwner(request);
    const input = q.parse(Object.fromEntries(new URL(request.url).searchParams));
    return withDb((db) => walletOverview(db, input));
  }) } },
});
