import { describe, expect, it } from "vitest";
import { checkAsset, imageInfo } from "./appearance";
const png = (w: number, h: number) => { const b = new Uint8Array(40); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
const jpeg = (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0]);
describe("Branding image validation", () => {
  it("reads PNG and JPEG pixel sizes", () => { expect(imageInfo(png(512, 256))).toEqual({ mime: "image/png", width: 512, height: 256 }); expect(imageInfo(jpeg(300, 200))).toEqual({ mime: "image/jpeg", width: 300, height: 200 }); });
  it("accepts a valid logo upload", () => { expect(checkAsset("logo", "image/png", png(512, 256))).toEqual({ mime: "image/png", width: 512, height: 256 }); });
  it("rejects disguised files and SVG", () => { expect(checkAsset("logo", "image/png", new TextEncoder().encode("<svg onload=alert(1)>"))).toHaveProperty("error"); expect(checkAsset("logo", "image/svg+xml", png(64, 64))).toHaveProperty("error"); expect(checkAsset("logo", "image/jpeg", png(64, 64))).toHaveProperty("error"); });
  it("rejects files over 2 MB", () => { const big = new Uint8Array(2 * 1024 * 1024 + 1); big.set(png(64, 64)); expect(checkAsset("logo", "image/png", big)).toHaveProperty("error"); });
  it("requires square icons and favicons within size limits", () => { expect(checkAsset("icon", "image/png", png(512, 256))).toHaveProperty("error"); expect(checkAsset("icon", "image/png", png(100, 100))).toHaveProperty("error"); expect(checkAsset("favicon", "image/png", png(32, 32))).toEqual({ mime: "image/png", width: 32, height: 32 }); });
});
