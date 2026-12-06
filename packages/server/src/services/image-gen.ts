import { unzipSync } from "fflate";
import {
  imageGenConfigSchema,
  type ImageGenConfig,
  type ImageGenPublicConfig,
  type ImageProviderKind,
} from "@spoon/shared";
import { decryptSecret, encryptSecret, maskSecret } from "../core/crypto.js";
import { getDb, nowIso } from "../core/db.js";
import { pushServerLog } from "../core/logger.js";
import { getAppSettings } from "../core/settings.js";
import { recordLedger } from "./memory.js";
import { resolveModelConfig, streamCompletion } from "./providers.js";
import { saveAssetBuffer } from "./transfer.js";

const CONFIG_KEY = "image_gen_config";
const KEYS_KEY = "image_gen_keys_enc";

interface StoredEncryptedKeys {
  pixai?: string;
  novelai?: string;
  nanogpt?: string;
}

function readRawSetting(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

function writeRawSetting(key: string, value: string): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
    .run(key, value, nowIso());
}

function readEncryptedKeys(): StoredEncryptedKeys {
  const raw = readRawSetting(KEYS_KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as StoredEncryptedKeys;
  } catch {
    return {};
  }
}

function getProviderApiKey(provider: ImageProviderKind): string {
  const enc = readEncryptedKeys()[provider];
  if (!enc) return "";
  return decryptSecret(enc).trim();
}

export function getImageGenConfig(): ImageGenConfig {
  const raw = readRawSetting(CONFIG_KEY);
  if (!raw) return imageGenConfigSchema.parse({});
  try {
    return imageGenConfigSchema.parse(JSON.parse(raw));
  } catch {
    return imageGenConfigSchema.parse({});
  }
}

export function getImageGenPublicConfig(): ImageGenPublicConfig {
  const cfg = getImageGenConfig();
  const encKeys = readEncryptedKeys();
  const summarize = (p: ImageProviderKind) => {
    const enc = encKeys[p];
    if (!enc) return { hasKey: false, preview: "" };
    const plain = decryptSecret(enc).trim();
    return { hasKey: plain.length > 0, preview: plain ? maskSecret(plain) : "" };
  };
  return {
    ...cfg,
    keys: {
      pixai: summarize("pixai"),
      novelai: summarize("novelai"),
      nanogpt: summarize("nanogpt"),
    },
  };
}

export function wipeAllImageGenKeys(): number {
  const cur = readEncryptedKeys();
  const count = Object.values(cur).filter(Boolean).length;
  writeRawSetting(KEYS_KEY, JSON.stringify({}));
  return count;
}

export function getImageGenKeyCount(): number {
  const cur = readEncryptedKeys();
  return (["pixai", "novelai", "nanogpt"] as const).filter((k) => Boolean(cur[k] && decryptSecret(cur[k]!).trim())).length;
}

export function saveImageGenConfig(input: {
  config?: Partial<ImageGenConfig>;
  apiKeys?: Partial<Record<ImageProviderKind, string>>;
}): ImageGenPublicConfig {
  const cur = getImageGenConfig();
  const merged = imageGenConfigSchema.parse({
    ...cur,
    ...(input.config ?? {}),
    pixai: { ...cur.pixai, ...(input.config?.pixai ?? {}) },
    novelai: { ...cur.novelai, ...(input.config?.novelai ?? {}) },
    nanogpt: { ...cur.nanogpt, ...(input.config?.nanogpt ?? {}) },
  });
  writeRawSetting(CONFIG_KEY, JSON.stringify(merged));

  if (input.apiKeys) {
    const encKeys = readEncryptedKeys();
    for (const p of ["pixai", "novelai", "nanogpt"] as const) {
      const val = input.apiKeys[p];
      if (val === undefined) continue;
      if (val === "") {
        delete encKeys[p];
      } else {
        encKeys[p] = encryptSecret(val.trim());
      }
    }
    writeRawSetting(KEYS_KEY, JSON.stringify(encKeys));
  }
  return getImageGenPublicConfig();
}

export function extractPixaiModelVersionId(input: string): string {
  const trimmed = input.trim();
  // Match URLs like https://pixai.art/model/1234-name/2024383379556065549
  const urlMatch = trimmed.match(/pixai\.art\/model\/[^/\s]+\/(\d{10,})/i);
  if (urlMatch) return urlMatch[1];
  const digits = trimmed.match(/(\d{10,})/);
  return digits ? digits[1] : trimmed;
}

export interface PixaiMarketModel {
  id: string;
  modelVersionId: string;
  title: string;
  type: string;
  thumbnailUrl: string | null;
}

export async function searchPixaiModels(query: string, kind: "model" | "lora" = "model"): Promise<PixaiMarketModel[]> {
  const apiKey = getProviderApiKey("pixai");
  if (!apiKey) throw new Error("먼저 PixAI API 키를 입력하고 저장해 주세요.");

  const url = new URL("https://api.pixai.art/v2/generation-model/search");
  if (query.trim()) url.searchParams.set("q", query.trim());
  url.searchParams.set("type", kind === "lora" ? "LORA" : "CHECKPOINT");
  url.searchParams.set("limit", "12");

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    pushServerLog("warn", "image-gen", `PixAI 모델 검색 실패 (${res.status})`, txt.slice(0, 400));
    throw new Error(`PixAI 모델 검색 실패 (${res.status})`);
  }
  const data = (await res.json()) as Record<string, unknown>;
  const list = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.data)
      ? data.data
      : Array.isArray(data.models)
        ? data.models
        : [];
  return (list as Array<Record<string, unknown>>)
    .map((m) => {
      const versionObj = (m.latestVersion || m.defaultVersion || m.version) as Record<string, unknown> | undefined;
      const versionId = String(m.modelVersionId || versionObj?.id || m.id || "");
      const media = (m.media || versionObj?.media) as Record<string, unknown> | undefined;
      const thumb =
        typeof m.thumbnailUrl === "string"
          ? m.thumbnailUrl
          : typeof media?.url === "string"
            ? media.url
            : Array.isArray(media?.urls) && typeof media.urls[0] === "string"
              ? String(media.urls[0])
              : null;
      return {
        id: String(m.id || versionId),
        modelVersionId: versionId,
        title: String(m.title || m.name || versionId),
        type: String(m.type || kind),
        thumbnailUrl: thumb,
      };
    })
    .filter((x) => x.modelVersionId);
}

/** Who is in the room and how they look, for drawing. Looks come from the 외형 fields. */
export function roomLooks(chatId: string): {
  charName: string;
  charLooks: string;
  charDescription: string;
  userName: string;
  userLooks: string;
} | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT ch.name, ch.description, ch.appearance, c.persona_id
       FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?`
    )
    .get(chatId) as { name: string; description: string; appearance: string; persona_id: string | null } | undefined;
  if (!row) return null;
  const persona = (
    row.persona_id
      ? db.prepare("SELECT name, appearance FROM personas WHERE id = ?").get(row.persona_id)
      : db.prepare("SELECT name, appearance FROM personas WHERE is_default = 1 LIMIT 1").get()
  ) as { name: string; appearance: string } | undefined;
  return {
    charName: String(row.name || ""),
    charLooks: String(row.appearance || "").trim(),
    charDescription: String(row.description || ""),
    userName: String(persona?.name || "유저"),
    userLooks: String(persona?.appearance || "").trim(),
  };
}

const SELFIE_TAGS = "selfie, holding smartphone, looking at viewer, upper body, phone camera photo, natural lighting";
const hasKorean = (t: string) => /[가-힣]/.test(t);

/**
 * The English prompt for one picture. The character's 외형 always goes in: written as English tags it
 * is put in word for word; written in Korean it is translated with the scene. The persona's 외형 is
 * offered to the scene writer, who uses it only when the user is in the picture. A selfie is the
 * character alone, taking a photo of themselves for the chat.
 */
async function buildIllustrationPrompt(rawPrompt: string, chatId?: string, kind: "scene" | "selfie" = "scene"): Promise<string> {
  const cfg = getImageGenConfig();
  const trimmed = rawPrompt.trim();
  const looks = chatId ? roomLooks(chatId) : null;
  const literalLooks = looks && looks.charLooks && !hasKorean(looks.charLooks) ? looks.charLooks : "";
  const join = (...parts: string[]) => parts.map((x) => x.trim().replace(/^,|,$/g, "")).filter(Boolean).join(", ");

  if (!cfg.autoTranslatePrompt || (!looks && !hasKorean(trimmed) && trimmed.length > 0)) {
    // No translating: the words go as they are, with the looks first.
    return join(looks?.charLooks ?? "", kind === "selfie" ? SELFIE_TAGS : "", trimmed);
  }

  let contextText = trimmed;
  if (chatId && looks) {
    const db = getDb();
    const lastMsgs = db
      .prepare(
        `SELECT m.sender_name, s.content FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
         WHERE m.chat_id = ? AND m.hidden = 0 AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%') ORDER BY m.seq DESC LIMIT 3`
      )
      .all(chatId) as Array<{ sender_name: string; content: string }>;
    const sceneSnippet = lastMsgs
      .reverse()
      .map((m) => `${m.sender_name}: ${m.content.replace(/<[^>]+>/g, " ").slice(0, 350)}`)
      .join("\n");
    const charLine = literalLooks
      ? `${looks.charName}의 외형은 따로 넣으니 머리·눈·체형은 다시 쓰지 마세요.`
      : looks.charLooks
        ? `${looks.charName} 외형(그대로 반영): ${looks.charLooks}`
        : `${looks.charName} 외모 참고(설정에서): ${looks.charDescription.slice(0, 350)}`;
    const userLine =
      kind === "scene" && looks.userLooks ? `\n${looks.userName} 외형(이 사람이 그림에 나올 때만 반영): ${looks.userLooks}` : "";
    const ask =
      kind === "selfie"
        ? `\n그릴 것: ${looks.charName}이(가) 지금 대화 중인 상대에게 보내려고 스마트폰으로 직접 찍은 셀카. ${looks.charName} 혼자, 지금 대화 속 장소·시간·옷차림·기분을 반영.`
        : "";
    contextText = `${charLine}${userLine}\n최근 장면:\n${sceneSnippet}${ask}${trimmed ? `\n사용자 추가 요청: ${trimmed}` : ""}`;
  }

  const model = resolveModelConfig(getAppSettings().memoryModelConfigId || null, true);
  if (model.provider === "demo") {
    return join(looks?.charLooks && !hasKorean(looks.charLooks) ? looks.charLooks : "", kind === "selfie" ? SELFIE_TAGS : "", trimmed) ||
      "1person, cinematic anime scene, soft atmospheric lighting, detailed background";
  }

  try {
    const res = await streamCompletion({
      model,
      messages: [
        {
          role: "system",
          content:
            "Convert the given Korean roleplay scene or request into a clean comma-separated English anime illustration prompt (Danbooru/visual tags: subject appearance, outfit, pose, expression, lighting, setting, camera framing). Keep every given appearance detail. Output ONLY the English prompt tags in 1 line, no explanation." +
            (kind === "selfie" ? " It is a selfie: the character alone, holding a smartphone, looking at the viewer." : ""),
        },
        { role: "user", content: contextText },
      ],
      temperature: 0.4,
      maxTokens: 260,
    });
    recordLedger({
      chatId: chatId ?? null,
      purpose: "image_prompt",
      modelName: res.modelName,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      reasoningTokens: res.reasoningTokens,
      costUsd: res.costUsd,
    });
    const scene = res.content.replace(/\r?\n/g, ", ").trim() || trimmed;
    return join(literalLooks, kind === "selfie" ? SELFIE_TAGS : "", scene);
  } catch (e) {
    pushServerLog("warn", "image-gen", `프롬프트 자동 번역 실패, 원문 사용: ${e instanceof Error ? e.message : String(e)}`);
    return join(literalLooks, kind === "selfie" ? SELFIE_TAGS : "", trimmed) || "anime illustration, cinematic scene";
  }
}

async function generateWithPixai(prompt: string, cfg: ImageGenConfig["pixai"], aspectOverride?: string): Promise<Buffer> {
  const apiKey = getProviderApiKey("pixai");
  if (!apiKey) throw new Error("PixAI API 키가 설정되지 않았습니다. 설정 → 이미지 생성에서 입력해 주세요.");

  const modelVersionId = extractPixaiModelVersionId(cfg.modelVersionId);
  if (!modelVersionId) throw new Error("PixAI 모델 버전 ID를 입력해 주세요.");

  const fullPrompt = [cfg.qualityPrefix.trim(), prompt.trim()].filter(Boolean).join(", ");
  const payload: Record<string, unknown> = {
    modelVersionId,
    prompt: fullPrompt,
    aspectRatio: aspectOverride || cfg.aspectRatio || "2:3",
  };
  if (cfg.negativePrompt.trim()) payload.negativePrompt = cfg.negativePrompt.trim();
  if (cfg.samplingSteps > 0) payload.samplingSteps = cfg.samplingSteps;
  if (cfg.cfgScale > 0) payload.cfgScale = cfg.cfgScale;
  if (cfg.samplingMethod && cfg.samplingMethod !== "auto") payload.samplingMethod = cfg.samplingMethod;

  const activeLoras = cfg.loras
    .filter((l) => l.enabled && l.modelVersionId.trim())
    .map((l) => ({
      modelVersionId: extractPixaiModelVersionId(l.modelVersionId),
      weight: l.weight,
    }));
  if (activeLoras.length > 0) payload.loras = activeLoras;

  const createRes = await fetch("https://api.pixai.art/v2/image/create", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!createRes.ok) {
    const errTxt = await createRes.text().catch(() => "");
    pushServerLog("error", "image-gen", `PixAI 생성 요청 실패 (${createRes.status})`, errTxt.slice(0, 600));
    throw new Error(`PixAI 요청 실패 (${createRes.status}): ${errTxt.slice(0, 180)}`);
  }
  const created = (await createRes.json()) as Record<string, unknown>;
  const taskId = String(created.taskId || created.id || (created.data as Record<string, unknown> | undefined)?.id || "");
  if (!taskId) {
    throw new Error("PixAI에서 작업 ID(taskId)를 받지 못했습니다.");
  }

  // Poll until completed (up to ~90s)
  for (let attempt = 0; attempt < 45; attempt++) {
    await new Promise((r) => setTimeout(r, 2000));
    const pollRes = await fetch(`https://api.pixai.art/v2/task/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!pollRes.ok) continue;
    const pollData = (await pollRes.json()) as Record<string, unknown>;
    const status = String(pollData.status || "").toLowerCase();
    if (status === "failed" || status === "cancelled" || status === "error") {
      pushServerLog("error", "image-gen", `PixAI 작업 실패 (${taskId})`, JSON.stringify(pollData).slice(0, 500));
      throw new Error(`PixAI 이미지 생성 실패 (${status})`);
    }
    if (status === "completed" || status === "succeeded") {
      const outputs = (pollData.outputs || pollData.result || {}) as Record<string, unknown>;
      const urls = Array.isArray(outputs.mediaUrls)
        ? outputs.mediaUrls
        : Array.isArray(outputs.images)
          ? outputs.images
          : [];
      const firstUrl = typeof urls[0] === "string" ? urls[0] : typeof (urls[0] as Record<string, unknown> | undefined)?.url === "string" ? String((urls[0] as Record<string, unknown>).url) : "";
      if (!firstUrl) throw new Error("PixAI 완료 응답에 이미지 URL이 없습니다.");
      const imgRes = await fetch(firstUrl);
      if (!imgRes.ok) throw new Error("PixAI 결과 이미지 다운로드 실패");
      return Buffer.from(await imgRes.arrayBuffer());
    }
  }
  throw new Error("PixAI 이미지 생성 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.");
}

/** The JSON body for NovelAI's generate-image endpoint (kept separate so it can be tested offline). */
export function buildNovelaiRequestBody(
  prompt: string,
  cfg: ImageGenConfig["novelai"],
  seed = Math.floor(Math.random() * 2147483647)
): Record<string, unknown> {
  const fullPrompt = [cfg.qualityPrefix.trim(), prompt.trim()].filter(Boolean).join(", ");
  const neg = cfg.negativePrompt.trim();
  // V4, V4.5 and V5 all take the structured v4_prompt; V5 answers 500 without it.
  const isV4 = /nai-diffusion-(?:[4-9]|\d{2,})/.test(cfg.model || "nai-diffusion-4-5-full");

  const parameters: Record<string, unknown> = {
    params_version: 3,
    width: cfg.width,
    height: cfg.height,
    scale: cfg.scale,
    sampler: cfg.sampler || "k_euler_ancestral",
    steps: cfg.steps,
    seed,
    n_samples: 1,
    ucPreset: 0,
    qualityToggle: true,
    noise_schedule: cfg.noiseSchedule || "karras",
    negative_prompt: neg,
  };
  if (isV4) {
    parameters.prompt = fullPrompt;
    parameters.v4_prompt = {
      caption: { base_caption: fullPrompt, char_captions: [] },
      use_coords: false,
      use_order: true,
    };
    parameters.v4_negative_prompt = {
      caption: { base_caption: neg, char_captions: [] },
      use_coords: false,
      use_order: false,
      legacy_uc: false,
    };
  }

  return {
    input: fullPrompt,
    model: cfg.model || "nai-diffusion-4-5-full",
    action: "generate",
    parameters,
  };
}

async function generateWithNovelai(prompt: string, cfg: ImageGenConfig["novelai"]): Promise<Buffer> {
  const apiKey = getProviderApiKey("novelai");
  if (!apiKey) throw new Error("NovelAI API 토큰이 설정되지 않았습니다. 설정 → 이미지 생성에서 입력해 주세요.");

  const res = await fetch("https://image.novelai.net/ai/generate-image", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildNovelaiRequestBody(prompt, cfg)),
  });
  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    pushServerLog("error", "image-gen", `NovelAI 요청 실패 (${res.status})`, errTxt.slice(0, 500));
    throw new Error(`NovelAI 요청 실패 (${res.status}): ${errTxt.slice(0, 180)}`);
  }

  const rawBuf = Buffer.from(await res.arrayBuffer());
  // NovelAI returns a ZIP archive containing image_0.png
  if (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b) {
    const files = unzipSync(new Uint8Array(rawBuf));
    const pngName = Object.keys(files).find((k) => /\.(png|webp|jpg|jpeg)$/i.test(k)) ?? Object.keys(files)[0];
    if (!pngName) throw new Error("NovelAI ZIP 응답에서 이미지를 찾지 못했습니다.");
    return Buffer.from(files[pngName]);
  }
  return rawBuf;
}

async function generateWithNanogpt(prompt: string, cfg: ImageGenConfig["nanogpt"]): Promise<Buffer> {
  const apiKey = getProviderApiKey("nanogpt");
  if (!apiKey) throw new Error("NanoGPT API 키가 설정되지 않았습니다. 설정 → 이미지 생성에서 입력해 주세요.");

  const fullPrompt = [cfg.qualityPrefix.trim(), prompt.trim()].filter(Boolean).join(", ");
  const payload: Record<string, unknown> = {
    model: cfg.model || "flux-pro",
    prompt: fullPrompt,
    n: 1,
    size: cfg.size || "1024x1024",
    response_format: "b64_json",
  };
  if (cfg.negativePrompt.trim()) payload.negative_prompt = cfg.negativePrompt.trim();

  const res = await fetch("https://api.nano-gpt.com/api/v1/images/generations", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    pushServerLog("error", "image-gen", `NanoGPT 이미지 요청 실패 (${res.status})`, errTxt.slice(0, 500));
    throw new Error(`NanoGPT 요청 실패 (${res.status}): ${errTxt.slice(0, 180)}`);
  }

  const data = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const first = data.data?.[0];
  if (first?.b64_json) {
    return Buffer.from(first.b64_json, "base64");
  }
  if (first?.url) {
    const dl = await fetch(first.url);
    if (!dl.ok) throw new Error("NanoGPT 결과 이미지 다운로드 실패");
    return Buffer.from(await dl.arrayBuffer());
  }
  throw new Error("NanoGPT 응답에 이미지 데이터가 없습니다.");
}

export async function generateSceneImage(opts: {
  prompt: string;
  provider?: ImageProviderKind;
  chatId?: string;
  aspectRatio?: string;
  /** "selfie": the character alone, a phone photo of themselves for a talk room. */
  kind?: "scene" | "selfie";
}): Promise<{ url: string; promptUsed: string; provider: ImageProviderKind }> {
  const cfg = getImageGenConfig();
  const provider = opts.provider ?? cfg.activeProvider;
  const promptUsed = await buildIllustrationPrompt(opts.prompt, opts.chatId, opts.kind ?? "scene");

  let buf: Buffer;
  if (provider === "pixai") {
    buf = await generateWithPixai(promptUsed, cfg.pixai, opts.aspectRatio);
  } else if (provider === "novelai") {
    buf = await generateWithNovelai(promptUsed, cfg.novelai);
  } else {
    buf = await generateWithNanogpt(promptUsed, cfg.nanogpt);
  }

  const url = saveAssetBuffer(buf, "png");
  pushServerLog("info", "image-gen", `삽화 생성 완료 (${provider}) -> ${url}`);
  return { url, promptUsed, provider };
}
