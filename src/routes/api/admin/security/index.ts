import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { api, HttpError, readJson, requireOwner } from "@/lib/backend/http.server";
import { withDb } from "@/lib/backend/mongo.server";
import { saveSettings } from "@/lib/backend/app-config.server";
import { blockUser, disableUser, revokeSession, revokeSessions, runSecurityCheck, saveSecuritySettings, securityAlert, securityDashboard, securityLog, unblockUser } from "@/lib/backend/security.server";

const uid = z.number().int().positive().max(1e15);
const reason = z.string().trim().min(3).max(300);
const actionBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("revoke_session"), sid: z.string().uuid() }).strict(),
  z.object({ action: z.literal("revoke_others") }).strict(),
  z.object({ action: z.literal("force_logout_all") }).strict(),
  z.object({ action: z.literal("block_user"), userId: uid, reason, minutes: z.number().int().min(5).max(525600).nullable().optional() }).strict(),
  z.object({ action: z.literal("unblock_user"), userId: uid }).strict(),
  z.object({ action: z.literal("disable_user"), userId: uid, reason, confirm: z.literal("DISABLE") }).strict(),
  z.object({ action: z.literal("save_settings"), settings: z.unknown() }).strict(),
  z.object({ action: z.literal("maintenance_mode"), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("registration"), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("run_check") }).strict(),
]);

// Owner-only Security & Owner Control API. Owner identity comes from the verified session only.
export const Route = createFileRoute("/api/admin/security/")({
  server: { handlers: {
    GET: api(async ({ request }) => { const s = await requireOwner(request); return withDb(db => securityDashboard(db, s.sid)); }),
    POST: api(async ({ request }) => {
      const s = await requireOwner(request); const a = actionBody.parse(await readJson(request)); const actor = { tgId: s.tgId, sid: s.sid };
      return withDb(async db => {
        switch (a.action) {
          case "revoke_session": if (a.sid === s.sid) throw new HttpError(400, "Use Logout to end your current session"); return revokeSession(db, actor, a.sid, "owner_revoked");
          case "revoke_others": return revokeSessions(db, actor, { exceptSid: s.sid, reason: "owner_revoked_others" });
          case "force_logout_all": return revokeSessions(db, actor, { reason: "force_logout_all" });
          case "block_user": return blockUser(db, actor, { userId: a.userId, reason: a.reason, minutes: a.minutes ?? null });
          case "unblock_user": return unblockUser(db, actor, a.userId);
          case "disable_user": return disableUser(db, actor, { userId: a.userId, reason: a.reason });
          case "save_settings": return saveSecuritySettings(db, actor, a.settings);
          case "run_check": return runSecurityCheck(db, actor);
          case "maintenance_mode": case "registration": {
            const patch = a.action === "maintenance_mode" ? { maintenance: a.enabled } : { registration: a.enabled };
            const r = await saveSettings(db, { tgId: s.tgId, isOwner: true }, patch, [a.action === "maintenance_mode" ? "maintenance" : "registration"]);
            await securityLog(db, { event: a.action, severity: "warning", user_id: s.tgId, meta: { enabled: a.enabled } });
            await securityAlert(db, "securityChanges", `${a.action}:${Date.now()}`, { change: `${a.action === "maintenance_mode" ? "Maintenance security mode" : "New user registration"} ${a.enabled ? "enabled" : "disabled"}` });
            return { changed: r.changed };
          }
        }
      });
    }),
  } },
});
