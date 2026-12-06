import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { authMiddleware } from "./core/auth.js";
import { config } from "./core/config.js";
import { scrubSecretsInText } from "./core/crypto.js";
import { installConsoleLogCapture, pushServerLog } from "./core/logger.js";
import { securityHeadersMiddleware } from "./core/security.js";
import { chatRoutes } from "./routes/chat.routes.js";
import { coreRoutes } from "./routes/core.routes.js";
import { libraryRoutes } from "./routes/library.routes.js";
import { transferRoutes } from "./routes/transfer.routes.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

export function createApp() {
  installConsoleLogCapture();
  const app = new Hono();

  app.onError((err, c) => {
    const safeErrMsg = scrubSecretsInText(err.message || "서버 오류");
    pushServerLog("error", "http", `${c.req.method} ${c.req.path} -> ${safeErrMsg}`, err.stack);
    console.error("[spoon-server]", safeErrMsg);
    return c.json({ ok: false, error: safeErrMsg || "서버 오류가 발생했습니다." }, 500);
  });

  app.use("*", securityHeadersMiddleware);

  app.use("/api/*", async (c, next) => {
    const start = Date.now();
    await next();
    const status = c.res.status;
    if (c.req.path === "/api/logs") return;
    if (status >= 400) {
      let detail = "";
      try {
        const cloned = c.res.clone();
        detail = (await cloned.text()).slice(0, 400);
      } catch {
        // ignore
      }
      pushServerLog(
        status >= 500 ? "error" : "warn",
        "api",
        `${c.req.method} ${c.req.path} (${status}, ${Date.now() - start}ms)`,
        detail || undefined
      );
    }
  });

  app.use("/api/*", authMiddleware);

  app.route("/api", coreRoutes);
  app.route("/api", libraryRoutes);
  app.route("/api", chatRoutes);
  app.route("/api", transferRoutes);

  // Serve built client static files in production / single-port start
  app.get("*", (c) => {
    if (c.req.path.startsWith("/api/")) return c.notFound();
    const distDir = config.clientDistDir;
    if (!fs.existsSync(distDir)) {
      return c.text("Spoon Launcher API running. Build client or open Vite dev server at http://127.0.0.1:5190", 200);
    }
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const candidate = path.resolve(distDir, "." + reqPath);
    const target =
      candidate.startsWith(distDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(distDir, "index.html");
    const ext = path.extname(target).toLowerCase();
    return new Response(fs.readFileSync(target), {
      headers: { "content-type": MIME[ext] || "application/octet-stream" },
    });
  });

  return app;
}
