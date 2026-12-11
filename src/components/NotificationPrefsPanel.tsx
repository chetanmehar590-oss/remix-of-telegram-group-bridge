// Mini App notification preferences, saved to the user's MongoDB record.
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SlidersHorizontal, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { NOTIFICATION_TYPES, saveMyNotificationPrefsApi, typeLabels, useMyNotificationPrefs, type NotificationPrefs, type NotificationType } from "@/lib/notifications-client";

const ALWAYS = new Set(["Important", "Maintenance"]);
export function NotificationPrefsPanel() {
  const qc = useQueryClient(); const q = useMyNotificationPrefs();
  const [p, setP] = useState<NotificationPrefs | null>(null); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data) setP(q.data); }, [q.data]);
  const save = async () => { if (!p) return; setBusy(true); try { const v = await saveMyNotificationPrefsApi(p); qc.setQueryData(["notifications", "prefs"], v); setMsg("Preferences saved."); } catch (e) { setMsg(e instanceof ApiError && e.status === 401 ? "Open the Mini App from Telegram to save preferences." : e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); } };
  return <details className="glass mt-4 rounded-xl p-3 text-sm">
    <summary className="flex cursor-pointer items-center gap-2 font-bold"><SlidersHorizontal className="size-4 shrink-0" />Notification Preferences</summary>
    {!p ? <p className="mt-2 text-xs text-muted-foreground">{q.isLoading ? "Loading…" : "Open the Mini App from Telegram to manage preferences."}</p> : <div className="mt-2 space-y-1">
      <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border py-2"><span className="min-w-0">Telegram messages from the bot</span><input type="checkbox" role="switch" aria-label="Telegram messages from the bot" className="size-5" checked={p.telegram} onChange={e => setP({ ...p, telegram: e.target.checked })} /></label>
      {NOTIFICATION_TYPES.map(t => { const locked = ALWAYS.has(t); const label = typeLabels[t as NotificationType]; return <label key={t} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5"><span className="min-w-0"><span className="block truncate">{label}</span>{locked && <span className="block text-xs text-muted-foreground">Always shown in the app</span>}</span><input type="checkbox" role="switch" aria-label={label} className="size-5" disabled={locked} checked={locked || p.types[t] !== false} onChange={e => setP({ ...p, types: { ...p.types, [t]: e.target.checked } })} /></label>; })}
      <Button size="sm" className="btn-glow mt-2 w-full" disabled={busy} onClick={() => void save()}><Save />Save Preferences</Button>
      {msg && <p role="status" className="text-xs">{msg}</p>}
    </div>}
  </details>;
}
