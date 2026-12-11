import { createFileRoute } from "@tanstack/react-router";
import { withDb } from "@/lib/backend/mongo.server";
import { hmacWebhookBody } from "@/lib/backend/billing";
import { creditPayment, failPayment } from "@/lib/backend/billing.server";
import { asObjectId, hmacHex, safeEqual } from "@/lib/backend/payments.server";

// Signed payment confirmation for TON / USDT / custom gateways.
// The caller sends header x-signature = hex HMAC-SHA256(raw body, gateway secret). Amount and gateway must match the pending order.
export const Route = createFileRoute("/api/public/payments/$gateway")({
  server: { handlers: { POST: async ({ request, params }) => {
    const key = params.gateway;
    if (!/^[a-z0-9_-]{2,40}$/.test(key)) return Response.json({ ok: false }, { status: 404 });
    const raw = await request.text();
    try {
      return await withDb(async (db) => {
        const g = await db.collection("payment_gateways").findOne({ key, verification: "webhook_hmac", enabled: true });
        const secret = g?.["secretEnvName"] ? process.env[String(g["secretEnvName"])] : undefined;
        if (!g || !secret) return Response.json({ ok: false, error: "Gateway not configured" }, { status: 404 });
        if (!safeEqual(request.headers.get("x-signature") ?? "", await hmacHex(secret, raw))) return Response.json({ ok: false, error: "Bad signature" }, { status: 401 });
        let body; try { body = hmacWebhookBody.parse(JSON.parse(raw)); } catch { return Response.json({ ok: false, error: "Invalid body" }, { status: 400 }); }
        const id = asObjectId(body.orderId)!;
        const order = await db.collection("payments").findOne({ _id: id, gateway: key });
        if (!order) return Response.json({ ok: false, error: "Unknown order" }, { status: 404 });
        if (body.status === "failed") { await failPayment(db, id, "Gateway reported failure", { providerRef: body.providerRef }); return Response.json({ ok: true }); }
        if (Math.abs(body.amount - Number(order["amount"])) > 0.001) { await failPayment(db, id, "Amount mismatch", { providerRef: body.providerRef }); return Response.json({ ok: false, error: "Amount mismatch" }, { status: 409 }); }
        const done = await creditPayment(db, id, `webhook:${key}`, { providerRef: body.providerRef });
        return Response.json({ ok: true, credited: !!done });
      });
    } catch (e) {
      const dup = (e as { code?: unknown })?.code === 11000;
      if (dup) return Response.json({ ok: false, error: "providerRef already used" }, { status: 409 });
      console.error("Payment webhook error:", e instanceof Error ? e.message : e);
      return Response.json({ ok: false }, { status: 500 });
    }
  } } },
});
