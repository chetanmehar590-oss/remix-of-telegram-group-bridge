// Mini App appearance: the published theme comes from MongoDB (/api/appearance/current); the Owner panel edits drafts via admin APIs.
import { createContext, useContext, useSyncExternalStore, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { appearanceSchema, defaultAppearance, lightAppearance, assetMimes, MAX_ASSET_BYTES, type Appearance, type AdminAppearance, type AppearanceState, type AssetKind, type ThemeRecord } from "./backend/appearance";
export * from "./backend/appearance";

export const presetNames = ["Purple", "Blue", "Green", "Gold", "Pink"] as const;
export type Preset = typeof presetNames[number];
export const presetColors: Record<Preset, { primary: string; secondary: string; background: string; card: string }> = {
  Purple: { primary: "#a73be4", secondary: "#16b9e4", background: "#100b25", card: "#211439" },
  Blue: { primary: "#2583e9", secondary: "#21c9bd", background: "#091a25", card: "#132c3c" },
  Green: { primary: "#29b56e", secondary: "#e6bc42", background: "#0b201b", card: "#17392b" },
  Gold: { primary: "#dfb235", secondary: "#42a5cd", background: "#1a1913", card: "#302d21" },
  Pink: { primary: "#e7489b", secondary: "#42c8d6", background: "#230f20", card: "#3b2035" },
};
export function choosePreset(a: Appearance, preset: Preset): Appearance { return { ...a, ...presetColors[preset], text: "#f5f3ff", dark: true, mode: "Custom" }; }
export function setDarkMode(a: Appearance, dark: boolean): Appearance { const base = dark ? defaultAppearance : lightAppearance; return { ...a, dark, mode: dark ? "Dark" : "Light", background: base.background, card: base.card, text: base.text }; }
export function readableInk(hex: string) { const c = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); const [r = 0, g = 0, b = 0] = c; return .2126 * r + .7152 * g + .0722 * b > .179 ? "oklch(0.12 0 0)" : "oklch(0.99 0 0)"; }
export const assetUrl = (ref: string) => (ref ? `/api/appearance/assets/${ref}` : "");
export function themeVariables(a: Appearance): CSSProperties { const c = (v: string) => `oklch(from ${v} l c h)`; const btn = a.buttonColor || a.primary; return {
  "--primary": c(a.primary), "--ring": c(a.primary), "--primary-foreground": readableInk(a.primary), "--secondary": c(a.secondary), "--secondary-foreground": readableInk(a.secondary), "--accent": c(a.accent || a.card), "--accent-foreground": c(a.secondary), "--background": c(a.background), "--card": c(a.card), "--popover": c(a.card), "--foreground": c(a.text), "--card-foreground": c(a.text), "--popover-foreground": c(a.text), "--muted": c(a.card), "--muted-foreground": `color-mix(in oklab, ${c(a.text)} 75%, ${c(a.background)})`, "--input": c(a.card), "--border": a.border ? c(a.border) : `color-mix(in oklab, ${c(a.primary)} 40%, ${c(a.card)})`, "--radius": `${a.radius}px`, "--theme-font": a.font === "System" ? "system-ui, sans-serif" : `${a.font}, ${a.font === "Georgia" ? "serif" : "sans-serif"}`, "--theme-font-size": `${a.fontSize}px`, "--theme-width": a.pageWidth === "Compact" ? "28rem" : a.pageWidth === "Comfortable" ? "42rem" : "72rem",
  "--theme-button": c(btn), "--theme-button-ink": readableInk(btn), "--theme-active": c(a.activeMenu || a.primary), "--theme-active-ink": readableInk(a.activeMenu || a.primary), "--theme-grad-from": c(a.gradientFrom || a.background), "--theme-grad-to": c(a.gradientTo || a.card), "--theme-btn-radius": a.buttonRadius < 0 ? `${a.radius}px` : `${a.buttonRadius}px`,
} as CSSProperties; }
/** Data attributes that switch the scoped CSS rules; defaults reproduce the original design. */
export function themeAttributes(a: Appearance) { return { "data-dark": a.dark, "data-glass": a.glass && a.cards === "Glass", "data-card": a.cards, "data-button": a.button, "data-animated": a.animated, "data-sidebar": a.sidebar, "data-avatar": a.showAvatar, "data-btn-color": !!a.buttonColor, "data-btn-radius": a.buttonRadius >= 0, "data-border": a.borderStyle, "data-shadow": a.shadowStyle, "data-icons": a.iconStyle, "data-spacing": a.spacing, "data-bg": a.backgroundStyle, "data-header": a.headerStyle, "data-nav": a.navStyle, "data-nav-icons": a.navIcons, "data-active": !!a.activeMenu, "data-mobile-compact": a.mobileCompact, "data-mobile-tagline": a.mobileTagline } as Record<string, string | boolean>; }

// Last published theme received from the server (defaults until the first response arrives).
let current = defaultAppearance; let published = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function getAppearance() { return current; }
export function isAppearancePublished() { return published; }
export function applyAppearance(input: Appearance, fromServer = true) { current = appearanceSchema.parse(input); published = fromServer; listeners.forEach(fn => fn()); }
export function resetAppearanceStore() { current = defaultAppearance; published = false; listeners.forEach(fn => fn()); }
export function useSavedAppearance() { return useSyncExternalStore(subscribe, () => current, () => defaultAppearance); }
export function useAppearancePublished() { return useSyncExternalStore(subscribe, () => published, () => false); }
export const AppearanceContext = createContext<{ theme: Appearance; preview: boolean; published: boolean }>({ theme: defaultAppearance, preview: false, published: false });
export function useAppearance() { return useContext(AppearanceContext); }
/** Brand text the Mini App shows: the published (or previewed) theme wins over App Settings. */
export function useBrand(fallback: { name: string; description: string }) { const { theme, preview, published: p } = useAppearance(); return preview || p ? { name: theme.name, tagline: theme.tagline } : { name: fallback.name, tagline: fallback.description }; }
export function previewUrl(a: Appearance, page = "/") { return `${page}?appearancePreview=${encodeURIComponent(JSON.stringify(appearanceSchema.parse(a)))}`; }
export function readPreview(search: string): Appearance | null { try { const raw = new URLSearchParams(search).get("appearancePreview"); return raw ? appearanceSchema.parse(JSON.parse(raw)) : null; } catch { return null; } }
export function validateImage(file: { type: string; size: number }) { if (!(assetMimes as readonly string[]).includes(file.type)) throw new Error("Use PNG, JPEG or WebP images"); if (file.size > MAX_ASSET_BYTES) throw new Error("Image must be 2 MB or smaller"); }

/** Polls the published theme so Owner publishes reach open Mini Apps without a reinstall or reload. */
export function usePublishedAppearanceSync(enabled: boolean) {
  return useQuery({ queryKey: ["appearance", "published"], queryFn: async () => { const r = await apiFetch<{ theme: Appearance | null; version: number }>("/api/appearance/current"); if (r.theme) applyAppearance(r.theme); else if (published) resetAppearanceStore(); return r; }, refetchInterval: 30000, refetchOnWindowFocus: true, retry: false, enabled: enabled && typeof window !== "undefined" });
}

// Owner APIs
export const useAdminAppearance = () => useQuery({ queryKey: ["appearance", "admin"], queryFn: () => apiFetch<AdminAppearance>("/api/admin/appearance"), retry: false });
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });
export const saveAppearanceDraft = (settings: Appearance, expectedVersion: number) => apiFetch<AppearanceState>("/api/admin/appearance", json("PUT", { settings, expectedVersion }));
export const publishAppearance = (expectedVersion: number) => apiFetch<AppearanceState>("/api/admin/appearance/action", json("POST", { action: "publish", expectedVersion }));
export const resetAppearanceDraft = (expectedVersion: number) => apiFetch<AppearanceState>("/api/admin/appearance/action", json("POST", { action: "reset", expectedVersion }));
export const restoreAppearance = (version: number, expectedVersion: number) => apiFetch<AppearanceState>("/api/admin/appearance/action", json("POST", { action: "restore", version, expectedVersion }));
export const previewAppearanceDraft = (settings: Appearance) => apiFetch<{ settings: Appearance }>("/api/admin/appearance/preview", json("POST", { settings }));
export const createThemeApi = (name: string, settings: Appearance) => apiFetch<ThemeRecord>("/api/admin/appearance/themes", json("POST", { name, settings }));
export const updateThemeApi = (id: string, name: string, settings: Appearance, expectedVersion: number) => apiFetch<ThemeRecord>(`/api/admin/appearance/themes/${id}`, json("PATCH", { name, settings, expectedVersion }));
export const deleteThemeApi = (id: string) => apiFetch<{ deleted: string }>(`/api/admin/appearance/themes/${id}`, { method: "DELETE" });
export const duplicateThemeApi = (id: string) => apiFetch<ThemeRecord>(`/api/admin/appearance/themes/${id}/action`, json("POST", { action: "duplicate" }));
export const applyThemeApi = (id: string, expectedVersion: number) => apiFetch<AppearanceState>(`/api/admin/appearance/themes/${id}/action`, json("POST", { action: "apply", expectedVersion }));
export function uploadBrandingAsset(file: File, kind: AssetKind) { const form = new FormData(); form.set("file", file); form.set("kind", kind); return apiFetch<{ id: string; width: number; height: number }>("/api/admin/appearance/assets", { method: "POST", body: form }); }
