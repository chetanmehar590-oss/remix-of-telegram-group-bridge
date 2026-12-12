import { type ReactNode, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, useMe } from "@/lib/api-client";
import { Link, useLocation, useHydrated } from "@tanstack/react-router";
import { Settings, Wrench, ExternalLink, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppSettings, blockedReason, isAdminPath, hydrateAppSettings, setOwnerPreview } from "@/lib/app-settings-store";

/** Pulls the Owner's saved settings from MongoDB every 15s so changes reach the Mini App without reinstalling. */
function useSettingsSync() {
  const q = useQuery({ queryKey: ["public-app-config"], queryFn: () => apiFetch<unknown>("/api/public/app-config"), refetchInterval: 1000, refetchOnWindowFocus: true, retry: false });
  useEffect(() => { if (q.data) hydrateAppSettings(q.data); }, [q.data]);
  return q;
}

export function MiniAppSettingsGate({ children }: { children: ReactNode }) {
  const sync = useSettingsSync(); const me = useMe(); const hydrated = useHydrated(); const isOwner = hydrated && me.data?.isOwner === true;
  useEffect(() => { setOwnerPreview(isOwner); }, [isOwner]);
  const settings = useAppSettings(); const path = useLocation({ select: l => l.pathname });
  const reason = isOwner ? null : blockedReason(path, settings); const admin = isAdminPath(path);
  useEffect(() => { if (!admin) { document.documentElement.lang = settings.language; document.title = `${settings.name} · Mini App`; } }, [settings.name, settings.language, admin, path]);
  // Owner-only screens: hidden from everyone else (server APIs also reject non-Owners).
  if (admin && !isOwner) return <main className="grid min-h-screen place-items-center bg-app p-4"><section className="w-full max-w-md space-y-4 text-center"><ShieldCheck className="mx-auto size-14 text-gold" /><h2 className="text-lg font-semibold">{!hydrated || me.isLoading ? "Checking access…" : "Owner only"}</h2>{hydrated && !me.isLoading && <><p className="text-sm text-muted-foreground">This section is available only to the app Owner.</p><Button asChild variant="outline"><Link to="/"><Settings />Mini App Home</Link></Button></>}</section></main>;
  if (reason) return <main className="grid min-h-screen place-items-center bg-app p-4"><section className="w-full max-w-md space-y-4 text-center"><Wrench className="mx-auto size-14 text-gold" /><h1 className="break-words text-2xl font-bold">{settings.name}</h1><h2 className="text-lg font-semibold">{reason === "maintenance" ? "App Under Maintenance" : "Feature Disabled"}</h2><p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{reason === "maintenance" ? settings.maintenanceMessage : "This feature has been disabled by the Owner."}</p>{settings.supportLink && <Button asChild variant="outline"><a href={settings.supportLink} target="_blank" rel="noopener noreferrer"><ExternalLink />Support</a></Button>}<div className="flex flex-wrap justify-center gap-2"><Button asChild variant="outline"><Link to="/"><Settings />Mini App Home</Link></Button></div>{reason === "maintenance" && settings.maintenanceEnd && <p className="text-xs text-muted-foreground">Expected back: {new Date(settings.maintenanceEnd).toLocaleString()}</p>}</section></main>;
  return <>{sync.isError && !admin && <p role="status" className="mx-auto max-w-md p-2 text-center text-xs text-muted-foreground">Live settings could not be loaded; showing the last known settings.</p>}{!admin && !isOwner && settings.forceJoin && <section className="mx-auto max-w-md space-y-2 border-b border-gold p-3"><p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-gold" />Required Channels / Groups</p><div className="flex flex-wrap gap-2">{[["Join Channel", settings.forceChannel], ["Join Group", settings.forceGroup]].map(([label, url]) => url && <Button key={label} asChild size="sm" variant="outline"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink />{label}</a></Button>)}</div><p className="text-xs text-muted-foreground">Join these first. The bot checks your membership before Groups, Accounts, Forwarding and other features work.</p></section>}{children}</>;
}