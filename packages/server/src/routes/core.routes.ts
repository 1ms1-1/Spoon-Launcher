import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  appSettingsSchema,
  connectionCreateSchema,
  getProviderPreset,
  modelConfigSchema,
  PROVIDER_PRESETS,
  type ProviderKind,
} from "@spoon/shared";
import {
  checkLoginRateLimit,
  clearLoginFailures,
  clearSession,
  createSession,
  getActiveSessionCount,
  getAuthConfig,
  getClientIpKey,
  invalidateAllSessions,
  isAuthenticated,
  MIN_PASSWORD_LENGTH,
  recordLoginFailure,
  saveAuthConfig,
  verifyLogin,
} from "../core/auth.js";
import { config } from "../core/config.js";
import {
  clearRuntimeSecretRegistry,
  decryptSecret,
  encryptSecret,
  getMasterKeyMode,
  maskSecret,
  scrubSecretsInText,
} from "../core/crypto.js";
import { getDb, nowIso } from "../core/db.js";
import { getLanStatus, setLanAccessEnabled } from "../core/lan.js";
import { insertIllustrationMessage } from "../services/auto-illustration.js";
import { subscribeEvents } from "../core/events.js";
import { clearServerLogs, getServerLogs, getServerUptimeSec, pushServerLog } from "../core/logger.js";
import { extractHostnameSafe, isRemoteAccessLocked, validateProviderBaseUrl } from "../core/security.js";
import { getAppSettings, patchAppSettings } from "../core/settings.js";
import { fetchProviderModels, testProviderConnection } from "../services/providers.js";
import { refreshPriceCatalog, resolveModelPrice } from "../services/pricing-catalog.js";
import {
  generateSceneImage,
  getImageGenKeyCount,
  getImageGenPublicConfig,
  saveImageGenConfig,
  searchPixaiModels,
  wipeAllImageGenKeys,
} from "../services/image-gen.js";
import { saveAssetBuffer } from "../services/transfer.js";

export const coreRoutes = new Hono();

/** When this server process started. The launcher compares it with the code on disk to spot an outdated server. */
const STARTED_AT = new Date().toISOString();

coreRoutes.get("/health", (c) => c.json({ ok: true, app: "spoon-launcher", version: "0.1.0-beta.1", startedAt: STARTED_AT }));

// Server diagnostic logs (for troubleshooting & copy-to-AI)
coreRoutes.get("/logs", (c) => {
  return c.json({
    ok: true,
    data: {
      logs: getServerLogs(),
      serverInfo: {
        nodeVersion: process.version,
        platform: process.platform,
        uptimeSec: getServerUptimeSec(),
        port: config.port,
      },
    },
  });
});

coreRoutes.delete("/logs", (c) => {
  clearServerLogs();
  return c.json({ ok: true });
});

// Image Generation Config & Generator (PixAI / NovelAI / NanoGPT)
coreRoutes.get("/image-gen/config", (c) => {
  return c.json({ ok: true, data: getImageGenPublicConfig() });
});

coreRoutes.put("/image-gen/config", async (c) => {
  const body = await c.req.json();
  const updated = saveImageGenConfig({
    config: body.config,
    apiKeys: body.apiKeys,
  });
  return c.json({ ok: true, data: updated });
});

coreRoutes.get("/image-gen/pixai/search", async (c) => {
  const q = c.req.query("q") || "";
  const kind = c.req.query("type") === "lora" ? "lora" : "model";
  try {
    const items = await searchPixaiModels(q, kind);
    return c.json({ ok: true, data: items });
  } catch (e) {
    return c.json({ ok: false, error: e instanceof Error ? e.message : "PixAI 모델 검색 실패" }, 400);
  }
});

coreRoutes.post("/image-gen/generate", async (c) => {
  const body = await c.req.json();
  const prompt = String(body.prompt || "").trim();
  const chatId = body.chatId ? String(body.chatId) : undefined;
  if (!prompt && !chatId) {
    return c.json({ ok: false, error: "그릴 장면이나 프롬프트를 입력해 주세요." }, 400);
  }
  try {
    const res = await generateSceneImage({
      prompt,
      provider: body.provider,
      chatId,
      aspectRatio: body.aspectRatio ? String(body.aspectRatio) : undefined,
    });
    // Optional: append illustration directly into the chat room if requested
    if (chatId && body.appendToChat && insertIllustrationMessage(chatId, res.url, res.provider)) {
      const now = nowIso();
      getDb()
        .prepare("UPDATE chats SET message_count = message_count + 1, last_message_preview = ?, last_message_at = ?, updated_at = ? WHERE id = ?")
        .run("[장면 삽화]", now, now, chatId);
    }
    return c.json({ ok: true, data: res });
  } catch (e) {
    return c.json({ ok: false, error: e instanceof Error ? e.message : "이미지 생성 실패" }, 500);
  }
});

// 셀카받기 (talk rooms only): the character sends a phone photo of themselves, drawn from the 외형 tab and the chat.
coreRoutes.post("/chats/:id/selfie", async (c) => {
  const chatId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { prompt?: unknown };
  const db = getDb();
  const chat = db.prepare("SELECT mode FROM chats WHERE id = ?").get(chatId) as { mode: string } | undefined;
  if (!chat) return c.json({ ok: false, error: "대화방을 찾을 수 없어요." }, 404);
  if (chat.mode !== "talk") return c.json({ ok: false, error: "셀카는 톡방에서만 받을 수 있어요." }, 400);
  try {
    const res = await generateSceneImage({
      prompt: String(body.prompt ?? "").slice(0, 300),
      chatId,
      kind: "selfie",
    });
    const messageId = insertIllustrationMessage(chatId, res.url, res.provider, undefined, "셀카");
    if (messageId) {
      const now = nowIso();
      db.prepare(
        "UPDATE chats SET message_count = message_count + 1, last_message_preview = ?, last_message_at = ?, updated_at = ? WHERE id = ?"
      ).run("[셀카]", now, now, chatId);
    }
    return c.json({ ok: true, data: { ...res, messageId } });
  } catch (e) {
    return c.json({ ok: false, error: e instanceof Error ? e.message : "셀카를 만들지 못했어요" }, 500);
  }
});

// Auth (simple optional login)
coreRoutes.get("/auth/status", (c) => {
  if (isRemoteAccessLocked(c)) {
    // Opened from another device while login is off: show the "set a password first" screen.
    return c.json({
      ok: true,
      data: { authenticated: false, authEnabled: false, username: null, setupRequired: true },
    });
  }
  const s = isAuthenticated(c);
  return c.json({ ok: true, data: { ...s, setupRequired: false } });
});

coreRoutes.post("/auth/login", async (c) => {
  const ipKey = getClientIpKey(c);
  const limit = checkLoginRateLimit(ipKey);
  if (!limit.allowed) {
    return c.json(
      { ok: false, error: `로그인 시도가 너무 많아요. 약 ${Math.ceil(limit.retryAfterSec / 60)}분 후 다시 시도해 주세요.` },
      429
    );
  }
  const body = await c.req.json().catch(() => ({}));
  const username = String(body.username || "");
  const password = String(body.password || "");
  if (!verifyLogin(username, password)) {
    recordLoginFailure(ipKey);
    return c.json({ ok: false, error: "아이디 또는 비밀번호가 맞지 않아요." }, 401);
  }
  clearLoginFailures(ipKey);
  createSession(c, username || getAuthConfig().username);
  return c.json({ ok: true, data: { authenticated: true } });
});

coreRoutes.post("/auth/logout", (c) => {
  clearSession(c);
  return c.json({ ok: true });
});

coreRoutes.post("/auth/logout-all", (c) => {
  const cleared = invalidateAllSessions();
  clearSession(c);
  pushServerLog("info", "security", `모든 기기 세션(${cleared}개)을 로그아웃 처리했습니다.`);
  return c.json({ ok: true, data: { cleared } });
});

coreRoutes.get("/security/status", (c) => {
  const db = getDb();
  const chatRows = db.prepare("SELECT api_key_enc FROM connections").all() as Array<{ api_key_enc: string }>;
  const encryptedChatKeysCount = chatRows.filter((r) => Boolean(r.api_key_enc && decryptSecret(r.api_key_enc).trim())).length;
  const encryptedImageKeysCount = getImageGenKeyCount();
  const authCfg = getAuthConfig();
  return c.json({
    ok: true,
    data: {
      masterKeyMode: getMasterKeyMode(),
      encryptionAlgorithm: "AES-256-GCM",
      encryptedChatKeysCount,
      encryptedImageKeysCount,
      authEnabled: authCfg.enabled,
      activeSessionCount: getActiveSessionCount(),
      bindHost: config.host,
      isLocalOnly: config.host === "127.0.0.1" || config.host === "localhost",
      lanAccessActive: getLanStatus().active,
      secretScrubbing: true,
      hostOriginGuard: true,
      baseUrlKeyReset: true,
      sessionTokenHashed: true,
    },
  });
});

coreRoutes.post("/security/wipe-keys", (c) => {
  const db = getDb();
  const chatRes = db.prepare("UPDATE connections SET api_key_enc = '', updated_at = ? WHERE api_key_enc != ''").run(nowIso());
  const imgCleared = wipeAllImageGenKeys();
  clearRuntimeSecretRegistry();
  pushServerLog(
    "warn",
    "security",
    `긴급 키 폐기 실행: 채팅 API 키 ${Number(chatRes.changes ?? 0)}개, 이미지 API 키 ${imgCleared}개를 즉시 삭제했습니다.`
  );
  return c.json({
    ok: true,
    data: {
      chatCleared: Number(chatRes.changes ?? 0),
      imageCleared: imgCleared,
    },
  });
});

coreRoutes.put("/auth/config", async (c) => {
  const body = await c.req.json();
  const enabled = Boolean(body.enabled);
  const username = String(body.username || "admin");
  const password = String(body.password || "");
  if (enabled && !password && !getAuthConfig().passwordHash) {
    return c.json({ ok: false, error: "로그인 잠금을 켜려면 비밀번호를 입력해 주세요." }, 400);
  }
  if (password && password.length < MIN_PASSWORD_LENGTH) {
    return c.json({ ok: false, error: `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상으로 정해 주세요.` }, 400);
  }
  saveAuthConfig(username, password, enabled);
  if (enabled) {
    createSession(c, username);
  } else if (getLanStatus().enabled) {
    // Never leave Wi-Fi access open without a password.
    setLanAccessEnabled(false);
  }
  return c.json({ ok: true, data: { enabled, username } });
});

// "같은 와이파이에서 접속" (phone / tablet on the same network)
coreRoutes.get("/network/lan", (c) => c.json({ ok: true, data: getLanStatus() }));

coreRoutes.put("/network/lan", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  try {
    setLanAccessEnabled(Boolean(body.enabled));
  } catch (e) {
    return c.json({ ok: false, error: e instanceof Error ? e.message : "같은 와이파이 접속 설정 실패" }, 400);
  }
  // Listen errors (port in use, firewall, ...) arrive a moment later; wait so the reply includes them.
  if (body.enabled) await new Promise((r) => setTimeout(r, 300));
  return c.json({ ok: true, data: getLanStatus() });
});

// App settings
coreRoutes.get("/settings", (c) => c.json({ ok: true, data: getAppSettings() }));

coreRoutes.patch("/settings", async (c) => {
  const body = await c.req.json();
  const partial = appSettingsSchema.partial().parse(body);
  return c.json({ ok: true, data: patchAppSettings(partial) });
});

// Realtime SSE event stream (proactive messages, memory cards)
coreRoutes.get("/events", (c) => {
  return streamSSE(c, async (stream) => {
    await stream.writeSSE({ event: "connected", data: JSON.stringify({ ok: true }) });
    const unsub = subscribeEvents((ev) => {
      void stream.writeSSE({ event: ev.type, data: JSON.stringify(ev) });
    });
    const ping = setInterval(() => {
      void stream.writeSSE({ event: "ping", data: "{}" });
    }, 25000);
    stream.onAbort(() => {
      clearInterval(ping);
      unsub();
    });
    // Keep stream open until aborted
    await new Promise<void>((resolve) => {
      stream.onAbort(() => resolve());
    });
  });
});

// Provider presets & Connections
coreRoutes.get("/connections/presets", (c) => c.json({ ok: true, data: PROVIDER_PRESETS }));

coreRoutes.get("/connections", (c) => {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM connections ORDER BY created_at ASC").all() as Array<Record<string, unknown>>;
  const data = rows.map((r) => {
    const plain = decryptSecret(String(r.api_key_enc || ""));
    return {
      id: String(r.id),
      name: String(r.name),
      provider: String(r.provider) as ProviderKind,
      baseUrl: String(r.base_url || ""),
      hasApiKey: Boolean(plain),
      keyPreview: maskSecret(plain),
      enabled: Boolean(r.enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });
  return c.json({ ok: true, data });
});

coreRoutes.post("/connections/test", async (c) => {
  const body = await c.req.json();
  let apiKey = String(body.apiKey || "").trim();
  let provider = String(body.provider || "demo") as ProviderKind;
  let baseUrl = String(body.baseUrl || "").trim();

  if (!apiKey && body.connectionId) {
    // Security: when reusing a stored API key, NEVER allow caller to swap target baseUrl/provider!
    const row = getDb()
      .prepare("SELECT provider, base_url, api_key_enc FROM connections WHERE id = ?")
      .get(String(body.connectionId)) as { provider: string; base_url: string; api_key_enc: string } | undefined;
    if (!row) return c.json({ ok: false, error: "연결을 찾을 수 없습니다." }, 404);
    const storedHost = extractHostnameSafe(row.base_url);
    const reqHost = baseUrl ? extractHostnameSafe(baseUrl) : storedHost;
    if (baseUrl && storedHost && reqHost !== storedHost) {
      return c.json(
        {
          ok: false,
          error: "보안상 저장된 API 키는 등록된 주소(호스트)로만 테스트할 수 있습니다. 주소를 바꿨다면 API 키를 다시 입력해 주세요.",
        },
        403
      );
    }
    provider = row.provider as ProviderKind;
    baseUrl = row.base_url;
    apiKey = decryptSecret(row.api_key_enc);
  } else {
    const check = validateProviderBaseUrl(baseUrl);
    if (!check.ok) return c.json({ ok: false, error: check.error }, 400);
    baseUrl = check.normalized;
  }

  const result = await testProviderConnection(provider, baseUrl, apiKey);
  const safeMsg = scrubSecretsInText(result.message);
  return c.json({
    ok: result.ok,
    data: { ...result, message: safeMsg },
    error: result.ok ? undefined : safeMsg,
  });
});

coreRoutes.post("/connections", async (c) => {
  const parsed = connectionCreateSchema.parse(await c.req.json());
  const db = getDb();
  const id = crypto.randomUUID();
  const now = nowIso();
  const preset = getProviderPreset(parsed.provider);
  const rawUrl = parsed.baseUrl.trim() || preset.defaultBaseUrl;
  const urlCheck = validateProviderBaseUrl(rawUrl);
  if (!urlCheck.ok) return c.json({ ok: false, error: urlCheck.error }, 400);
  const baseUrl = urlCheck.normalized;

  db.prepare(
    "INSERT INTO connections (id, name, provider, base_url, api_key_enc, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(id, parsed.name, parsed.provider, baseUrl, encryptSecret(parsed.apiKey.trim()), parsed.enabled ? 1 : 0, now, now);

  // Auto-seed default models for this provider so beginner can chat right away
  let firstModelId: string | null = null;
  if (preset.defaultModels.length > 0) {
    const stmt = db.prepare(
      `INSERT INTO model_configs (id, connection_id, model_id, display_name, description, provider, pinned, input_price_per_m, output_price_per_m, context_length, is_default_chat, is_default_memory, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
    );
    for (const m of preset.defaultModels) {
      const mid = crypto.randomUUID();
      if (!firstModelId) firstModelId = mid;
      stmt.run(
        mid,
        id,
        m.modelId,
        m.displayName,
        m.description,
        parsed.provider,
        m.pinned ? 1 : 0,
        m.inputPricePerM,
        m.outputPricePerM,
        m.contextLength,
        now
      );
    }
  } else if (parsed.apiKey.trim()) {
    const fetched = await fetchProviderModels(parsed.provider, baseUrl, parsed.apiKey.trim());
    const stmt = db.prepare(
      `INSERT INTO model_configs (id, connection_id, model_id, display_name, description, provider, pinned, input_price_per_m, output_price_per_m, context_length, is_default_chat, is_default_memory, created_at)
       VALUES (?, ?, ?, ?, '', ?, ?, 0, 0, 128000, 0, 0, ?)`
    );
    for (const m of fetched.slice(0, 15)) {
      const mid = crypto.randomUUID();
      if (!firstModelId) firstModelId = mid;
      stmt.run(mid, id, m.modelId, m.displayName, parsed.provider, firstModelId === mid ? 1 : 0, now);
    }
  }

  // If user just added their first real API connection, promote its first model to default!
  if (parsed.provider !== "demo" && firstModelId) {
    const curDefault = db
      .prepare("SELECT provider FROM model_configs WHERE is_default_chat = 1 LIMIT 1")
      .get() as { provider: string } | undefined;
    if (!curDefault || curDefault.provider === "demo") {
      db.prepare("UPDATE model_configs SET is_default_chat = 0").run();
      db.prepare("UPDATE model_configs SET is_default_chat = 1 WHERE id = ?").run(firstModelId);
      db.prepare("UPDATE chats SET model_config_id = ? WHERE model_config_id = 'model-demo'").run(firstModelId);
    }
  }

  return c.json({ ok: true, data: { id, firstModelId } });
});

coreRoutes.patch("/connections/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb();
  const existing = db.prepare("SELECT * FROM connections WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!existing) return c.json({ ok: false, error: "연결을 찾을 수 없습니다." }, 404);

  const body = await c.req.json();
  const nextName =
    body.name !== undefined ? String(body.name).trim().slice(0, 100) || String(existing.name) : String(existing.name);
  const nextEnabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : Number(existing.enabled ?? 1);
  let nextBaseUrl = String(existing.base_url || "");
  let keyClearedForUrlChange = false;

  if (body.baseUrl !== undefined) {
    const check = validateProviderBaseUrl(String(body.baseUrl));
    if (!check.ok) return c.json({ ok: false, error: check.error }, 400);
    nextBaseUrl = check.normalized;
  }

  const prevHost = extractHostnameSafe(String(existing.base_url || ""));
  const nextHost = extractHostnameSafe(nextBaseUrl);
  const suppliedNewKey = typeof body.apiKey === "string" && body.apiKey.trim().length > 0;

  let nextKeyEnc = String(existing.api_key_enc || "");
  if (suppliedNewKey) {
    nextKeyEnc = encryptSecret(body.apiKey.trim());
  } else if (body.baseUrl !== undefined && prevHost !== nextHost) {
    // SSRF key-exfiltration defense: changing target host automatically wipes stored API key!
    nextKeyEnc = "";
    keyClearedForUrlChange = true;
    pushServerLog(
      "warn",
      "security",
      `연결 "${nextName}"의 Base URL 호스트가 변경(${prevHost || "없음"} -> ${nextHost || "없음"})되어 보안상 기존 API 키를 자동 초기화했습니다.`
    );
  }

  db.prepare("UPDATE connections SET name = ?, base_url = ?, api_key_enc = ?, enabled = ?, updated_at = ? WHERE id = ?").run(
    nextName,
    nextBaseUrl,
    nextKeyEnc,
    nextEnabled,
    nowIso(),
    id
  );
  return c.json({ ok: true, data: { id, keyClearedForUrlChange } });
});

coreRoutes.delete("/connections/:id", (c) => {
  const id = c.req.param("id");
  if (id === "conn-demo") {
    return c.json({ ok: false, error: "기본 연습 모드는 삭제할 수 없어요." }, 400);
  }
  getDb().prepare("DELETE FROM connections WHERE id = ?").run(id);
  return c.json({ ok: true });
});

coreRoutes.post("/connections/:id/sync-models", async (c) => {
  const id = c.req.param("id");
  const db = getDb();
  const conn = db.prepare("SELECT * FROM connections WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!conn) return c.json({ ok: false, error: "연결을 찾을 수 없습니다." }, 404);

  const models = await fetchProviderModels(
    String(conn.provider) as ProviderKind,
    String(conn.base_url || ""),
    decryptSecret(String(conn.api_key_enc || ""))
  );
  const existing = new Set(
    (db.prepare("SELECT model_id FROM model_configs WHERE connection_id = ?").all(id) as Array<{ model_id: string }>).map(
      (r) => r.model_id
    )
  );
  const now = nowIso();
  const stmt = db.prepare(
    `INSERT INTO model_configs (id, connection_id, model_id, display_name, description, provider, pinned, input_price_per_m, output_price_per_m, context_length, is_default_chat, is_default_memory, created_at)
     VALUES (?, ?, ?, ?, '', ?, 0, 0, 0, 128000, 0, 0, ?)`
  );
  let added = 0;
  for (const m of models.slice(0, 40)) {
    if (existing.has(m.modelId)) continue;
    stmt.run(crypto.randomUUID(), id, m.modelId, m.displayName, String(conn.provider), now);
    added++;
  }
  return c.json({ ok: true, data: { added, total: models.length } });
});

// Model configs
coreRoutes.get("/models", (c) => {
  const rows = getDb()
    .prepare(
      `SELECT m.*, c.base_url as conn_base_url FROM model_configs m LEFT JOIN connections c ON c.id = m.connection_id
       ORDER BY m.pinned DESC, m.is_default_chat DESC, m.created_at ASC`
    )
    .all() as Array<Record<string, unknown>>;
  const data = rows.map((r) => {
    const price = resolveModelPrice({
      provider: String(r.provider),
      modelId: String(r.model_id),
      storedInput: Number(r.input_price_per_m || 0),
      storedOutput: Number(r.output_price_per_m || 0),
      baseUrl: r.conn_base_url ? String(r.conn_base_url) : undefined,
    });
    return {
      id: String(r.id),
      connectionId: String(r.connection_id),
      modelId: String(r.model_id),
      displayName: String(r.display_name),
      description: String(r.description || ""),
      provider: String(r.provider),
      pinned: Boolean(r.pinned),
      inputPricePerM: price.inputPricePerM,
      outputPricePerM: price.outputPricePerM,
      priceSource: price.source,
      priceLabel: price.label,
      contextLength: Number(r.context_length || 128000),
      isDefaultChat: Boolean(r.is_default_chat),
      isDefaultMemory: Boolean(r.is_default_memory),
    };
  });
  return c.json({ ok: true, data });
});

coreRoutes.post("/models/refresh-prices", async (c) => {
  const count = await refreshPriceCatalog(true);
  return c.json({ ok: true, data: { count } });
});

coreRoutes.post("/models", async (c) => {
  const m = modelConfigSchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  getDb()
    .prepare(
      `INSERT INTO model_configs (id, connection_id, model_id, display_name, description, provider, pinned, input_price_per_m, output_price_per_m, context_length, is_default_chat, is_default_memory, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
    )
    .run(
      id,
      m.connectionId,
      m.modelId,
      m.displayName,
      m.description,
      m.provider,
      m.pinned ? 1 : 0,
      m.inputPricePerM,
      m.outputPricePerM,
      m.contextLength,
      nowIso()
    );
  return c.json({ ok: true, data: { id } });
});

coreRoutes.patch("/models/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  if (body.pinned !== undefined) {
    db.prepare("UPDATE model_configs SET pinned = ? WHERE id = ?").run(body.pinned ? 1 : 0, id);
  }
  if (body.isDefaultChat) {
    db.prepare("UPDATE model_configs SET is_default_chat = 0").run();
    db.prepare("UPDATE model_configs SET is_default_chat = 1 WHERE id = ?").run(id);
  }
  if (body.isDefaultMemory) {
    db.prepare("UPDATE model_configs SET is_default_memory = 0").run();
    db.prepare("UPDATE model_configs SET is_default_memory = 1 WHERE id = ?").run(id);
  }
  if (body.displayName !== undefined) {
    db.prepare("UPDATE model_configs SET display_name = ? WHERE id = ?").run(String(body.displayName), id);
  }
  if (body.inputPricePerM !== undefined) {
    db.prepare("UPDATE model_configs SET input_price_per_m = ? WHERE id = ?").run(Number(body.inputPricePerM), id);
  }
  if (body.outputPricePerM !== undefined) {
    db.prepare("UPDATE model_configs SET output_price_per_m = ? WHERE id = ?").run(Number(body.outputPricePerM), id);
  }
  return c.json({ ok: true });
});

coreRoutes.delete("/models/:id", (c) => {
  const id = c.req.param("id");
  if (id === "model-demo") return c.json({ ok: false, error: "연습 모델은 삭제할 수 없어요." }, 400);
  getDb().prepare("DELETE FROM model_configs WHERE id = ?").run(id);
  return c.json({ ok: true });
});

// Assets upload & static serve
coreRoutes.post("/assets", async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ ok: false, error: "파일이 없습니다." }, 400);
  const buf = Buffer.from(await file.arrayBuffer());
  const ext = path.extname(file.name).slice(1) || "png";
  const url = saveAssetBuffer(buf, ext);
  return c.json({ ok: true, data: { url } });
});

coreRoutes.get("/assets/:filename", (c) => {
  const filename = path.basename(c.req.param("filename"));
  const filePath = path.join(config.dataDir, "assets", filename);
  if (!fs.existsSync(filePath)) return c.notFound();
  const ext = path.extname(filename).toLowerCase();
  const mime =
    ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".webp"
        ? "image/webp"
        : ext === ".gif"
          ? "image/gif"
          : "image/png";
  return new Response(fs.readFileSync(filePath), {
    headers: { "content-type": mime, "cache-control": "public, max-age=31536000, immutable" },
  });
});
