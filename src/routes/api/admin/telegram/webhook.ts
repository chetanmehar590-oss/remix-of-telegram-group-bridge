import { createFileRoute } from "@tanstack/react-router";
import { api, HttpError, requireOwner } from "@/lib/backend/http.server";
import { telegramApi } from "@/lib/backend/payments.server";

// Registers this app's Telegram webhook (needed for Stars payment confirmation) with the secret token Telegram echoes back.
export const Route = createFileRoute("/api/admin/telegram/webhook")({
  server: { handlers: { POST: api(async ({ request }) => {
    await requireOwner(request);
    const secret = process.env["TELEGRAM_WEBHOOK_SECRET"];
    if (!secret) throw new HttpError(503, "TELEGRAM_WEBHOOK_SECRET missing");
    // Behind Koyeb's proxy request.url is http; trust the forwarded host and always register https.
    const host = request.headers.get("x-forwarded-host") ?? new URL(request.url).host;
    if (/^(localhost|127\.)/.test(host)) throw new HttpError(400, "Webhook needs the published https address");
    const origin = `https://${host}`;
    const url = `${origin}/api/public/telegram/webhook`;
    await telegramApi("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "pre_checkout_query", "my_chat_member"] });
    return { url };
  }) } },
});
