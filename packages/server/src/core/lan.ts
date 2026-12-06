import os from "node:os";
import { serve } from "@hono/node-server";
import { getAuthConfig } from "./auth.js";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { pushServerLog } from "./logger.js";

/**
 * "같은 와이파이에서 접속": while the main server stays on 127.0.0.1, open extra listeners on this
 * PC's Wi-Fi/LAN addresses so a phone or tablet on the same network can use the app.
 * Only allowed while the login lock is on, and switched off again when the lock is turned off.
 */

type FetchFn = Parameters<typeof serve>[0]["fetch"];
export interface LanListener {
  close: () => void;
}
export type LanListenFn = (
  opts: { fetch: FetchFn; hostname: string; port: number },
  onError: (err: Error) => void
) => LanListener;

export interface LanAddress {
  ip: string;
  url: string;
  listening: boolean;
}

export interface LanStatus {
  /** Saved on/off choice. */
  enabled: boolean;
  /** At least one Wi-Fi/LAN listener is up right now. */
  active: boolean;
  /** False when the server itself is already bound beyond this PC (Docker, SPOON_HOST=0.0.0.0). */
  available: boolean;
  bindHost: string;
  port: number;
  authEnabled: boolean;
  addresses: LanAddress[];
  errors: string[];
}

const SETTINGS_KEY = "lan_access";

const defaultListen: LanListenFn = ({ fetch, hostname, port }, onError) => {
  const server = serve({ fetch, hostname, port });
  server.on("error", onError);
  return {
    close: () => {
      server.close();
      // Also drop open connections (e.g. a phone's live event stream) so access stops immediately.
      (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    },
  };
};

function rankPrivateIp(ip: string): number {
  if (ip.startsWith("192.168.")) return 0;
  if (ip.startsWith("10.")) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  return 3;
}

/** This PC's IPv4 addresses on real networks, home Wi-Fi style (192.168.x.x) first. */
export function detectLanIpv4Addresses(): string[] {
  const out = new Set<string>();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) {
      if (item && item.family === "IPv4" && !item.internal && !item.address.startsWith("169.254.")) {
        out.add(item.address);
      }
    }
  }
  return [...out].sort((a, b) => rankPrivateIp(a) - rankPrivateIp(b));
}

const state: {
  fetch: FetchFn | null;
  listen: LanListenFn;
  getAddresses: () => string[];
  servers: Map<string, LanListener>;
  errors: string[];
} = {
  fetch: null,
  listen: defaultListen,
  getAddresses: detectLanIpv4Addresses,
  servers: new Map(),
  errors: [],
};

function isLoopbackBind(): boolean {
  return config.host === "127.0.0.1" || config.host === "localhost" || config.host === "::1";
}

function readSavedEnabled(): boolean {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(SETTINGS_KEY) as
    | { value: string }
    | undefined;
  if (!row) return false;
  try {
    return Boolean((JSON.parse(row.value) as { enabled?: boolean }).enabled);
  } catch {
    return false;
  }
}

function saveEnabled(enabled: boolean): void {
  getDb()
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    )
    .run(SETTINGS_KEY, JSON.stringify({ enabled }), nowIso());
}

function describeListenError(ip: string, err: Error): string {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "EADDRINUSE") return `${ip}:${config.port} 포트를 다른 프로그램이 쓰고 있어요.`;
  if (code === "EADDRNOTAVAIL") return `${ip} 주소를 더 이상 쓸 수 없어요. 와이파이가 바뀌었다면 껐다가 다시 켜 주세요.`;
  if (code === "EACCES") return `${ip}:${config.port}에 열 권한이 없어요.`;
  return `${ip} 열기 실패: ${err.message}`;
}

function startListeners(): void {
  if (!state.fetch) return;
  state.errors = [];
  for (const ip of state.getAddresses()) {
    if (state.servers.has(ip)) continue;
    const listener = state.listen({ fetch: state.fetch, hostname: ip, port: config.port }, (err) => {
      state.servers.delete(ip);
      const msg = describeListenError(ip, err);
      state.errors.push(msg);
      pushServerLog("warn", "network", `같은 와이파이 접속: ${msg}`);
    });
    state.servers.set(ip, listener);
  }
  if (state.servers.size > 0) {
    pushServerLog("info", "network", `같은 와이파이 접속을 열었습니다: ${[...state.servers.keys()].join(", ")}`);
  }
}

function stopListeners(): void {
  if (state.servers.size === 0) return;
  for (const listener of state.servers.values()) {
    try {
      listener.close();
    } catch {
      // already closed
    }
  }
  state.servers.clear();
  pushServerLog("info", "network", "같은 와이파이 접속을 닫았습니다.");
}

/** Called once at startup (and by tests with fakes). Re-opens Wi-Fi access if it was left on. */
export function initLanAccess(opts: { fetch: FetchFn; listen?: LanListenFn; getAddresses?: () => string[] }): void {
  state.fetch = opts.fetch;
  if (opts.listen) state.listen = opts.listen;
  if (opts.getAddresses) state.getAddresses = opts.getAddresses;
  if (readSavedEnabled() && isLoopbackBind() && getAuthConfig().enabled) startListeners();
}

/** Test helper: close listeners and go back to the real network functions. */
export function resetLanAccessForTests(): void {
  stopListeners();
  state.fetch = null;
  state.listen = defaultListen;
  state.getAddresses = detectLanIpv4Addresses;
  state.errors = [];
}

/** IPs currently serving the app, so the Host-header check accepts http://<that ip>:port. */
export function getLanListeningIps(): string[] {
  return [...state.servers.keys()];
}

export function getLanStatus(): LanStatus {
  const listening = new Set(state.servers.keys());
  const ips = new Set([...state.getAddresses(), ...listening]);
  return {
    enabled: readSavedEnabled(),
    active: listening.size > 0,
    available: isLoopbackBind(),
    bindHost: config.host,
    port: config.port,
    authEnabled: getAuthConfig().enabled,
    addresses: [...ips].map((ip) => ({ ip, url: `http://${ip}:${config.port}`, listening: listening.has(ip) })),
    errors: [...state.errors],
  };
}

export function setLanAccessEnabled(enabled: boolean): LanStatus {
  if (enabled) {
    if (!isLoopbackBind()) {
      throw new Error(`서버가 이미 ${config.host}로 열려 있어서 이 설정은 필요 없어요.`);
    }
    if (!getAuthConfig().enabled) {
      throw new Error("같은 와이파이 접속을 켜려면 '간단 로그인 잠금'을 먼저 켜 주세요.");
    }
    if (!state.fetch) {
      throw new Error("서버가 아직 준비되지 않았어요. 잠시 후 다시 시도해 주세요.");
    }
    if (state.getAddresses().length === 0) {
      throw new Error("이 PC의 와이파이/랜 주소를 찾지 못했어요. 인터넷 연결을 확인해 주세요.");
    }
    saveEnabled(true);
    startListeners();
  } else {
    saveEnabled(false);
    stopListeners();
    state.errors = [];
  }
  return getLanStatus();
}
