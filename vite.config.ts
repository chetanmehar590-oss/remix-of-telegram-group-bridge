// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const punycodePath = require.resolve("punycode/punycode.js");

// Keep Nitro's extended options separate: the shared wrapper exposes only
// its common options in TypeScript but forwards the entire object to Nitro.
const nitroOptions = {
  preset: process.env["NITRO_PRESET"] ?? "cloudflare-module",
  // tr46's trailing slash must not resolve as a subdirectory of a shim file.
  alias: {
    "punycode/": punycodePath,
    punycode: punycodePath,
    "node:punycode": punycodePath,
  },
};

export default defineConfig({
  nitro: nitroOptions,
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
