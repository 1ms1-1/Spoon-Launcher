import type { ProviderKind } from "./schemas.js";

export interface ProviderPreset {
  kind: ProviderKind;
  name: string;
  shortName: string;
  iconFile: string;
  defaultBaseUrl: string;
  needsApiKey: boolean;
  helpText: string;
  keyUrl: string;
  defaultModels: Array<{
    modelId: string;
    displayName: string;
    description: string;
    inputPricePerM: number;
    outputPricePerM: number;
    contextLength: number;
    pinned?: boolean;
  }>;
}

export interface BuiltinModelPrice {
  match: string;
  inputPricePerM: number;
  outputPricePerM: number;
  label: string;
}

/** Reference pricing (USD per 1M tokens) used when user hasn't set custom pricing and models.dev doesn't list the model. */
export const BUILTIN_MODEL_PRICES: BuiltinModelPrice[] = [
  // Anthropic Claude
  { match: "claude-fable-5-2", inputPricePerM: 8, outputPricePerM: 40, label: "Claude Fable 5.2" },
  { match: "claude-mythos-5-2", inputPricePerM: 8, outputPricePerM: 40, label: "Claude Mythos 5.2" },
  { match: "claude-fable-5", inputPricePerM: 10, outputPricePerM: 50, label: "Claude Fable 5" },
  { match: "claude-opus-5-5", inputPricePerM: 4, outputPricePerM: 20, label: "Claude Opus 5.5" },
  { match: "claude-opus-5", inputPricePerM: 5, outputPricePerM: 25, label: "Claude Opus 5" },
  { match: "claude-opus-4-8", inputPricePerM: 5, outputPricePerM: 25, label: "Claude Opus 4.8" },
  { match: "claude-opus-4-7", inputPricePerM: 5, outputPricePerM: 25, label: "Claude Opus 4.7" },
  { match: "claude-opus-4-6", inputPricePerM: 5, outputPricePerM: 25, label: "Claude Opus 4.6" },
  { match: "claude-opus-4", inputPricePerM: 15, outputPricePerM: 75, label: "Claude Opus 4" },
  { match: "claude-sonnet-5-5", inputPricePerM: 2, outputPricePerM: 10, label: "Claude Sonnet 5.5" },
  { match: "claude-sonnet-5", inputPricePerM: 3, outputPricePerM: 15, label: "Claude Sonnet 5" },
  { match: "claude-sonnet-4", inputPricePerM: 3, outputPricePerM: 15, label: "Claude Sonnet 4" },
  { match: "claude-3-7-sonnet", inputPricePerM: 3, outputPricePerM: 15, label: "Claude 3.7 Sonnet" },
  { match: "claude-3-5-sonnet", inputPricePerM: 3, outputPricePerM: 15, label: "Claude 3.5 Sonnet" },
  { match: "claude-haiku-5", inputPricePerM: 1, outputPricePerM: 5, label: "Claude Haiku 5" },
  { match: "claude-haiku-4", inputPricePerM: 1, outputPricePerM: 5, label: "Claude Haiku 4" },
  { match: "claude-3-5-haiku", inputPricePerM: 0.8, outputPricePerM: 4, label: "Claude 3.5 Haiku" },
  // Google Gemini (2.5 / 3.x / 4.x)
  { match: "gemini-4-neon", inputPricePerM: 2.0, outputPricePerM: 12.0, label: "Gemini 4 Neon" },
  { match: "gemini-4-carbon", inputPricePerM: 1.25, outputPricePerM: 10.0, label: "Gemini 4 Carbon" },
  { match: "gemini-4-argon", inputPricePerM: 0.5, outputPricePerM: 3.0, label: "Gemini 4 Argon" },
  { match: "gemini-4-hydrogen", inputPricePerM: 0.25, outputPricePerM: 1.5, label: "Gemini 4 Hydrogen" },
  { match: "gemini-3-8-flash", inputPricePerM: 0.35, outputPricePerM: 2.5, label: "Gemini 3.8 Flash" },
  { match: "gemini-3-7-flash", inputPricePerM: 0.35, outputPricePerM: 2.5, label: "Gemini 3.7 Flash" },
  { match: "gemini-3-6-flash", inputPricePerM: 0.35, outputPricePerM: 2.5, label: "Gemini 3.6 Flash" },
  { match: "gemini-3-5-flash-lite", inputPricePerM: 0.25, outputPricePerM: 1.5, label: "Gemini 3.5 Flash-Lite" },
  { match: "gemini-3-5-flash", inputPricePerM: 0.3, outputPricePerM: 2.5, label: "Gemini 3.5 Flash" },
  { match: "gemini-3-1-flash-lite", inputPricePerM: 0.2, outputPricePerM: 1.2, label: "Gemini 3.1 Flash-Lite" },
  { match: "gemini-3-flash", inputPricePerM: 0.3, outputPricePerM: 2.5, label: "Gemini 3 Flash" },
  { match: "gemini-3-pro", inputPricePerM: 1.5, outputPricePerM: 12.0, label: "Gemini 3 Pro" },
  { match: "gemini-2-5-pro", inputPricePerM: 1.25, outputPricePerM: 10.0, label: "Gemini 2.5 Pro" },
  { match: "gemini-2-5-flash-lite", inputPricePerM: 0.1, outputPricePerM: 0.4, label: "Gemini 2.5 Flash-Lite" },
  { match: "gemini-2-5-flash", inputPricePerM: 0.3, outputPricePerM: 2.5, label: "Gemini 2.5 Flash" },
  { match: "gemini-2-0-flash", inputPricePerM: 0.1, outputPricePerM: 0.4, label: "Gemini 2.0 Flash" },
  // OpenAI GPT
  { match: "gpt-5-6", inputPricePerM: 5, outputPricePerM: 30, label: "GPT-5.6" },
  { match: "gpt-5-mini", inputPricePerM: 0.4, outputPricePerM: 1.6, label: "GPT-5 Mini" },
  { match: "gpt-5-nano", inputPricePerM: 0.1, outputPricePerM: 0.4, label: "GPT-5 Nano" },
  { match: "gpt-5", inputPricePerM: 2.5, outputPricePerM: 15, label: "GPT-5" },
  { match: "gpt-4-1-mini", inputPricePerM: 0.4, outputPricePerM: 1.6, label: "GPT-4.1 Mini" },
  { match: "gpt-4-1-nano", inputPricePerM: 0.1, outputPricePerM: 0.4, label: "GPT-4.1 Nano" },
  { match: "gpt-4-1", inputPricePerM: 2, outputPricePerM: 8, label: "GPT-4.1" },
  { match: "gpt-4o-mini", inputPricePerM: 0.15, outputPricePerM: 0.6, label: "GPT-4o Mini" },
  { match: "gpt-4o", inputPricePerM: 2.5, outputPricePerM: 10, label: "GPT-4o" },
  // DeepSeek
  { match: "deepseek-v4-pro", inputPricePerM: 0.435, outputPricePerM: 0.87, label: "DeepSeek V4 Pro" },
  { match: "deepseek-v4-flash", inputPricePerM: 0.14, outputPricePerM: 0.28, label: "DeepSeek V4 Flash" },
  { match: "deepseek-reasoner", inputPricePerM: 0.55, outputPricePerM: 2.19, label: "DeepSeek R1" },
  { match: "deepseek-r1", inputPricePerM: 0.55, outputPricePerM: 2.19, label: "DeepSeek R1" },
  { match: "deepseek-chat", inputPricePerM: 0.27, outputPricePerM: 1.1, label: "DeepSeek V3" },
  { match: "deepseek-v3", inputPricePerM: 0.27, outputPricePerM: 1.1, label: "DeepSeek V3" },
  // Others (GLM, Kimi, MiniMax, Grok)
  { match: "glm-5", inputPricePerM: 1.4, outputPricePerM: 4.4, label: "GLM-5" },
  { match: "glm-4", inputPricePerM: 0.6, outputPricePerM: 2.2, label: "GLM-4" },
  { match: "kimi-k3", inputPricePerM: 3.0, outputPricePerM: 15.0, label: "Kimi K3" },
  { match: "kimi-k2", inputPricePerM: 0.95, outputPricePerM: 4.0, label: "Kimi K2" },
  { match: "minimax-m3", inputPricePerM: 0.3, outputPricePerM: 1.2, label: "MiniMax M3" },
  { match: "grok-4", inputPricePerM: 3.0, outputPricePerM: 15.0, label: "Grok 4" },
  { match: "grok-3-mini", inputPricePerM: 0.3, outputPricePerM: 0.5, label: "Grok 3 Mini" },
  { match: "grok-3", inputPricePerM: 3.0, outputPricePerM: 15.0, label: "Grok 3" },
];

function normalizeModelKey(id: string): string {
  return id.toLowerCase().replace(/\./g, "-").replace(/_/g, "-");
}

export function lookupBuiltinModelPrice(modelId: string): BuiltinModelPrice | null {
  const norm = normalizeModelKey(modelId);
  let best: BuiltinModelPrice | null = null;
  for (const item of BUILTIN_MODEL_PRICES) {
    const m = normalizeModelKey(item.match);
    const idx = norm.indexOf(m);
    if (idx < 0) continue;
    // Prevent matching e.g. "claude-opus-5" against "claude-opus-5-5"
    const tail = norm.slice(idx + m.length);
    if (/^-\d/.test(tail)) continue;
    if (!best || m.length > normalizeModelKey(best.match).length) {
      best = item;
    }
  }
  return best;
}

/** Infer brand icon key from modelId (e.g. custom/gateway connection serving Gemini/Claude/GPT models). */
export function inferIconProvider(modelId: string, fallback: ProviderKind | string): string {
  const s = modelId.toLowerCase();
  if (s.includes("spoon-demo")) return "demo";
  if (s.includes("claude") || s.includes("opus") || s.includes("sonnet") || s.includes("haiku") || s.includes("fable")) {
    return "claude";
  }
  if (s.includes("gemini")) return "gemini";
  if (s.includes("gpt") || /^o[1-9]\b/.test(s) || s.includes("chatgpt")) return "openai";
  if (s.includes("deepseek")) return "deepseek";
  if (s.includes("grok")) return "grok";
  if (s.includes("glm")) return "glm";
  return fallback;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    kind: "demo",
    name: "스푼 연습 모드",
    shortName: "연습",
    iconFile: "pollinations.svg",
    defaultBaseUrl: "",
    needsApiKey: false,
    helpText: "API 키 없이도 RP·톡·선톡·기억·영수증 화면을 바로 체험할 수 있는 무료 연습 엔진이에요.",
    keyUrl: "",
    defaultModels: [
      {
        modelId: "spoon-demo-v1",
        displayName: "스푼 연습 엔진",
        description: "API 키 없이 무료로 기능 체험하기",
        inputPricePerM: 0,
        outputPricePerM: 0,
        contextLength: 32000,
        pinned: true,
      },
    ],
  },
  {
    kind: "anthropic",
    name: "Anthropic (Claude)",
    shortName: "Claude",
    iconFile: "claude.svg",
    defaultBaseUrl: "https://api.anthropic.com",
    needsApiKey: true,
    helpText: "깊은 한국어 문체와 감정선 표현으로 롤플레이에 가장 인기가 많아요.",
    keyUrl: "https://console.anthropic.com/settings/keys",
    defaultModels: [
      {
        modelId: "claude-opus-4-6",
        displayName: "Claude Opus 4.6",
        description: "깊은 필력, 섬세한 감정선",
        inputPricePerM: 5,
        outputPricePerM: 25,
        contextLength: 200000,
        pinned: true,
      },
      {
        modelId: "claude-sonnet-4-5",
        displayName: "Claude Sonnet 4.5",
        description: "빠르고 균형 잡힌 만능 모델",
        inputPricePerM: 3,
        outputPricePerM: 15,
        contextLength: 200000,
        pinned: true,
      },
      {
        modelId: "claude-haiku-4-5",
        displayName: "Claude Haiku 4.5",
        description: "가벼운 톡·자동 기억 요약 추천",
        inputPricePerM: 1,
        outputPricePerM: 5,
        contextLength: 200000,
      },
    ],
  },
  {
    kind: "gemini",
    name: "Google Gemini",
    shortName: "Gemini",
    iconFile: "gemini.svg",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    needsApiKey: true,
    helpText: "긴 기억력과 가성비가 뛰어나고 AI Studio에서 쉽게 키를 발급받을 수 있어요.",
    keyUrl: "https://aistudio.google.com/apikey",
    defaultModels: [
      {
        modelId: "gemini-2.5-pro",
        displayName: "Gemini 2.5 Pro",
        description: "긴 문맥과 풍부한 세계관 묘사",
        inputPricePerM: 1.25,
        outputPricePerM: 10,
        contextLength: 1000000,
        pinned: true,
      },
      {
        modelId: "gemini-2.5-flash",
        displayName: "Gemini 2.5 Flash",
        description: "가성비 최강 빠른 응답",
        inputPricePerM: 0.3,
        outputPricePerM: 2.5,
        contextLength: 1000000,
        pinned: true,
      },
    ],
  },
  {
    kind: "openai",
    name: "OpenAI (GPT)",
    shortName: "GPT",
    iconFile: "openai.svg",
    defaultBaseUrl: "https://api.openai.com/v1",
    needsApiKey: true,
    helpText: "안정적인 지시 이행과 깔끔한 전개에 강해요.",
    keyUrl: "https://platform.openai.com/api-keys",
    defaultModels: [
      {
        modelId: "gpt-4.1",
        displayName: "GPT-4.1",
        description: "깔끔한 전개와 정확한 설정 유지",
        inputPricePerM: 2,
        outputPricePerM: 8,
        contextLength: 1000000,
      },
      {
        modelId: "gpt-4.1-mini",
        displayName: "GPT-4.1 Mini",
        description: "부담 없는 일상 톡·기억 정리용",
        inputPricePerM: 0.4,
        outputPricePerM: 1.6,
        contextLength: 1000000,
      },
    ],
  },
  {
    kind: "deepseek",
    name: "DeepSeek",
    shortName: "DeepSeek",
    iconFile: "deepseek.svg",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    needsApiKey: true,
    helpText: "매우 저렴한 비용으로 장문 롤플레이를 즐길 수 있어요.",
    keyUrl: "https://platform.deepseek.com/api_keys",
    defaultModels: [
      {
        modelId: "deepseek-chat",
        displayName: "DeepSeek V3",
        description: "초저비용 장문 롤플레이 인기",
        inputPricePerM: 0.27,
        outputPricePerM: 1.1,
        contextLength: 64000,
        pinned: true,
      },
      {
        modelId: "deepseek-reasoner",
        displayName: "DeepSeek R1",
        description: "깊은 추론 기반 심리 묘사",
        inputPricePerM: 0.55,
        outputPricePerM: 2.19,
        contextLength: 64000,
      },
    ],
  },
  {
    kind: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    iconFile: "openrouter.svg",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    needsApiKey: true,
    helpText: "키 하나로 Claude, Gemini, GPT, DeepSeek 등 수백 개 모델을 자유롭게 써요.",
    keyUrl: "https://openrouter.ai/keys",
    defaultModels: [
      {
        modelId: "anthropic/claude-sonnet-4.5",
        displayName: "OR · Sonnet 4.5",
        description: "OpenRouter 경유 Claude Sonnet",
        inputPricePerM: 3,
        outputPricePerM: 15,
        contextLength: 200000,
      },
      {
        modelId: "google/gemini-2.5-pro",
        displayName: "OR · Gemini 2.5 Pro",
        description: "OpenRouter 경유 Gemini Pro",
        inputPricePerM: 1.25,
        outputPricePerM: 10,
        contextLength: 1000000,
      },
    ],
  },
  {
    kind: "nanogpt",
    name: "NanoGPT",
    shortName: "NanoGPT",
    iconFile: "newapi.svg",
    defaultBaseUrl: "https://api.nano-gpt.com/api/v1",
    needsApiKey: true,
    helpText: "키 하나로 Claude, Gemini, GPT, DeepSeek 등 여러 회사 모델을 골라 써요.",
    keyUrl: "https://nano-gpt.com/api",
    // The service lists several hundred models, so a new connection starts with a few well-known ones.
    defaultModels: [
      {
        modelId: "anthropic/claude-sonnet-5.5",
        displayName: "Nano · Sonnet 5.5",
        description: "NanoGPT 경유 Claude Sonnet",
        inputPricePerM: 2,
        outputPricePerM: 10,
        contextLength: 1000000,
        pinned: true,
      },
      {
        modelId: "anthropic/claude-opus-5.5",
        displayName: "Nano · Opus 5.5",
        description: "NanoGPT 경유 Claude Opus",
        inputPricePerM: 4,
        outputPricePerM: 20,
        contextLength: 1000000,
      },
      {
        modelId: "google/gemini-pro-latest",
        displayName: "Nano · Gemini Pro",
        description: "NanoGPT 경유 Gemini Pro 최신",
        inputPricePerM: 2,
        outputPricePerM: 12,
        contextLength: 1048576,
      },
      {
        modelId: "google/gemini-flash-latest",
        displayName: "Nano · Gemini Flash",
        description: "NanoGPT 경유 Gemini Flash 최신",
        inputPricePerM: 0.75,
        outputPricePerM: 3.75,
        contextLength: 1048576,
      },
      {
        modelId: "deepseek/deepseek-latest",
        displayName: "Nano · DeepSeek",
        description: "NanoGPT 경유 DeepSeek 최신",
        inputPricePerM: 0.66,
        outputPricePerM: 2.5,
        contextLength: 1048576,
      },
      {
        modelId: "anthropic/claude-haiku-5.5",
        displayName: "Nano · Haiku 5.5",
        description: "가벼운 톡·자동 기억 요약 추천",
        inputPricePerM: 0.1,
        outputPricePerM: 0.5,
        contextLength: 1000000,
      },
    ],
  },
  {
    kind: "linkapi",
    name: "LinkAPI",
    shortName: "LinkAPI",
    iconFile: "newapi.svg",
    defaultBaseUrl: "https://api.linkapi.org/v1",
    needsApiKey: true,
    helpText: "OpenAI 호환 게이트웨이 (모델 목록 자동 불러오기 지원).",
    keyUrl: "https://api.linkapi.org",
    defaultModels: [],
  },
  {
    kind: "aihubmix",
    name: "AIHubMix",
    shortName: "AIHubMix",
    iconFile: "newapi.svg",
    defaultBaseUrl: "https://aihubmix.com/v1",
    needsApiKey: true,
    helpText: "OpenAI 호환 멀티 모델 게이트웨이.",
    keyUrl: "https://aihubmix.com",
    defaultModels: [],
  },
  {
    kind: "cometapi",
    name: "CometAPI",
    shortName: "CometAPI",
    iconFile: "newapi.svg",
    defaultBaseUrl: "https://api.cometapi.com/v1",
    needsApiKey: true,
    helpText: "OpenAI 호환 멀티 모델 게이트웨이.",
    keyUrl: "https://www.cometapi.com",
    defaultModels: [],
  },
  {
    kind: "custom",
    name: "직접 연결 (OpenAI 호환)",
    shortName: "직접연결",
    iconFile: "ollama.svg",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    needsApiKey: false,
    helpText: "Ollama, LM Studio 또는 개인 프록시 주소를 직접 연결합니다.",
    keyUrl: "",
    defaultModels: [],
  },
];

export function getProviderPreset(kind: ProviderKind): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.kind === kind) ?? PROVIDER_PRESETS[0];
}

export function estimateCostUsd(
  inputTokens: number,
  outputTokens: number,
  inputPricePerM: number,
  outputPricePerM: number
): number {
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * Math.max(0, inputPricePerM) +
    (Math.max(0, outputTokens) / 1_000_000) * Math.max(0, outputPricePerM);
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function usdToKrw(usd: number, exchangeRate = 1400): number {
  return Math.round(usd * exchangeRate);
}

export function estimateTurnKrw(
  inputPricePerM: number,
  outputPricePerM: number,
  exchangeRate = 1400,
  sampleInputTokens = 6000,
  sampleOutputTokens = 700
): number {
  if (inputPricePerM === 0 && outputPricePerM === 0) return 0;
  return usdToKrw(
    estimateCostUsd(sampleInputTokens, sampleOutputTokens, inputPricePerM, outputPricePerM),
    exchangeRate
  );
}
