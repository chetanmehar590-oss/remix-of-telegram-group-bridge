// Koyeb web service: Express hosts the built TanStack Start app (Nitro "node-middleware" output).
// Build first with `npm run build:koyeb`; secrets come from Koyeb environment variables only.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { middleware } = await import(path.join(root, ".output/server/index.mjs"));

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);

// Optional CORS allow-list for API callers on other origins (Telegram Mini App runs same-origin by default).
const allowed = (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use("/assets", express.static(path.join(root, ".output/public/assets"), { immutable: true, maxAge: "1y" }));
app.use(express.static(path.join(root, ".output/public"), { index: false }));
app.use((req, res) => middleware(req, res));

const port = Number(process.env.PORT ?? 8000);
app.listen(port, "0.0.0.0", () => console.log(`Yonic Forward Pro web listening on :${port}`));
