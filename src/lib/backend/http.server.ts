// Central error handling and auth guards for /api routes.
import { ZodError } from "zod";
import { AuthError, isOwnerId, verifySession, type SessionPayload } from "./telegram-auth";

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

type Ctx = { request: Request; params: Record<string, string> };

export function api(fn: (ctx: Ctx) => Promise<unknown>) {
  return async (ctx: { request: Request; params?: unknown }) => {
    try {
      const out = await fn({ request: ctx.request, params: (ctx.params ?? {}) as Record<string, string> });
      if (out instanceof Response) return out;
      return Response.json({ ok: true, data: out }, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      const res = errorResponse(e);
      if (res.status >= 500 && res.status !== 503) {
        // Step 16: best-effort API error log; never delays or changes the response on failure.
        const url = new URL(ctx.request.url);
        void Promise.all([import("./mongo.server"), import("./logs.server")]).then(([m, l]) => m.withDb(db => l.recordApiError(db, { method: ctx.request.method, route: url.pathname, status: res.status, message: e instanceof Error ? e.message : "error" }))).catch(() => {});
      }
      return res;
    }
  };
}

export function errorResponse(e: unknown): Response {
  const h = { "cache-control": "no-store" };
  if (e instanceof HttpError) return Response.json({ ok: false, error: e.message, details: e.details }, { status: e.status, headers: e.status === 429 ? { ...h, "retry-after": "60" } : h });
  if (e instanceof ZodError) return Response.json({ ok: false, error: "Invalid input", details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400, headers: h });
  if (e instanceof AuthError) return Response.json({ ok: false, error: e.message }, { status: 401, headers: h });
  const code = (e as { code?: unknown })?.code;
  if (code === 11000) return Response.json({ ok: false, error: "Duplicate record" }, { status: 409, headers: h });
  console.error("API error:", e);
  return Response.json({ ok: false, error: "Internal server error" }, { status: 500, headers: h });
}

export async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { throw new HttpError(400, "Body must be JSON"); }
}

export const SESSION_COOKIE = "yfp_session";

export async function getSession(request: Request): Promise<(SessionPayload & { isOwner: boolean }) | null> {
  const secret = process.env["SESSION_SECRET"];
  if (!secret) throw new HttpError(503, "Sessions are not configured");
  const auth = request.headers.get("authorization");
  let token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  if (!token) {
    const m = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
    token = m?.[1];
  }
  if (!token) return null;
  const s = await verifySession(token, secret);
  const isOwner = isOwnerId(s.tgId, process.env["OWNER_TELEGRAM_ID"]);
  // Signature alone is not enough: the session must exist in MongoDB, be unrevoked/unexpired, match its device and stay under the rate limit.
  const [{ withDb }, { checkSession }, { clientIp }] = await Promise.all([import("./mongo.server"), import("./security.server"), import("./security")]);
  await withDb(db => checkSession(db, { sid: s.sid, tgId: s.tgId, isOwner, ua: request.headers.get("user-agent") ?? "", ip: clientIp(request.headers) }));
  return { ...s, isOwner };
}

export async function requireUser(request: Request) {
  const s = await getSession(request);
  if (!s) throw new HttpError(401, "Sign in required");
  return s;
}

export async function requireOwner(request: Request) {
  const s = await requireUser(request);
  if (!s.isOwner) throw new HttpError(403, "Owner only");
  return s;
}

/** Signed-in user whose account the Owner has not banned or deactivated. Checked against MongoDB on every protected call. */
export async function requireActiveUser(db: import("mongodb").Db, s: { tgId: number }) {
  const user = await db.collection("users").findOne({ telegram_id: s.tgId });
  if (!user) throw new HttpError(404, "User not found");
  if (user["account_status"] === "banned") throw new HttpError(403, "This account is banned");
  if (user["account_status"] === "inactive") throw new HttpError(403, "This account is deactivated");
  if (user["account_status"] === "disabled") throw new HttpError(403, "This account is permanently disabled");
  return user;
}
