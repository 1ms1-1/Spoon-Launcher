import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

export type MasterKeyMode = "env" | "dpapi" | "file";

let cachedKey: Buffer | null = null;
let cachedMode: MasterKeyMode = "file";
const activeSecrets = new Set<string>();

function canUseWindowsDpapi(): boolean {
  if (process.platform !== "win32") return false;
  if (process.env.SPOON_DISABLE_DPAPI === "1") return false;
  if (process.env.NODE_ENV === "test") return false;
  // Skip slow PowerShell invocation inside node:test runner
  if (
    process.execArgv.some((a) => a === "--test" || a.startsWith("--test-")) ||
    process.argv.some((a) => a.endsWith(".test.ts") || a.endsWith(".test.js"))
  ) {
    return false;
  }
  return true;
}

function dpapiProtect(raw: Buffer): string | null {
  try {
    const script = [
      "Add-Type -AssemblyName System.Security;",
      "$in = [Console]::In.ReadToEnd().Trim();",
      "$bytes = [Convert]::FromBase64String($in);",
      "$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
      "[Console]::Out.Write([Convert]::ToBase64String($enc));",
    ].join(" ");
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      input: raw.toString("base64"),
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function dpapiUnprotect(b64: string): Buffer | null {
  try {
    const script = [
      "Add-Type -AssemblyName System.Security;",
      "$in = [Console]::In.ReadToEnd().Trim();",
      "$bytes = [Convert]::FromBase64String($in);",
      "$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
      "[Console]::Out.Write([Convert]::ToBase64String($dec));",
    ].join(" ");
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      input: b64.trim(),
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
    }).trim();
    if (!out) return null;
    const buf = Buffer.from(out, "base64");
    return buf.length === 32 ? buf : null;
  } catch {
    return null;
  }
}

function atomicWriteKeyFile(keyPath: string, content: string): void {
  const tmp = `${keyPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, keyPath);
}

function getMasterKey(): Buffer {
  if (cachedKey) return cachedKey;

  // Priority 1: Explicit SPOON_MASTER_KEY environment variable (ideal for Docker / VPS / Linux)
  const envSecret = (process.env.SPOON_MASTER_KEY || "").trim();
  if (envSecret.length >= 16) {
    cachedKey = crypto.scryptSync(envSecret, "spoon-launcher-master-v1", 32);
    cachedMode = "env";
    return cachedKey;
  }

  fs.mkdirSync(config.dataDir, { recursive: true });
  const keyPath = path.join(config.dataDir, ".spoon.key");
  const useDpapi = canUseWindowsDpapi();

  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, "utf8").trim();

    // DPAPI-protected master key (bound to current Windows user account)
    if (raw.startsWith("dpapi:")) {
      const b64 = raw.slice("dpapi:".length);
      const unsealed = dpapiUnprotect(b64);
      if (unsealed) {
        cachedKey = unsealed;
        cachedMode = "dpapi";
        return cachedKey;
      }
      throw new Error(
        "Windows DPAPI 마스터 키를 복호화할 수 없습니다. 다른 PC나 다른 Windows 계정에서 복사한 data 폴더일 수 있습니다."
      );
    }

    // Legacy plain-hex key -> seamlessly upgrade in-place to DPAPI on Windows!
    const buf = Buffer.from(raw, "hex");
    if (buf.length === 32) {
      cachedKey = buf;
      if (useDpapi) {
        const sealed = dpapiProtect(buf);
        if (sealed) {
          atomicWriteKeyFile(keyPath, `dpapi:${sealed}`);
          cachedMode = "dpapi";
          return cachedKey;
        }
      }
      cachedMode = "file";
      return cachedKey;
    }
  }

  // Generate fresh 256-bit master key
  const key = crypto.randomBytes(32);
  if (useDpapi) {
    const sealed = dpapiProtect(key);
    if (sealed) {
      atomicWriteKeyFile(keyPath, `dpapi:${sealed}`);
      cachedKey = key;
      cachedMode = "dpapi";
      return key;
    }
  }
  atomicWriteKeyFile(keyPath, key.toString("hex"));
  cachedKey = key;
  cachedMode = "file";
  return key;
}

export function getMasterKeyMode(): MasterKeyMode {
  getMasterKey();
  return cachedMode;
}

export function registerRuntimeSecret(plain: string): void {
  const trimmed = plain.trim();
  if (trimmed.length >= 10) {
    activeSecrets.add(trimmed);
  }
}

export function clearRuntimeSecretRegistry(): void {
  activeSecrets.clear();
}

export function scrubSecretsInText(input: string): string {
  if (!input) return input;
  let out = input;

  // 1. Scrub exact active secrets observed in memory
  for (const sec of activeSecrets) {
    if (sec.length >= 10 && out.includes(sec)) {
      out = out.split(sec).join("[REDACTED]");
    }
  }

  // 2. Scrub well-known API key & auth header patterns
  out = out
    .replace(/([?&](?:key|api_key|apikey|token|access_token|secret)=)[^&\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{14,}/gi, "$1[REDACTED]")
    .replace(/("x-(?:goog-)?api-key"\s*:\s*")[^"]+(")/gi, "$1[REDACTED]$2")
    .replace(/\b(sk-ant-[A-Za-z0-9_-]{12,}|sk-or-v1-[A-Za-z0-9_-]{12,}|sk-proj-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{20,})\b/g, "[REDACTED_KEY]")
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_KEY]")
    .replace(/\bpst-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_KEY]");

  return out;
}

export function encryptSecret(plain: string): string {
  if (!plain) return "";
  registerRuntimeSecret(plain);
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return "";
  if (!stored.startsWith("v1:")) {
    registerRuntimeSecret(stored);
    return stored;
  }
  const parts = stored.split(":");
  if (parts.length !== 4) return "";
  try {
    const key = getMasterKey();
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const enc = Buffer.from(parts[3], "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    registerRuntimeSecret(plain);
    return plain;
  } catch {
    return "";
  }
}

export function maskSecret(plain: string): string {
  if (!plain) return "";
  if (plain.length <= 8) return "••••";
  return `${plain.slice(0, 5)}••••${plain.slice(-4)}`;
}

export function hashToken(token: string): string {
  return `sha256:${crypto.createHash("sha256").update(token, "utf8").digest("hex")}`;
}

export function hashPassword(password: string, salt?: string): string {
  const s = salt ?? crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, s, 32).toString("hex");
  return `${s}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [s, expected] = stored.split(":");
  if (!s || !expected) return false;
  const actual = crypto.scryptSync(password, s, 32).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex"));
}
