import crypto from "node:crypto";
import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { hashPassword, hashToken, verifyPassword } from "./crypto.js";

const SESSION_COOKIE = "spoon_session";

export const MIN_PASSWORD_LENGTH = 8;

// Brute-force login rate limiter:
//  - per client: 5 failed attempts within 10 minutes -> 10 min lockout
//  - whole server: 30 failed attempts within 10 minutes -> 10 min lockout for everyone,
//    so rotating IP addresses can't buy unlimited guesses (sessions already logged in keep working)
const MAX_LOGIN_FAILS = 5;
const GLOBAL_MAX_LOGIN_FAILS = 30;
const LOCK_WINDOW_MS = 10 * 60 * 1000;
const MAX_TRACKED_CLIENTS = 5000;
type FailureEntry = { count: number; firstAt: number; lockedUntil: number };
const loginFailures = new Map<string, FailureEntry>();
let globalFailures: FailureEntry = { count: 0, firstAt: 0, lockedUntil: 0 };

function socketRemoteAddress(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress;
}

/**
 * Who is trying to log in. By default this is the real TCP peer address, which a client can't fake.
 * X-Forwarded-For / CF-Connecting-IP are client-controlled unless a proxy you trust rewrites them,
 * so they are only used with SPOON_TRUST_PROXY=1 (and then the LAST forwarded hop, the one the proxy added).
 */
export function getClientIpKey(c: Context): string {
  if (process.env.SPOON_TRUST_PROXY === "1") {
    const cf = c.req.header("cf-connecting-ip")?.trim();
    const hops = (c.req.header("x-forwarded-for") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const proxied = cf || hops[hops.length - 1];
    if (proxied) return proxied;
  }
  return socketRemoteAddress(c) || "local";
}

function lockRemainingSec(entry: FailureEntry | undefined, now: number): number {
  if (!entry || entry.lockedUntil <= now) return 0;
  return Math.ceil((entry.lockedUntil - now) / 1000);
}

function bumpFailure(prev: FailureEntry | undefined, max: number, now: number): FailureEntry {
  if (!prev || now - prev.firstAt > LOCK_WINDOW_MS) {
    return { count: 1, firstAt: now, lockedUntil: max <= 1 ? now + LOCK_WINDOW_MS : 0 };
  }
  const count = prev.count + 1;
  return { count, firstAt: prev.firstAt, lockedUntil: count >= max ? now + LOCK_WINDOW_MS : prev.lockedUntil };
}

function pruneLoginFailures(now: number): void {
  if (loginFailures.size < MAX_TRACKED_CLIENTS) return;
  for (const [key, entry] of loginFailures) {
    if (entry.lockedUntil <= now && now - entry.firstAt > LOCK_WINDOW_MS) loginFailures.delete(key);
  }
  // Still flooded: drop the oldest entries (Map keeps insertion order). The global cap still applies.
  for (const key of loginFailures.keys()) {
    if (loginFailures.size < MAX_TRACKED_CLIENTS) break;
    loginFailures.delete(key);
  }
}

export function checkLoginRateLimit(ipKey: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const wait = Math.max(lockRemainingSec(globalFailures, now), lockRemainingSec(loginFailures.get(ipKey), now));
  if (wait > 0) return { allowed: false, retryAfterSec: wait };
  const entry = loginFailures.get(ipKey);
  if (entry && now - entry.firstAt > LOCK_WINDOW_MS) loginFailures.delete(ipKey);
  return { allowed: true };
}

export function recordLoginFailure(ipKey: string): void {
  const now = Date.now();
  pruneLoginFailures(now);
  loginFailures.set(ipKey, bumpFailure(loginFailures.get(ipKey), MAX_LOGIN_FAILS, now));
  globalFailures = bumpFailure(globalFailures.count ? globalFailures : undefined, GLOBAL_MAX_LOGIN_FAILS, now);
}

export function clearLoginFailures(ipKey: string): void {
  loginFailures.delete(ipKey);
}

/** Test helper: forget every recorded login failure. */
export function resetLoginRateLimitsForTests(): void {
  loginFailures.clear();
  globalFailures = { count: 0, firstAt: 0, lockedUntil: 0 };
}

export interface AuthConfig {
  enabled: boolean;
  username: string;
  passwordHash: string;
}

export function getAuthConfig(): AuthConfig {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'auth_config'")
    .get() as { value: string } | undefined;

  if (row) {
    try {
      const parsed = JSON.parse(row.value) as AuthConfig;
      return parsed;
    } catch {
      // fall through
    }
  }

  // If SPOON_PASSWORD env var is set (e.g. Docker / HF Spaces), enable simple login automatically
  const envHash = getEnvPasswordHash();
  if (envHash) {
    return {
      enabled: true,
      username: config.envAdminUser || "admin",
      passwordHash: envHash,
    };
  }

  return { enabled: false, username: "admin", passwordHash: "" };
}

// scrypt is deliberately slow. getAuthConfig() runs several times per request, so hash the
// SPOON_PASSWORD once and reuse it instead of re-hashing on every call.
let envHashCache: { password: string; hash: string } | null = null;
let warnedShortEnvPassword = false;

function getEnvPasswordHash(): string {
  const pw = config.envAdminPassword;
  if (!pw) return "";
  if (pw.length < MIN_PASSWORD_LENGTH) {
    if (!warnedShortEnvPassword) {
      warnedShortEnvPassword = true;
      console.error(
        `[spoon-server] SPOON_PASSWORD가 ${MIN_PASSWORD_LENGTH}자보다 짧아서 사용하지 않습니다. 외부 접속은 비밀번호를 ${MIN_PASSWORD_LENGTH}자 이상으로 정할 때까지 막혀 있습니다.`
      );
    }
    return "";
  }
  if (envHashCache?.password !== pw) {
    envHashCache = { password: pw, hash: hashPassword(pw) };
  }
  return envHashCache.hash;
}

export function saveAuthConfig(username: string, password: string, enabled: boolean): void {
  const db = getDb();
  const existing = getAuthConfig();
  const passwordHash = password ? hashPassword(password) : existing.passwordHash;
  const next: AuthConfig = {
    enabled: enabled && Boolean(passwordHash),
    username: username.trim() || "admin",
    passwordHash,
  };
  db.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('auth_config', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).run(JSON.stringify(next), nowIso());
}

export function verifyLogin(username: string, password: string): boolean {
  const cfg = getAuthConfig();
  if (!cfg.enabled) return true;
  if (username.trim() !== cfg.username) return false;
  return verifyPassword(password, cfg.passwordHash);
}

export function createSession(c: Context, username: string): string {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenDigest = hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  db.prepare(
    "INSERT INTO sessions (token, username, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(tokenDigest, username, now.toISOString(), expires.toISOString());

  const isHttps = c.req.header("x-forwarded-proto") === "https" || c.req.url.startsWith("https://");
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps,
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
  return token;
}

export function clearSession(c: Context): void {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const digest = hashToken(token);
    getDb().prepare("DELETE FROM sessions WHERE token = ? OR token = ?").run(digest, token);
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function invalidateAllSessions(): number {
  const res = getDb().prepare("DELETE FROM sessions").run();
  return Number(res.changes ?? 0);
}

export function getActiveSessionCount(): number {
  const now = new Date().toISOString();
  getDb().prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  return Number(
    (getDb().prepare("SELECT COUNT(*) as c FROM sessions").get() as { c: number } | undefined)?.c ?? 0
  );
}

export function isAuthenticated(c: Context): { authenticated: boolean; authEnabled: boolean; username: string | null } {
  const cfg = getAuthConfig();
  if (!cfg.enabled) {
    return { authenticated: true, authEnabled: false, username: cfg.username };
  }
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) {
    return { authenticated: false, authEnabled: true, username: null };
  }
  const db = getDb();
  const digest = hashToken(token);
  // Look up hashed token (with transparent legacy plaintext fallback so existing sessions don't break mid-upgrade)
  const row = db
    .prepare("SELECT token, username, expires_at FROM sessions WHERE token = ? OR token = ?")
    .get(digest, token) as { token: string; username: string; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    return { authenticated: false, authEnabled: true, username: null };
  }
  // Auto-upgrade legacy plaintext session token to SHA-256 hash in place
  if (row.token === token) {
    db.prepare("UPDATE sessions SET token = ? WHERE token = ?").run(digest, token);
  }
  return { authenticated: true, authEnabled: true, username: row.username };
}

export async function authMiddleware(c: Context, next: Next) {
  const path = c.req.path;
  if (
    !path.startsWith("/api/") ||
    path === "/api/health" ||
    path === "/api/auth/status" ||
    path === "/api/auth/login" ||
    path === "/api/auth/logout"
  ) {
    return next();
  }
  const status = isAuthenticated(c);
  if (!status.authenticated) {
    return c.json({ ok: false, error: "로그인이 필요합니다." }, 401);
  }
  return next();
}
