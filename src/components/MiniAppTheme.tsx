import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";
import { isAdminPath } from "@/lib/app-settings-store";
import { AppearanceContext, assetUrl, readPreview, themeAttributes, themeVariables, useAppearancePublished, usePublishedAppearanceSync, useSavedAppearance, type Appearance } from "@/lib/appearance-store";

export function MiniAppTheme({ children }: { children: ReactNode }) {
  const saved = useSavedAppearance(); const published = useAppearancePublished(); const path = useLocation({ select: l => l.pathname });
  const [preview, setPreview] = useState<Appearance | null>(null); const admin = isAdminPath(path); const theme = preview ?? saved;
  usePublishedAppearanceSync(!admin);
  useEffect(() => { setPreview(admin ? null : readPreview(window.location.search)); }, [path, admin]);
  useEffect(() => {
    if (admin) return;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]'); const old = favicon?.href; const oldType = favicon?.type;
    const ref = theme.favicon || theme.icon;
    if (favicon && ref) { favicon.href = assetUrl(ref); favicon.removeAttribute("type"); }
    return () => { if (favicon && old) { favicon.href = old; if (oldType) favicon.type = oldType; } };
  }, [admin, theme.favicon, theme.icon]);
  if (admin) return <>{children}</>;
  return <AppearanceContext.Provider value={{ theme, preview: preview !== null, published }}><div className="mini-theme min-h-screen" style={themeVariables(theme)} {...themeAttributes(theme)}>{children}</div></AppearanceContext.Provider>;
}
