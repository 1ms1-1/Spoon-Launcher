import os from "node:os";
import type { Context, Next } from "hono";
import { getAuthConfig } from "./auth.js";
import { config } from "./config.js";
import { getLanListeningIps } from "./lan.js";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const PROXY_HEADERS = [
  "cf-ray",
  "cf-connecting-ip",
  "ngrok-trace-id",
  "x-forwarded-for",
  "x-forwarded-host",
  "forwarded",
  "tailscale-user-login",
];

function stripPort(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end > 0 ? trimmed.slice(1, end) : trimmed;
  }
  return trimmed.replace(/:\d+$/, "");
}

function getLanIpv4Set(): Set<string> {
  const out = new Set<string>();
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list ?? []) {
      if (item && item.family === "IPv4" && !item.internal) {
        out.add(item.address);
      }
    }
  }
  return out;
}

function getTrustedHostSet(): Set<string> {
  const out = new Set<string>(LOOPBACK_HOSTS);
  const raw = process.env.SPOON_TRUSTED_HOSTS || "";
  for (const h of raw.split(",")) {
    const clean = stripPort(h);
    if (clean) out.add(clean);
  }
  if (config.host === "0.0.0.0" || config.host === "::") {
    for (const ip of getLanIpv4Set()) out.add(ip);
  } else if (config.host) {
    out.add(stripPort(config.host));
  }
  // "같은 와이파이에서 접속" is on: the phone opens http://<this PC's Wi-Fi IP>:port
  for (const ip of getLanListeningIps()) out.add(ip);
  return out;
}

export function isProxiedRequest(c: Context): boolean {
  return PROXY_HEADERS.some((h) => c.req.header(h) !== undefined);
}

/**
 * The real TCP peer address from @hono/node-server. Unlike the Host / X-Forwarded-For headers,
 * a remote client cannot fake this. Undefined only for in-process app.request() calls (tests).
 */
export function getSocketRemoteAddress(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress;
}

function isLoopbackAddress(addr: string): boolean {
  const a = addr.trim().toLowerCase();
  return a === "::1" || a.startsWith("127.") || a.startsWith("::ffff:127.");
}

/** True only for a browser on this same PC talking to the server directly (no tunnel/proxy in between). */
export function isLocalDirectRequest(c: Context): boolean {
  const remote = getSocketRemoteAddress(c);
  const fromLoopback = remote === undefined || isLoopbackAddress(remote);
  return fromLoopback && !isProxiedRequest(c);
}

// Reachable without login even when the request comes from outside this PC.
const PUBLIC_API_PATHS = new Set(["/api/health", "/api/auth/status", "/api/auth/login", "/api/auth/logout"]);

/**
 * With login turned off, only this PC may use the API. Anyone else (LAN, Docker port, VPS, tunnel)
 * is refused until a password is set, so nobody can use the stored API keys or claim the
 * instance by setting the password first.
 */
export function isRemoteAccessLocked(c: Context): boolean {
  if (process.env.SPOON_ALLOW_UNAUTHENTICATED_TUNNEL === "1") return false;
  if (getAuthConfig().enabled) return false;
  return !isLocalDirectRequest(c);
}

export function isAllowedHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const hostname = stripPort(hostHeader);
  if (!hostname) return true;
  if (config.host !== "127.0.0.1" && config.host !== "localhost") {
    // When user explicitly binds 0.0.0.0 or custom host, allow trusted hosts + LAN IPs + custom domains when auth enabled
    if (getTrustedHostSet().has(hostname)) return true;
    if (getAuthConfig().enabled) return true;
    return false;
  }
  return getTrustedHostSet().has(hostname);
}

export function isAllowedOriginHeader(originHeader: string | undefined, hostHeader: string | undefined): boolean {
  if (!originHeader) return true;
  let originHost = "";
  try {
    originHost = new URL(originHeader).hostname.toLowerCase();
  } catch {
    return false;
  }

  const reqHost = hostHeader ? stripPort(hostHeader) : "localhost";
  if (originHost === reqHost) return true;
  // Allow localhost <-> 127.0.0.1 loopback pairing (e.g. Vite dev server / local browser)
  if (LOOPBACK_HOSTS.has(originHost) && LOOPBACK_HOSTS.has(reqHost)) return true;

  const extraOrigins = (process.env.SPOON_TRUSTED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const o of extraOrigins) {
    try {
      if (new URL(o).hostname.toLowerCase() === originHost) return true;
    } catch {
      if (stripPort(o) === originHost) return true;
    }
  }
  return false;
}

export function validateProviderBaseUrl(rawUrl: string): { ok: true; normalized: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: true, normalized: "" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "올바른 Base URL 형식(https://...)이 아닙니다." };
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = LOOPBACK_HOSTS.has(host) || host.endsWith(".local");
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    return { ok: false, error: "보안상 외부 API 주소는 https://만 허용됩니다. (로컬 서버는 http://127.0.0.1 또는 localhost 허용)" };
  }
  // Block cloud metadata endpoints (SSRF defense)
  if (host === "169.254.169.254" || host === "metadata.google.internal" || host === "100.100.100.200") {
    return { ok: false, error: "보안상 허용되지 않는 내부 메타데이터 주소입니다." };
  }
  return { ok: true, normalized: trimmed.replace(/\/+$/, "") };
}

export function extractHostnameSafe(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export async function securityHeadersMiddleware(c: Context, next: Next) {
  // 1. DNS Rebinding protection via Host header validation
  const hostHeader = c.req.header("host");
  if (!isAllowedHostHeader(hostHeader)) {
    return c.json(
      { ok: false, error: "허용되지 않은 Host 요청이 차단되었습니다. (DNS Rebinding 방어)" },
      403
    );
  }

  const method = c.req.method.toUpperCase();
  const reqPath = c.req.path;
  const origin = c.req.header("origin");

  // 2. Cross-site guard for EVERY API method (GET included). Browsers mark requests from other
  //    websites and sandboxed card frames as cross-site, so they can't make the app spend API credits.
  //    Card images under /api/assets/ stay loadable from sandboxed frames.
  if (
    reqPath.startsWith("/api/") &&
    !reqPath.startsWith("/api/assets/") &&
    (c.req.header("sec-fetch-site") || "").toLowerCase() === "cross-site"
  ) {
    return c.json({ ok: false, error: "다른 사이트에서 보낸 API 요청이 차단되었습니다." }, 403);
  }

  // 3. Cross-Origin CSRF protection on state-changing API requests
  if (reqPath.startsWith("/api/") && method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    if (!isAllowedOriginHeader(origin, hostHeader)) {
      return c.json(
        { ok: false, error: "외부 사이트에서의 API 요청이 차단되었습니다. (CSRF 방어)" },
        403
      );
    }
  }

  // 4. With login off, refuse every API call that doesn't come straight from this PC.
  //    Uses the real socket address, so a faked Host header can't get around it.
  if (reqPath.startsWith("/api/") && !PUBLIC_API_PATHS.has(reqPath) && isRemoteAccessLocked(c)) {
    return c.json(
      {
        ok: false,
        error: isProxiedRequest(c)
          ? "외부 터널/프록시 접속이 감지되었습니다. API 키 보호를 위해 먼저 이 PC에서 [설정 → 서버 · 보안]의 '간단 로그인 잠금'을 켜 주세요."
          : "다른 기기에서 접속하려면 로그인 잠금이 먼저 켜져 있어야 합니다. 이 PC에서 [설정 → 서버 · 보안]의 '간단 로그인 잠금'을 켜거나, Docker/서버라면 SPOON_PASSWORD 환경변수(8자 이상)를 설정해 주세요.",
      },
      403
    );
  }

  await next();

  // 5. Hardened security response headers
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (reqPath.startsWith("/api/") && !reqPath.startsWith("/api/assets/")) {
    c.header("Cache-Control", "no-store");
  }
}
