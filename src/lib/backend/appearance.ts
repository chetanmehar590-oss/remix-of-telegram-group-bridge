// Appearance & Theme rules shared by the Owner panel, the Mini App and the MongoDB layer (browser-safe, no I/O).
import { z } from "zod";

const color = z.string().regex(/^#[0-9a-f]{6}$/i, "Choose a six-digit color");
/** Empty means "automatic": the existing derived color is kept, so unchanged themes look exactly as before. */
const autoColor = z.string().refine(v => v === "" || /^#[0-9a-f]{6}$/i.test(v), "Choose a six-digit color or leave automatic");
/** Branding images are references to uploaded MongoDB assets, never URLs or inline data. */
export const assetRef = z.string().refine(v => v === "" || /^[a-f0-9]{24}$/.test(v), "Upload the image instead of linking it");
const text = (max: number) => z.string().trim().max(max);
export const assetKinds = ["logo", "icon", "headerLogo", "favicon"] as const;
export type AssetKind = typeof assetKinds[number];

export const appearanceSchema = z.object({
  mode: z.enum(["Dark", "Light", "Custom"]).default("Dark"),
  name: z.string().trim().min(1).max(60), tagline: z.string().trim().min(1).max(300),
  loginTitle: text(80).default(""), loginSubtitle: text(200).default(""), dashboardTitle: text(80).default(""),
  primary: color, secondary: color, background: color, card: color, text: color,
  accent: autoColor.default(""), border: autoColor.default(""), buttonColor: autoColor.default(""), activeMenu: autoColor.default(""), gradientFrom: autoColor.default(""), gradientTo: autoColor.default(""),
  logo: assetRef, icon: assetRef, favicon: assetRef, headerLogo: assetRef.default(""),
  font: z.enum(["System", "Arial", "Georgia", "Verdana", "Trebuchet MS"]), fontSize: z.number().int().min(12).max(20), radius: z.number().int().min(0).max(24),
  buttonRadius: z.number().int().min(-1).max(32).default(-1),
  borderStyle: z.enum(["Solid", "Dashed", "None"]).default("Solid"), shadowStyle: z.enum(["Default", "None", "Soft", "Strong"]).default("Default"),
  iconStyle: z.enum(["Regular", "Thin", "Bold"]).default("Regular"), spacing: z.enum(["Normal", "Compact", "Relaxed"]).default("Normal"),
  backgroundStyle: z.enum(["Solid", "Gradient"]).default("Solid"), headerStyle: z.enum(["Default", "Solid", "Gradient"]).default("Default"),
  navStyle: z.enum(["Default", "Filled", "Underline"]).default("Default"), navIcons: z.boolean().default(true),
  mobileCompact: z.boolean().default(false), mobileTagline: z.boolean().default(true),
  sidebar: z.enum(["Modern", "Compact", "Minimal"]), button: z.enum(["Gradient", "Solid", "Outline"]), cards: z.enum(["Glass", "Solid", "Outline"]),
  animated: z.boolean(), glass: z.boolean(), dark: z.boolean(), showLogo: z.boolean(), showName: z.boolean(), showAvatar: z.boolean(), showBadge: z.boolean(),
  pageWidth: z.enum(["Compact", "Comfortable", "Wide"]), components: z.object({ stats: z.boolean(), tabs: z.boolean(), links: z.boolean() }),
});
export type Appearance = z.infer<typeof appearanceSchema>;

/** Matches the original Mini App design exactly; every new option defaults to "unchanged". */
export const defaultAppearance: Appearance = { mode: "Dark", name: "Yonic Forward Pro", tagline: "Telegram Mass Forward System", loginTitle: "", loginSubtitle: "", dashboardTitle: "", primary: "#a73be4", secondary: "#16b9e4", background: "#100b25", card: "#211439", text: "#f5f3ff", accent: "", border: "", buttonColor: "", activeMenu: "", gradientFrom: "", gradientTo: "", logo: "", icon: "", favicon: "", headerLogo: "", font: "System", fontSize: 14, radius: 12, buttonRadius: -1, borderStyle: "Solid", shadowStyle: "Default", iconStyle: "Regular", spacing: "Normal", backgroundStyle: "Solid", headerStyle: "Default", navStyle: "Default", navIcons: true, mobileCompact: false, mobileTagline: true, sidebar: "Modern", button: "Gradient", cards: "Glass", animated: true, glass: true, dark: true, showLogo: true, showName: true, showAvatar: true, showBadge: true, pageWidth: "Compact", components: { stats: true, tabs: true, links: true } };
export const lightAppearance: Appearance = { ...defaultAppearance, mode: "Light", dark: false, background: "#f4f6fa", card: "#ffffff", text: "#18202a", glass: false, cards: "Solid" };

export const builtInThemes = [
  { id: "builtin-dark", name: "Dark", settings: defaultAppearance },
  { id: "builtin-light", name: "Light", settings: lightAppearance },
] as const;

export const themeNameSchema = z.string().trim().min(1, "Theme name is required").max(60);
export const draftBodySchema = z.object({ settings: z.unknown(), expectedVersion: z.number().int().min(0) });
export const actionBodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish"), expectedVersion: z.number().int().min(1) }),
  z.object({ action: z.literal("reset"), expectedVersion: z.number().int().min(0) }),
  z.object({ action: z.literal("restore"), expectedVersion: z.number().int().min(0), version: z.number().int().min(1) }),
]);
export const themeBodySchema = z.object({ name: themeNameSchema, settings: z.unknown(), expectedVersion: z.number().int().min(1).optional() });

export type ThemeRecord = { id: string; name: string; builtIn: boolean; settings: Appearance; version: number; updatedAt: string | null };
export type ThemeVersion = { version: number; action: string; publishedAt: string; snapshot: Appearance };
export type AppearanceState = { draft: Appearance; published: Appearance | null; version: number; publishedVersion: number; updatedAt: string | null; publishedAt: string | null };
export type AdminAppearance = AppearanceState & { themes: ThemeRecord[]; versions: ThemeVersion[] };

export const assetIdsOf = (a: Appearance) => assetKinds.map(k => a[k]).filter(Boolean);
export function sameAppearance(a: Appearance | null, b: Appearance | null) { return JSON.stringify(a) === JSON.stringify(b); }

export const MAX_ASSET_BYTES = 2 * 1024 * 1024;
export const assetMimes = ["image/png", "image/jpeg", "image/webp"] as const;
export const assetSizes: Record<AssetKind, { min: number; max: number }> = { logo: { min: 32, max: 2048 }, headerLogo: { min: 32, max: 2048 }, icon: { min: 192, max: 2048 }, favicon: { min: 16, max: 1024 } };

/** Reads the real pixel size from PNG, JPEG or WebP bytes; null when the bytes are not that image type. */
export function imageInfo(b: Uint8Array): { mime: typeof assetMimes[number]; width: number; height: number } | null {
  const s = (a: number, z: number) => String.fromCharCode(...b.slice(a, z));
  const u16 = (i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0); const le16 = (i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
  const u32 = (i: number) => (((b[i] ?? 0) << 24) >>> 0) + ((b[i + 1] ?? 0) << 16) + ((b[i + 2] ?? 0) << 8) + (b[i + 3] ?? 0);
  if (b.length > 24 && b[0] === 0x89 && s(1, 4) === "PNG" && s(12, 16) === "IHDR") return { mime: "image/png", width: u32(16), height: u32(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1] ?? 0;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: "image/jpeg", width: u16(i + 7), height: u16(i + 5) };
      i += 2 + u16(i + 2);
    }
    return null;
  }
  if (b.length > 30 && s(0, 4) === "RIFF" && s(8, 12) === "WEBP") {
    const kind = s(12, 16);
    if (kind === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { mime: "image/webp", width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
    if (kind === "VP8L" && b[20] === 0x2f) { const v = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24); return { mime: "image/webp", width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 }; }
    if (kind === "VP8X") return { mime: "image/webp", width: 1 + ((b[24] ?? 0) | ((b[25] ?? 0) << 8) | ((b[26] ?? 0) << 16)), height: 1 + ((b[27] ?? 0) | ((b[28] ?? 0) << 8) | ((b[29] ?? 0) << 16)) };
  }
  return null;
}

/** Full validation for an uploaded branding image; returns a user-facing problem or null. */
export function checkAsset(kind: AssetKind, declaredMime: string, bytes: Uint8Array): { error: string } | { mime: string; width: number; height: number } {
  if (!(assetMimes as readonly string[]).includes(declaredMime)) return { error: "Use a PNG, JPEG or WebP image" };
  if (!bytes.length || bytes.length > MAX_ASSET_BYTES) return { error: "Image must be between 1 byte and 2 MB" };
  const info = imageInfo(bytes);
  if (!info || info.mime !== declaredMime) return { error: "File contents are not a valid image of that type" };
  const { min, max } = assetSizes[kind];
  if (info.width < min || info.height < min || info.width > max || info.height > max) return { error: `Image must be between ${min}×${min} and ${max}×${max} pixels` };
  if (kind !== "logo" && kind !== "headerLogo" && info.width !== info.height) return { error: "Icons and favicons must be square" };
  return info;
}
