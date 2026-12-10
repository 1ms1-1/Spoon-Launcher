import fs from "node:fs";
import path from "node:path";
import {
  canSetReasoning,
  estimateCostUsd,
  estimateTokens,
  getProviderPreset,
  reasoningStyle,
  type ChatMode,
  type ProviderKind,
  type ReasoningLevel,
} from "@spoon/shared";
import { config } from "../core/config.js";
import { decryptSecret } from "../core/crypto.js";
import { getDb } from "../core/db.js";
import { pushServerLog } from "../core/logger.js";
import { resolveModelPrice } from "./pricing-catalog.js";

interface LocalInlineImage {
  mimeType: string;
  base64: string;
}

function guessImageMime(filename: string): string | null {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return null;
}

function extractLocalAssetImages(text: string): { cleanText: string; images: LocalInlineImage[] } {
  const images: LocalInlineImage[] = [];
  const seen = new Set<string>();
  const assetsDir = path.join(config.dataDir, "assets");
  const mdRe = /!\[[^\]]*\]\(\/api\/assets\/([^)\s]+)\)/g;

  const cleanText = text
    .replace(mdRe, (full, rawName: string) => {
      const safeName = path.basename(decodeURIComponent(rawName));
      const mime = guessImageMime(safeName);
      if (!mime || seen.has(safeName) || images.length >= 4) return full;
      const fullPath = path.join(assetsDir, safeName);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile() && stat.size <= 6 * 1024 * 1024) {
          seen.add(safeName);
          images.push({ mimeType: mime, base64: fs.readFileSync(fullPath).toString("base64") });
          return "";
        }
      } catch {
        // ignore missing local file
      }
      return full;
    })
    .trim();

  return { cleanText, images };
}

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamCallbacks {
  onDelta: (text: string) => void;
  onThinking?: (text: string) => void;
}

export interface LlmResult {
  content: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  modelName: string;
  /** Reasoning ("thinking") text the model streamed, if any. */
  reasoning?: string;
  /** The reply stopped because it hit the output-token limit, not because the model finished. */
  truncated?: boolean;
}

export interface ResolvedModel {
  modelConfigId: string;
  connectionId: string;
  provider: ProviderKind;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  displayName: string;
  inputPricePerM: number;
  outputPricePerM: number;
  contextLength: number;
}

export function resolveModelConfig(modelConfigId?: string | null, forMemory = false): ResolvedModel {
  const db = getDb();
  let row = modelConfigId
    ? (db
        .prepare(
          `SELECT m.*, c.base_url, c.api_key_enc, c.provider as conn_provider
           FROM model_configs m JOIN connections c ON c.id = m.connection_id
           WHERE m.id = ?`
        )
        .get(modelConfigId) as Record<string, unknown> | undefined)
    : undefined;

  if (!row) {
    const col = forMemory ? "is_default_memory" : "is_default_chat";
    row = db
      .prepare(
        `SELECT m.*, c.base_url, c.api_key_enc, c.provider as conn_provider
         FROM model_configs m JOIN connections c ON c.id = m.connection_id
         WHERE m.${col} = 1 LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;
  }

  if (!row) {
    row = db
      .prepare(
        `SELECT m.*, c.base_url, c.api_key_enc, c.provider as conn_provider
         FROM model_configs m JOIN connections c ON c.id = m.connection_id
         ORDER BY m.created_at ASC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;
  }

  if (!row) {
    return {
      modelConfigId: "model-demo",
      connectionId: "conn-demo",
      provider: "demo",
      baseUrl: "",
      apiKey: "",
      modelId: "spoon-demo-v1",
      displayName: "스푼 연습 엔진",
      inputPricePerM: 0,
      outputPricePerM: 0,
      contextLength: 32000,
    };
  }

  const provider = String(row.provider) as ProviderKind;
  const preset = getProviderPreset(provider);
  const price = resolveModelPrice({
    provider,
    modelId: String(row.model_id),
    storedInput: Number(row.input_price_per_m || 0),
    storedOutput: Number(row.output_price_per_m || 0),
    baseUrl: String(row.base_url || preset.defaultBaseUrl),
  });
  return {
    modelConfigId: String(row.id),
    connectionId: String(row.connection_id),
    provider,
    baseUrl: String(row.base_url || preset.defaultBaseUrl),
    apiKey: decryptSecret(String(row.api_key_enc || "")),
    modelId: String(row.model_id),
    displayName: String(row.display_name),
    inputPricePerM: price.inputPricePerM,
    outputPricePerM: price.outputPricePerM,
    contextLength: Number(row.context_length || 128000),
  };
}

/** Asked of Anthropic when we set no cap ourselves; stepped down if the model allows less. */
const ANTHROPIC_UNCAPPED_MAX_TOKENS = 64000;

/** "max_tokens: 64000 > 32000, which is the maximum allowed ..." -> 32000 */
export function anthropicMaxTokensFromError(errText: string): number | null {
  const m = errText.match(/max_tokens:\s*\d+\s*>\s*(\d+)/i) ?? errText.match(/maximum[^0-9]{0,60}(\d{3,6})/i);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 256 && n < ANTHROPIC_UNCAPPED_MAX_TOKENS ? n : null;
}

/** A reasoning level that is actually sent (the model decides when it is "auto"). */
type SentReasoning = Exclude<ReasoningLevel, "auto">;

/** Thinking token budgets for Claude 3.7 – 4.5 and Gemini 2.5, which take a budget, not a level. */
const CLAUDE_THINKING_BUDGET: Record<SentReasoning, number> = { low: 2048, medium: 8192, high: 16384 };
const GEMINI_THINKING_BUDGET: Record<SentReasoning, number> = { low: 1024, medium: 8192, high: 24576 };

/** An error that names the reasoning fields: the service (often a relay) doesn't take them for this model. */
const REASONING_REFUSED_RE = /reasoning|thinking|effort|output_config|budget/i;

/** Models whose service refused the reasoning fields once; later requests leave them out. */
const reasoningRefused = new Set<string>();
const refusalKey = (m: ResolvedModel) => `${m.connectionId}|${m.modelId}`;

export function resetReasoningRefusalsForTests(): void {
  reasoningRefused.clear();
}

function reasoningToSend(model: ResolvedModel, level: ReasoningLevel | undefined): SentReasoning | null {
  if (!level || level === "auto") return null;
  if (!canSetReasoning(model.provider, model.modelId) || reasoningRefused.has(refusalKey(model))) return null;
  return level;
}

/**
 * Called once the request sent again without the reasoning fields went through, so a refusal for
 * some other reason (say, temperature on a reasoning model) never switches reasoning off.
 */
function noteReasoningRefused(model: ResolvedModel, errText: string): void {
  reasoningRefused.add(refusalKey(model));
  pushServerLog(
    "warn",
    "generation",
    `'${model.modelId}' 모델(또는 중계 서비스)이 추론 수준 설정을 받지 않아서, 빼고 다시 보냈어요. 다음부터는 이 모델에 추론 수준을 보내지 않아요.`,
    errText.slice(0, 600)
  );
}

export async function streamCompletion(params: {
  model: ResolvedModel;
  messages: LlmMessage[];
  temperature?: number;
  topP?: number;
  /** Output-token cap. `null` = no cap of our own: the model's own maximum. */
  maxTokens?: number | null;
  /** How hard a reasoning model thinks first. Left out for models that take no level. */
  reasoningLevel?: ReasoningLevel;
  signal?: AbortSignal;
  callbacks?: StreamCallbacks;
  demoMeta?: { charName: string; userName: string; mode: ChatMode; isProactive?: boolean; purpose?: string };
}): Promise<LlmResult> {
  const { model, messages, temperature = 0.85, topP = 0.95, maxTokens = 2048, signal, demoMeta } = params;
  const sentReasoning = reasoningToSend(model, params.reasoningLevel);

  const estimatedIn = messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);

  // Collect the reasoning text on the way through so it can be saved with the reply.
  let reasoning = "";
  const callbacks: StreamCallbacks | undefined = params.callbacks
    ? {
        onDelta: (t) => params.callbacks!.onDelta(t),
        onThinking: (t) => {
          reasoning += t;
          params.callbacks!.onThinking?.(t);
        },
      }
    : {
        onDelta: () => {},
        onThinking: (t) => {
          reasoning += t;
        },
      };

  let result: LlmResult;
  if (model.provider === "demo") {
    result = await runDemoStream({ messages, estimatedIn, callbacks, signal, demoMeta });
  } else if (model.provider === "anthropic") {
    result = await runAnthropicStream({ model, messages, temperature, topP, maxTokens, reasoning: sentReasoning, estimatedIn, signal, callbacks });
  } else if (model.provider === "gemini") {
    result = await runGeminiStream({ model, messages, temperature, topP, maxTokens, reasoning: sentReasoning, estimatedIn, signal, callbacks });
  } else {
    result = await runOpenAiCompatStream({ model, messages, temperature, topP, maxTokens, reasoning: sentReasoning, estimatedIn, signal, callbacks });
  }
  return { ...result, reasoning: reasoning.trim() ? reasoning : undefined };
}

async function runDemoStream(opts: {
  messages: LlmMessage[];
  estimatedIn: number;
  callbacks?: StreamCallbacks;
  signal?: AbortSignal;
  demoMeta?: { charName: string; userName: string; mode: ChatMode; isProactive?: boolean; purpose?: string };
}): Promise<LlmResult> {
  const lastUser = [...opts.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const charName = opts.demoMeta?.charName || "캐릭터";
  const userName = opts.demoMeta?.userName || "유저";
  const mode = opts.demoMeta?.mode ?? "rp";
  const purpose = opts.demoMeta?.purpose ?? "chat";

  let fullText = "";
  if (purpose === "memory") {
    fullText = JSON.stringify({
      title: `${charName}와 나눈 대화 장면`,
      summary: `${userName}와 ${charName}가 대화를 나누며 서로의 안부와 감정을 확인했다. 최근 대화 주제: "${lastUser.slice(0, 60)}"`,
      keywords: [charName, userName, "대화", "일상"],
    });
  } else if (purpose === "translate") {
    fullText = `[한국어 번역(연습 모드)] ${lastUser}`;
  } else if (purpose === "studio") {
    fullText = JSON.stringify({
      name: "이시안",
      tagline: "별을 관측하는 낡은 천문대의 유일한 관리인",
      description: `말수가 적고 나른한 분위기의 천문학자. 밤하늘 이야기를 꺼내면 눈이 반짝인다. {{user}}가 길을 잃고 천문대에 들어온 날부터 매일 밤 따뜻한 코코아를 타 준다.`,
      personality: "차분함, 다정함, 관찰력, 약간의 엉뚱함",
      scenario: "별빛이 쏟아지는 늦은 밤, 언덕 위 낡은 천문대 돔 안.",
      firstMessage: `망원경 렌즈를 닦던 그가 문소리에 천천히 고개를 돌렸다.\n\n"이 시간에 산을 올라오는 사람은 드문데... 혹시 별을 보러 오신 건가요, {{user}}님?"\n\n그가 테이블 위에 놓여 있던 머그잔을 조용히 밀어 주었다. 달콤한 코코아 향이 밤공기를 데웠다.`,
      tags: ["현대", "힐링", "로맨스"],
    });
  } else if (opts.demoMeta?.isProactive) {
    const openers = [
      `야 ${userName}\n\n지금 뭐해?? 갑자기 생각나서 톡 보냄\n\n오늘 별일 없었지? 밥은 챙겨 먹었냐`,
      `${userName}아!\n\n방금 길 가다가 완전 웃긴 거 봤어 ㅋㅋ\n\n시간 될 때 답장해~`,
      `혹시 자는 건 아니지?\n\n심심해서 연락해 봤어. 오늘 하루 어땠어?`,
    ];
    fullText = openers[Math.floor(Math.random() * openers.length)];
  } else if (mode === "talk") {
    const snippet = lastUser.replace(/\s+/g, " ").slice(0, 36);
    fullText = `오 진짜?? ㅋㅋㅋ\n\n"${snippet}" 그거 들으니까 나도 갑자기 기분 좋아지네\n\n지금은 연습 모드로 답하고 있어! 왼쪽 아래 [API 연결]에서 키만 넣으면 진짜 Claude·Gemini·GPT가 답해줄 거야 :)`;
  } else {
    const snippet = lastUser.replace(/\s+/g, " ").slice(0, 48);
    fullText = `${charName}은(는) 잠시 시선을 멈추고 ${userName}의 말을 조용히 되새겼다. 부드러운 공기가 두 사람 사이로 내려앉았다.\n\n"${snippet ? `${snippet}... ` : ""}그렇게 말해 주니 마음이 한결 놓이는군."\n\n그의 입가에 옅은 미소가 번졌다. (현재 무료 **스푼 연습 모드**로 동작 중입니다. 상단의 **API 연결** 버튼에서 Anthropic·Gemini·OpenAI·OpenRouter 키를 연결하면 실제 AI 모델로 바로 이어서 대화할 수 있어요!)`;
  }

  // Stream smoothly in small chunks
  const chunks = fullText.match(/.{1,6}/gs) ?? [fullText];
  let out = "";
  for (const ch of chunks) {
    if (opts.signal?.aborted) break;
    out += ch;
    opts.callbacks?.onDelta(ch);
    await new Promise((r) => setTimeout(r, 18));
  }

  const outTokens = estimateTokens(out);
  return {
    content: out,
    inputTokens: opts.estimatedIn,
    outputTokens: outTokens,
    reasoningTokens: 0,
    costUsd: 0,
    modelName: "스푼 연습 엔진",
  };
}

/** Wording AI services use when their content filter stopped a request (adult or violent text). */
const CONTENT_FILTER_RE =
  /content[ _-]?(management|filter|policy|moderation)|moderation|responsible ?ai|prohibited[ _]content|(safety|content).{0,40}(block|refus|filter)|(block|refus|filter).{0,40}(safety|content)/i;

/** A plain-language first line for common HTTP failures from an AI service. */
export function httpErrorHint(status: number, modelId: string, body = ""): string {
  if (status >= 400 && CONTENT_FILTER_RE.test(body)) {
    return `AI 서비스의 내용 검열에 걸려 이번 요청이 거절됐어요(${status}). '${modelId}' 모델(또는 중계 서비스)이 성인·폭력 장면이 담긴 글을 막고 있어요. 기억 요약 중이었다면 요약 모델을, 대화 중이었다면 대화 모델을 다른 모델로 바꿔 보세요.`;
  }
  if (status === 429) {
    return "API 제공 서버가 일시적으로 혼잡하거나(429) 중계 계정 한도가 소진되었어요. 잠시 후 다시 시도하거나 다른 모델을 선택해 주세요.";
  }
  if (status === 401 || status === 403) {
    return "API 키 인증에 실패했어요(401/403). 설정에서 API 키와 잔액을 확인해 주세요.";
  }
  if (status === 402) return "API 크레딧(잔액)이 부족해요(402). 충전 후 다시 시도해 주세요.";
  if (status === 400) {
    return `AI 서비스가 이번 요청을 거절했어요(400). '${modelId}' 모델이 지원하지 않는 설정이 섞였거나, 이 모델을 지금 쓸 수 없을 수 있어요. 같은 메시지를 잘 되던 다른 모델로 보내 보면 원인을 가릴 수 있어요.`;
  }
  if (status === 502 || status === 503 || status === 529) {
    return `AI 서비스(또는 중계 서비스)가 지금 요청을 받지 못하고 있어요(${status}). 서버가 붐비거나 중계 계정이 잠시 바닥났을 수 있어요. 잠시 후 다시 시도하거나 다른 모델을 골라 주세요.`;
  }
  if (status === 404) {
    return `'${modelId}' 모델을 이 API 서비스에서 찾지 못했어요(404). 모델 목록에 보여도 지금은 쓸 수 없는 모델일 수 있어요. 아래 모델 버튼에서 다른 모델로 바꿔 보거나, 설정에서 API 주소를 확인해 주세요.`;
  }
  return "";
}

async function runAnthropicStream(opts: {
  model: ResolvedModel;
  messages: LlmMessage[];
  temperature: number;
  topP: number;
  /** `null` = the model's own maximum. */
  maxTokens: number | null;
  reasoning: SentReasoning | null;
  estimatedIn: number;
  signal?: AbortSignal;
  callbacks?: StreamCallbacks;
}): Promise<LlmResult> {
  const base = opts.model.baseUrl.replace(/\/+$/, "");
  const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;

  const systemParts: string[] = [];
  const chatMsgs: Array<{ role: "user" | "assistant"; content: string | Array<Record<string, unknown>> }> = [];
  for (const m of opts.messages) {
    if (m.role === "system") {
      systemParts.push(m.content);
    } else {
      const prev = chatMsgs[chatMsgs.length - 1];
      const extracted = m.role === "user" ? extractLocalAssetImages(m.content) : { cleanText: m.content, images: [] };
      if (extracted.images.length > 0) {
        const blocks: Array<Record<string, unknown>> = extracted.images.map((img) => ({
          type: "image",
          source: { type: "base64", media_type: img.mimeType, data: img.base64 },
        }));
        blocks.push({ type: "text", text: extracted.cleanText || "(사용자가 이미지를 보냈습니다.)" });
        if (prev && prev.role === m.role) {
          const prevBlocks = typeof prev.content === "string" ? [{ type: "text", text: prev.content }] : prev.content;
          prev.content = [...prevBlocks, ...blocks];
        } else {
          chatMsgs.push({ role: m.role, content: blocks });
        }
      } else if (prev && prev.role === m.role) {
        if (typeof prev.content === "string") {
          prev.content += `\n\n${m.content}`;
        } else {
          prev.content.push({ type: "text", text: m.content });
        }
      } else {
        chatMsgs.push({ role: m.role, content: m.content });
      }
    }
  }
  if (chatMsgs.length === 0 || chatMsgs[0].role !== "user") {
    chatMsgs.unshift({ role: "user", content: "대화를 시작해 주세요." });
  }

  // Claude 4.7 and later refuse temperature/top_p, and thinking with a budget needs the default temperature.
  const style = reasoningStyle(opts.model.modelId);
  const thinkingFields = (level: SentReasoning | null): Record<string, unknown> => {
    if (!level) return {};
    if (style === "claude-adaptive") {
      // These models hide their thinking unless asked; "summarized" lets 추론 보기 show it.
      return { thinking: { type: "adaptive", display: "summarized" }, output_config: { effort: level } };
    }
    if (style === "claude-adaptive-sampling") return { thinking: { type: "adaptive" }, output_config: { effort: level } };
    if (style === "claude-budget") return { thinking: { type: "enabled", budget_tokens: CLAUDE_THINKING_BUDGET[level] } };
    return {};
  };
  const send = (maxTokens: number, level: SentReasoning | null) => {
    const budget = level && style === "claude-budget" ? CLAUDE_THINKING_BUDGET[level] : 0;
    const sampling = style !== "claude-adaptive" && budget === 0;
    return fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": opts.model.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: opts.model.modelId,
        // The thinking budget comes out of max_tokens, so the reply keeps the room it was given.
        max_tokens: budget && opts.maxTokens !== null ? maxTokens + budget : maxTokens,
        ...(sampling ? { temperature: Math.min(1, Math.max(0, opts.temperature)) } : {}),
        ...thinkingFields(level),
        system: systemParts.join("\n\n") || undefined,
        messages: chatMsgs,
        stream: true,
      }),
      signal: opts.signal,
    });
  };

  // Anthropic needs a number. With no cap of our own, ask for a lot and, if the model says
  // that's over its limit, ask again with the limit it names. If the reasoning fields are what
  // it refused, ask again without them.
  let level = opts.reasoning;
  let res = await send(opts.maxTokens ?? ANTHROPIC_UNCAPPED_MAX_TOKENS, level);
  if (res.status === 400) {
    const errText = await res.text().catch(() => "");
    const allowed = opts.maxTokens === null ? anthropicMaxTokensFromError(errText) : null;
    if (allowed) {
      res = await send(allowed, level);
    } else if (level && REASONING_REFUSED_RE.test(errText)) {
      level = null;
      res = await send(opts.maxTokens ?? ANTHROPIC_UNCAPPED_MAX_TOKENS, null);
      if (res.ok) noteReasoningRefused(opts.model, errText);
    } else {
      res = new Response(errText, { status: 400 });
    }
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    const hint = httpErrorHint(res.status, opts.model.modelId, errText);
    throw new Error(`${hint ? `${hint} ` : ""}Anthropic API 오류 (${res.status}): ${errText.slice(0, 300)}`);
  }

  let content = "";
  let inputTokens = opts.estimatedIn;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let truncated = false;

  await readSseLines(res.body, (data) => {
    try {
      const ev = JSON.parse(data);
      if (ev.type === "message_start" && ev.message?.usage?.input_tokens) {
        inputTokens = ev.message.usage.input_tokens;
      } else if (ev.type === "content_block_delta") {
        if (ev.delta?.type === "text_delta" && ev.delta.text) {
          content += ev.delta.text;
          opts.callbacks?.onDelta(ev.delta.text);
        } else if (ev.delta?.type === "thinking_delta" && ev.delta.thinking) {
          reasoningTokens += estimateTokens(ev.delta.thinking);
          opts.callbacks?.onThinking?.(ev.delta.thinking);
        }
      } else if (ev.type === "message_delta") {
        if (ev.usage?.output_tokens) outputTokens = ev.usage.output_tokens;
        if (ev.delta?.stop_reason === "max_tokens") truncated = true;
      }
    } catch {
      // ignore non-json SSE lines
    }
  });

  if (outputTokens === 0) outputTokens = estimateTokens(content);
  const costUsd = estimateCostUsd(
    inputTokens,
    outputTokens + reasoningTokens,
    opts.model.inputPricePerM,
    opts.model.outputPricePerM
  );
  return { content, inputTokens, outputTokens, reasoningTokens, costUsd, modelName: opts.model.displayName, truncated };
}

async function runGeminiStream(opts: {
  model: ResolvedModel;
  messages: LlmMessage[];
  temperature: number;
  topP: number;
  /** `null` = the model's own maximum. */
  maxTokens: number | null;
  reasoning: SentReasoning | null;
  estimatedIn: number;
  signal?: AbortSignal;
  callbacks?: StreamCallbacks;
}): Promise<LlmResult> {
  const base = opts.model.baseUrl.replace(/\/+$/, "");
  const modelId = opts.model.modelId.replace(/^models\//, "");
  // The key goes in the x-goog-api-key header, not the URL, so it never shows up in URLs, logs or error text.
  const url = `${base}/v1beta/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;

  const systemParts: string[] = [];
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  for (const m of opts.messages) {
    if (m.role === "system") {
      systemParts.push(m.content);
    } else {
      const role = m.role === "assistant" ? "model" : "user";
      const prev = contents[contents.length - 1];
      const extracted = m.role === "user" ? extractLocalAssetImages(m.content) : { cleanText: m.content, images: [] };
      const msgParts: Array<Record<string, unknown>> = [];
      for (const img of extracted.images) {
        msgParts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
      }
      if (extracted.cleanText || msgParts.length === 0) {
        msgParts.push({ text: extracted.cleanText || "(사용자가 이미지를 보냈습니다.)" });
      }
      if (prev && prev.role === role) {
        prev.parts.push(...msgParts);
      } else {
        contents.push({ role, parts: msgParts });
      }
    }
  }
  if (contents.length === 0) {
    contents.push({ role: "user", parts: [{ text: "대화를 시작해 주세요." }] });
  }

  const style = reasoningStyle(modelId);
  const send = (level: SentReasoning | null) => {
    const budget = level && style === "gemini-budget" ? GEMINI_THINKING_BUDGET[level] : 0;
    const thinkingConfig = !level
      ? undefined
      : budget
        ? { thinkingBudget: budget, includeThoughts: true }
        : { thinkingLevel: level, includeThoughts: true };
    return fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": opts.model.apiKey },
      body: JSON.stringify({
        systemInstruction: systemParts.length ? { parts: [{ text: systemParts.join("\n\n") }] } : undefined,
        contents,
        generationConfig: {
          temperature: opts.temperature,
          topP: opts.topP,
          // Thinking counts against the output cap, so the reply keeps the room it was given.
          ...(opts.maxTokens !== null ? { maxOutputTokens: opts.maxTokens + budget } : {}),
          ...(thinkingConfig ? { thinkingConfig } : {}),
        },
      }),
      signal: opts.signal,
    });
  };

  let res = await send(opts.reasoning);
  if (opts.reasoning && (res.status === 400 || res.status === 422)) {
    const errText = await res.text().catch(() => "");
    if (REASONING_REFUSED_RE.test(errText)) {
      res = await send(null);
      if (res.ok) noteReasoningRefused(opts.model, errText);
    } else {
      res = new Response(errText, { status: res.status });
    }
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    const hint = httpErrorHint(res.status, modelId, errText);
    throw new Error(`${hint ? `${hint} ` : ""}Gemini API 오류 (${res.status}): ${errText.slice(0, 300)}`);
  }

  let content = "";
  let inputTokens = opts.estimatedIn;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let truncated = false;

  await readSseLines(res.body, (data) => {
    try {
      const ev = JSON.parse(data);
      const parts = ev.candidates?.[0]?.content?.parts ?? [];
      if (ev.candidates?.[0]?.finishReason === "MAX_TOKENS") truncated = true;
      for (const p of parts) {
        if (p.thought && p.text) {
          opts.callbacks?.onThinking?.(p.text);
        } else if (p.text) {
          content += p.text;
          opts.callbacks?.onDelta(p.text);
        }
      }
      if (ev.usageMetadata) {
        if (ev.usageMetadata.promptTokenCount) inputTokens = ev.usageMetadata.promptTokenCount;
        if (ev.usageMetadata.candidatesTokenCount) outputTokens = ev.usageMetadata.candidatesTokenCount;
        if (ev.usageMetadata.thoughtsTokenCount) reasoningTokens = ev.usageMetadata.thoughtsTokenCount;
      }
    } catch {
      // ignore
    }
  });

  if (outputTokens === 0) outputTokens = estimateTokens(content);
  const costUsd = estimateCostUsd(
    inputTokens,
    outputTokens + reasoningTokens,
    opts.model.inputPricePerM,
    opts.model.outputPricePerM
  );
  return { content, inputTokens, outputTokens, reasoningTokens, costUsd, modelName: opts.model.displayName, truncated };
}

async function runOpenAiCompatStream(opts: {
  model: ResolvedModel;
  messages: LlmMessage[];
  temperature: number;
  topP: number;
  /** `null` = the model's own maximum. */
  maxTokens: number | null;
  reasoning: SentReasoning | null;
  estimatedIn: number;
  signal?: AbortSignal;
  callbacks?: StreamCallbacks;
}): Promise<LlmResult> {
  const base = opts.model.baseUrl.replace(/\/+$/, "");
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (opts.model.apiKey) headers["authorization"] = `Bearer ${opts.model.apiKey}`;
  if (opts.model.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://spoon-launcher.local";
    headers["X-Title"] = "Spoon Launcher";
  }

  const wireMessages = opts.messages.map((m) => {
    if (m.role !== "user") return m;
    const extracted = extractLocalAssetImages(m.content);
    if (extracted.images.length === 0) return m;
    return {
      role: m.role,
      content: [
        { type: "text", text: extracted.cleanText || "(사용자가 이미지를 보냈습니다.)" },
        ...extracted.images.map((img) => ({
          type: "image_url",
          image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
        })),
      ],
    };
  });

  // OpenRouter takes one "reasoning" object for every model; OpenAI and most relays take reasoning_effort.
  const send = (level: SentReasoning | null) =>
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: opts.model.modelId,
        messages: wireMessages,
        temperature: opts.temperature,
        top_p: opts.topP,
        ...(opts.maxTokens !== null ? { max_tokens: opts.maxTokens } : {}),
        ...(level ? (opts.model.provider === "openrouter" ? { reasoning: { effort: level } } : { reasoning_effort: level }) : {}),
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: opts.signal,
    });

  let res = await send(opts.reasoning);
  if (opts.reasoning && (res.status === 400 || res.status === 422)) {
    const errText = await res.text().catch(() => "");
    if (REASONING_REFUSED_RE.test(errText)) {
      res = await send(null);
      if (res.ok) noteReasoningRefused(opts.model, errText);
    } else {
      res = new Response(errText, { status: res.status });
    }
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    const hint = httpErrorHint(res.status, opts.model.modelId, errText);
    throw new Error(`${hint ? `${hint} ` : ""}API 오류 (${res.status}): ${errText.slice(0, 260)}`);
  }

  let content = "";
  let inputTokens = opts.estimatedIn;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let truncated = false;

  await readSseLines(res.body, (data) => {
    if (data === "[DONE]") return;
    try {
      const ev = JSON.parse(data);
      const delta = ev.choices?.[0]?.delta;
      if (ev.choices?.[0]?.finish_reason === "length") truncated = true;
      // DeepSeek-style relays send "reasoning_content", OpenRouter-style ones send "reasoning".
      const thinkingText =
        typeof delta?.reasoning_content === "string" && delta.reasoning_content
          ? delta.reasoning_content
          : typeof delta?.reasoning === "string"
            ? delta.reasoning
            : "";
      if (thinkingText) {
        reasoningTokens += estimateTokens(thinkingText);
        opts.callbacks?.onThinking?.(thinkingText);
      }
      if (delta?.content) {
        content += delta.content;
        opts.callbacks?.onDelta(delta.content);
      }
      if (ev.usage) {
        if (ev.usage.prompt_tokens) inputTokens = ev.usage.prompt_tokens;
        if (ev.usage.completion_tokens) outputTokens = ev.usage.completion_tokens;
        if (ev.usage.completion_tokens_details?.reasoning_tokens) {
          reasoningTokens = ev.usage.completion_tokens_details.reasoning_tokens;
        }
      }
    } catch {
      // ignore
    }
  });

  if (outputTokens === 0) outputTokens = estimateTokens(content);
  const costUsd = estimateCostUsd(
    inputTokens,
    outputTokens + reasoningTokens,
    opts.model.inputPricePerM,
    opts.model.outputPricePerM
  );
  return { content, inputTokens, outputTokens, reasoningTokens, costUsd, modelName: opts.model.displayName, truncated };
}

async function readSseLines(body: ReadableStream<Uint8Array>, onData: (data: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (data) onData(data);
      }
    }
  }
}

export async function fetchProviderModels(
  provider: ProviderKind,
  baseUrl: string,
  apiKey: string
): Promise<Array<{ modelId: string; displayName: string }>> {
  const preset = getProviderPreset(provider);
  const resolvedBase = (baseUrl || preset.defaultBaseUrl).replace(/\/+$/, "");

  if (provider === "demo") {
    return preset.defaultModels.map((m) => ({ modelId: m.modelId, displayName: m.displayName }));
  }

  try {
    if (provider === "anthropic") {
      const url = resolvedBase.endsWith("/v1") ? `${resolvedBase}/models` : `${resolvedBase}/v1/models`;
      const res = await fetch(url, {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id: string; display_name?: string }> };
      return (json.data ?? []).map((m) => ({ modelId: m.id, displayName: m.display_name || m.id }));
    }

    if (provider === "gemini") {
      const url = `${resolvedBase}/v1beta/models`;
      const res = await fetch(url, { headers: { "x-goog-api-key": apiKey } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name: string; displayName?: string; supportedGenerationMethods?: string[] }>;
      };
      return (json.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => ({
          modelId: m.name.replace(/^models\//, ""),
          displayName: m.displayName || m.name.replace(/^models\//, ""),
        }));
    }

    // NanoGPT gives readable names only in its detailed list.
    const url = provider === "nanogpt" ? `${resolvedBase}/models?detailed=true` : `${resolvedBase}/models`;
    const res = await fetch(url, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ id: string; name?: string }> };
    const listed = json.data ?? [];
    // Its list runs to hundreds with little-known models first, so the big makers go to the front.
    if (provider === "nanogpt") {
      const rank = (id: string) =>
        /^(anthropic\/claude-|google\/gemini-|openai\/gpt-\d|deepseek\/deepseek-)/.test(id) && !/:|uncensored|abliterated/.test(id) ? 0 : 1;
      listed.sort((a, b) => rank(a.id) - rank(b.id));
    }
    return listed.slice(0, 120).map((m) => ({
      modelId: m.id,
      displayName: m.name || m.id,
    }));
  } catch {
    return preset.defaultModels.map((m) => ({ modelId: m.modelId, displayName: m.displayName }));
  }
}

export async function testProviderConnection(
  provider: ProviderKind,
  baseUrl: string,
  apiKey: string
): Promise<{ ok: boolean; message: string; modelCount: number }> {
  if (provider === "demo") {
    return { ok: true, message: "스푼 연습 모드는 바로 사용할 수 있어요!", modelCount: 1 };
  }
  const preset = getProviderPreset(provider);
  const resolvedBase = (baseUrl || preset.defaultBaseUrl).replace(/\/+$/, "");
  if (preset.needsApiKey && !apiKey.trim()) {
    return { ok: false, message: "API 키를 입력해 주세요.", modelCount: 0 };
  }
  try {
    if (provider === "anthropic") {
      const url = resolvedBase.endsWith("/v1") ? `${resolvedBase}/models` : `${resolvedBase}/v1/models`;
      const res = await fetch(url, {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      });
      if (!res.ok) return { ok: false, message: `인증 실패 (HTTP ${res.status})`, modelCount: 0 };
      const data = (await res.json()) as { data?: unknown[] };
      return { ok: true, message: "Anthropic 연결 성공!", modelCount: data.data?.length ?? 3 };
    }
    if (provider === "gemini") {
      const url = `${resolvedBase}/v1beta/models`;
      const res = await fetch(url, { headers: { "x-goog-api-key": apiKey } });
      if (!res.ok) return { ok: false, message: `인증 실패 (HTTP ${res.status})`, modelCount: 0 };
      const data = (await res.json()) as { models?: unknown[] };
      return { ok: true, message: "Google Gemini 연결 성공!", modelCount: data.models?.length ?? 2 };
    }
    if (provider === "nanogpt" && /\/api\/v1$/.test(resolvedBase)) {
      // Its model list is open to everyone, so a wrong key would pass; the balance check needs the key.
      const keyCheck = await fetch(`${resolvedBase.replace(/\/v1$/, "")}/check-balance`, {
        method: "POST",
        headers: { "x-api-key": apiKey, "content-type": "application/json" },
      });
      if (keyCheck.status === 401 || keyCheck.status === 403) {
        return { ok: false, message: `인증 실패 (HTTP ${keyCheck.status}). API 키를 다시 확인해 주세요.`, modelCount: 0 };
      }
    }
    const url = `${resolvedBase}/models`;
    const res = await fetch(url, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    });
    if (!res.ok) return { ok: false, message: `연결 실패 (HTTP ${res.status})`, modelCount: 0 };
    const data = (await res.json()) as { data?: unknown[] };
    return { ok: true, message: "연결 성공!", modelCount: data.data?.length ?? 0 };
  } catch (err) {
    return { ok: false, message: `네트워크 오류: ${err instanceof Error ? err.message : String(err)}`, modelCount: 0 };
  }
}
