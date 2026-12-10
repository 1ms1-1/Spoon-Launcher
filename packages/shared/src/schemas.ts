import { z } from "zod";

export const providerKindSchema = z.enum([
  "demo",
  "anthropic",
  "openai",
  "gemini",
  "openrouter",
  "deepseek",
  "nanogpt",
  "linkapi",
  "aihubmix",
  "cometapi",
  "custom",
]);
export type ProviderKind = z.infer<typeof providerKindSchema>;

export const chatModeSchema = z.enum(["rp", "talk"]);
export type ChatMode = z.infer<typeof chatModeSchema>;

export const themeIdSchema = z.enum(["white", "paper", "dark"]);
export type ThemeId = z.infer<typeof themeIdSchema>;

export const accentIdSchema = z.enum(["coral", "blue", "mint", "mono"]);
export type AccentId = z.infer<typeof accentIdSchema>;

export const characterCreateSchema = z.object({
  name: z.string().min(1).max(120),
  tagline: z.string().max(300).default(""),
  description: z.string().default(""),
  personality: z.string().default(""),
  scenario: z.string().default(""),
  firstMessage: z.string().default(""),
  alternateGreetings: z.array(z.string()).default([]),
  exampleDialogue: z.string().default(""),
  systemPrompt: z.string().default(""),
  creatorNotes: z.string().default(""),
  /** Looks, for illustrations and selfies only (not sent to the chat AI). English tags work best. */
  appearance: z.string().max(2000).default(""),
  tags: z.array(z.string()).default([]),
  avatarUrl: z.string().nullable().default(null),
  accentColor: z.string().default("#355070"),
  defaultMode: chatModeSchema.default("rp"),
  translatedName: z.string().nullable().optional(),
  translatedTagline: z.string().nullable().optional(),
  translatedDescription: z.string().nullable().optional(),
  translatedFirstMessage: z.string().nullable().optional(),
  useTranslation: z.boolean().default(false),
  rawCardJson: z.record(z.unknown()).nullable().optional(),
});
export type CharacterInput = z.infer<typeof characterCreateSchema>;

export interface Character extends CharacterInput {
  id: string;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
}

export const personaCreateSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().default(""),
  /** Looks, for illustrations only (not sent to the chat AI). English tags work best. */
  appearance: z.string().max(2000).default(""),
  avatarUrl: z.string().nullable().default(null),
  isDefault: z.boolean().default(false),
});
export type PersonaInput = z.infer<typeof personaCreateSchema>;

export interface Persona extends PersonaInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export const lorebookEntrySchema = z.object({
  id: z.string().optional(),
  keys: z.array(z.string()).default([]),
  secondaryKeys: z.array(z.string()).default([]),
  content: z.string().default(""),
  comment: z.string().default(""),
  enabled: z.boolean().default(true),
  constant: z.boolean().default(false),
  position: z.enum(["before_char", "after_char", "top", "bottom"]).default("after_char"),
  order: z.number().int().default(100),
  sticky: z.number().int().min(0).default(0),
  cooldown: z.number().int().min(0).default(0),
  delay: z.number().int().min(0).default(0),
  rawExtra: z.record(z.unknown()).nullable().optional(),
});
export type LorebookEntry = z.infer<typeof lorebookEntrySchema>;

export const lorebookCreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().default(""),
  characterId: z.string().nullable().default(null),
  globalEnabled: z.boolean().default(false),
  entries: z.array(lorebookEntrySchema).default([]),
  rawSettings: z.record(z.unknown()).nullable().optional(),
});
export type LorebookInput = z.infer<typeof lorebookCreateSchema>;

export interface Lorebook extends LorebookInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export const promptBlockSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(["system", "user", "assistant"]),
  content: z.string(),
  enabled: z.boolean().default(true),
  marker: z
    .enum([
      "none",
      "persona",
      "char_description",
      "char_personality",
      "scenario",
      "lorebook_before",
      "lorebook_after",
      "memory",
      "user_note",
      "chat_history",
      "examples",
    ])
    .default("none"),
  /** Set: the block goes inside the chat history, this many messages up from the newest (0 = after it). */
  depth: z.number().int().min(0).max(9999).nullable().optional(),
});
export type PromptBlock = z.infer<typeof promptBlockSchema>;

export const presetChoiceOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
});
export type PresetChoiceOption = z.infer<typeof presetChoiceOptionSchema>;

export const presetChoiceBlockSchema = z.object({
  id: z.string(),
  variableName: z.string(),
  question: z.string(),
  multiSelect: z.boolean().default(false),
  separator: z.string().default("\n"),
  options: z.array(presetChoiceOptionSchema).default([]),
});
export type PresetChoiceBlock = z.infer<typeof presetChoiceBlockSchema>;

/**
 * The option ids a stored pick points at. Picks are option ids, but presets imported from other apps
 * may have stored an option's value or label instead; those still count as picking that option.
 */
export function choicePickIds(block: Pick<PresetChoiceBlock, "options">, raw: string | string[] | undefined): string[] {
  const picks = Array.isArray(raw) ? raw : typeof raw === "string" && raw ? [raw] : [];
  const ids = picks.map((p) => block.options.find((o) => o.id === p || o.value === p || o.label === p)?.id ?? p);
  return [...new Set(ids)];
}

export const presetCreateSchema = z.object({
  name: z.string().min(1).max(120),
  mode: chatModeSchema.default("rp"),
  temperature: z.number().min(0).max(2).default(0.85),
  topP: z.number().min(0).max(1).default(0.95),
  maxTokens: z.number().int().min(64).max(32768).default(2048),
  contextLimit: z.number().int().min(2048).max(2000000).default(32768),
  blocks: z.array(promptBlockSchema).default([]),
  choiceBlocks: z.array(presetChoiceBlockSchema).default([]),
  choiceValues: z.record(z.union([z.string(), z.array(z.string())])).default({}),
  isDefault: z.boolean().default(false),
  rawOriginal: z.record(z.unknown()).nullable().optional(),
});
export type PresetInput = z.infer<typeof presetCreateSchema>;

export interface Preset extends PresetInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export const connectionCreateSchema = z.object({
  name: z.string().min(1).max(100),
  provider: providerKindSchema,
  baseUrl: z.string().default(""),
  apiKey: z.string().default(""),
  enabled: z.boolean().default(true),
});
export type ConnectionInput = z.infer<typeof connectionCreateSchema>;

export interface Connection {
  id: string;
  name: string;
  provider: ProviderKind;
  baseUrl: string;
  hasApiKey: boolean;
  keyPreview: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export const modelConfigSchema = z.object({
  id: z.string().optional(),
  connectionId: z.string(),
  modelId: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().default(""),
  provider: providerKindSchema,
  pinned: z.boolean().default(false),
  inputPricePerM: z.number().min(0).default(0),
  outputPricePerM: z.number().min(0).default(0),
  priceSource: z.enum(["custom", "catalog", "builtin", "demo", "unknown"]).optional(),
  priceLabel: z.string().optional(),
  contextLength: z.number().int().min(1024).default(128000),
  isDefaultChat: z.boolean().default(false),
  isDefaultMemory: z.boolean().default(false),
});
export type ModelConfig = z.infer<typeof modelConfigSchema>;

export interface ChatCostEstimate {
  chatId: string;
  modelId: string;
  modelName: string;
  priceSource: "custom" | "catalog" | "builtin" | "demo" | "unknown";
  priceLabel: string;
  exchangeRate: number;
  breakdown: {
    systemAndCharTokens: number;
    systemAndCharKrw: number;
    memoryAndNoteTokens: number;
    memoryAndNoteKrw: number;
    historyTokens: number;
    historyKrw: number;
    avgOutputTokens: number;
    avgOutputKrw: number;
    maxOutputTokens: number;
    maxOutputKrw: number;
    userBufferTokens: number;
  };
  /** How full the room for sent text is (for the gauge on the model button). */
  context: { usedTokens: number; limitTokens: number; droppedMessages: number };
  avgTotalKrw: number;
  maxTotalKrw: number;
  avgTotalUsd: number;
  maxTotalUsd: number;
  byModel: Record<
    string,
    {
      avgKrw: number;
      maxKrw: number;
      priceSource: "custom" | "catalog" | "builtin" | "demo" | "unknown";
      inputPricePerM: number;
      outputPricePerM: number;
    }
  >;
}

export const proactiveSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  waitMinutes: z.number().int().min(1).max(1440).default(30),
  dailyCap: z.number().int().min(1).max(20).default(3),
  quietStartHour: z.number().int().min(0).max(23).default(23),
  quietEndHour: z.number().int().min(0).max(23).default(8),
  maxUnanswered: z.number().int().min(1).max(5).default(2),
});
export type ProactiveSettings = z.infer<typeof proactiveSettingsSchema>;

export interface ProactiveStatus extends ProactiveSettings {
  chatId: string;
  nextAt: string | null;
  dayCount: number;
  unanswered: number;
  lastSentAt: string | null;
  lastError: string | null;
}

export const chatCreateSchema = z.object({
  characterId: z.string().min(1),
  title: z.string().max(160).optional(),
  mode: chatModeSchema.default("rp"),
  personaId: z.string().nullable().optional(),
  presetId: z.string().nullable().optional(),
  modelConfigId: z.string().nullable().optional(),
  greetingIndex: z.number().int().min(0).default(0),
});
export type ChatCreateInput = z.infer<typeof chatCreateSchema>;

export const sceneCastMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string().default(""),
  inScene: z.boolean().default(true),
  outfit: z.string().default(""),
  condition: z.string().default(""),
  relation: z.string().default(""),
});
export type SceneCastMember = z.infer<typeof sceneCastMemberSchema>;

export const sceneEventSchema = z.object({
  id: z.string(),
  date: z.string(),
  title: z.string(),
  done: z.boolean().default(false),
});
export type SceneEvent = z.infer<typeof sceneEventSchema>;

export const scenePromiseSchema = z.object({
  id: z.string(),
  text: z.string(),
  dueLabel: z.string().default(""),
  done: z.boolean().default(false),
});
export type ScenePromise = z.infer<typeof scenePromiseSchema>;

export const sceneBoardSchema = z.object({
  enabled: z.boolean().default(true),
  autoSyncWithSummary: z.boolean().default(true),
  useScene: z.boolean().default(true),
  useCalendar: z.boolean().default(true),
  useCast: z.boolean().default(true),
  usePromises: z.boolean().default(true),
  storyDate: z.string().default(""),
  timeLabel: z.string().default(""),
  location: z.string().default(""),
  situation: z.string().default(""),
  events: z.array(sceneEventSchema).default([]),
  cast: z.array(sceneCastMemberSchema).default([]),
  promises: z.array(scenePromiseSchema).default([]),
});
export type SceneBoard = z.infer<typeof sceneBoardSchema>;

export const DEFAULT_SCENE_BOARD: SceneBoard = sceneBoardSchema.parse({});

export interface Chat {
  id: string;
  characterId: string;
  characterName: string;
  characterAvatar: string | null;
  characterAccent: string;
  title: string;
  mode: ChatMode;
  /** Pinned to the top of the recent-chat list. */
  pinned: boolean;
  personaId: string | null;
  presetId: string | null;
  modelConfigId: string | null;
  userNote: string;
  memoryEnabled: boolean;
  maxOutputBoost: boolean;
  choiceMode: boolean;
  /** The AI writes in this language and the screen shows a Korean translation ("" = Korean). */
  outputLang: OutputLanguage;
  /** Lorebooks switched on for this room only (global and character lorebooks apply anyway). */
  lorebookIds: string[];
  sceneBoard: SceneBoard;
  draft: string;
  parentChatId: string | null;
  branchFromSeq: number | null;
  unreadCount: number;
  messageCount: number;
  lastMessagePreview: string;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoomSetup {
  id: string;
  name: string;
  mode: ChatMode;
  isDefault: boolean;
  personaId: string | null;
  presetId: string | null;
  modelConfigId: string | null;
  enabledNoteIds: string[];
  userNote: string;
  memoryEnabled: boolean;
  maxOutputBoost: boolean;
  choiceMode: boolean;
  proactiveEnabled: boolean;
  proactiveWaitMinutes: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatUserNoteState {
  id: string;
  title: string;
  content: string;
  globalEnabled: boolean;
  attached: boolean;
}

export interface MessageSwipe {
  id: string;
  content: string;
  modelName: string | null;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  /** The model sent its reasoning for this reply (fetch it from /api/swipes/:id/reasoning). */
  hasReasoning: boolean;
  /** Korean translation of a foreign-language reply. */
  translation: SwipeTranslation | null;
  createdAt: string;
}

export interface Message {
  id: string;
  chatId: string;
  seq: number;
  role: "user" | "assistant" | "system";
  senderName: string;
  content: string;
  activeSwipeId: string;
  swipes: MessageSwipe[];
  replyToId: string | null;
  reactions: string[];
  bookmarked: boolean;
  hidden: boolean;
  isProactive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryCard {
  id: string;
  chatId: string;
  kind: "short" | "long";
  fromSeq: number;
  toSeq: number;
  title: string;
  summary: string;
  keywords: string[];
  pinned: boolean;
  archived: boolean;
  source: "auto" | "manual";
  createdAt: string;
}

export interface UserNote {
  id: string;
  title: string;
  content: string;
  globalEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export const uiComponentCreateSchema = z.object({
  name: z.string().min(1).max(80),
  tagName: z.string().min(1).max(40).regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "영문자로 시작하는 태그명만 가능합니다"),
  kind: z.enum(["jsx", "html"]).default("html"),
  description: z.string().max(200).default(""),
  promptGuide: z.string().default(""),
  templateCode: z.string().default(""),
  globalEnabled: z.boolean().default(false),
});
export type UiComponentInput = z.infer<typeof uiComponentCreateSchema>;

export interface UiComponent extends UiComponentInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatUiComponentState extends UiComponent {
  attached: boolean;
}

export interface RegexRule {
  id: string;
  name: string;
  pattern: string;
  replacement: string;
  flags: string;
  scope: "display" | "prompt" | "both";
  enabled: boolean;
  /** Rules brought in from one file share a group ("" = made by hand). */
  group: string;
  /** Only in rooms that use this preset (null = every room). */
  presetId: string | null;
  /** Which messages: all, the AI's replies, or the user's own. */
  placement: "all" | "ai" | "user";
  /** Only for messages this many up from the newest or more / or fewer (null = no limit). */
  minDepth: number | null;
  maxDepth: number | null;
}

export interface LedgerSummary {
  totalUsd: number;
  totalKrw: number;
  exchangeRate: number;
  monthlyUsd: number;
  monthlyKrw: number;
  callCount: number;
  byModel: Array<{
    modelName: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    costKrw: number;
  }>;
  byDay: Array<{
    day: string;
    calls: number;
    costUsd: number;
    costKrw: number;
  }>;
  recent: Array<{
    id: string;
    purpose: string;
    modelName: string;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    costUsd: number;
    costKrw: number;
    createdAt: string;
  }>;
}

export const appSettingsSchema = z.object({
  theme: themeIdSchema.default("white"),
  accent: accentIdSchema.default("coral"),
  fontFamily: z.enum(["serif", "sans", "paperlogy", "gyeonggi"]).default("serif"),
  fontSize: z.number().int().min(13).max(20).default(15),
  lineHeight: z.number().min(1.4).max(2.2).default(1.85),
  letterSpacing: z.number().min(-0.04).max(0.08).default(0),
  contentWidth: z.number().int().min(540).max(900).default(700),
  textAlign: z.enum(["left", "justify"]).default("left"),
  paragraphIndent: z.boolean().default(false),
  paragraphSpacing: z.enum(["compact", "normal", "wide"]).default("normal"),
  singleNewlineMode: z.enum(["br", "paragraph"]).default("br"),
  highlightDialogue: z.boolean().default(true),
  autoScroll: z.boolean().default(true),
  regexDisplayEnabled: z.boolean().default(true),
  imageDisplay: z.enum(["show", "hide"]).default("show"),
  imageAlign: z.enum(["left", "center", "right"]).default("center"),
  exchangeRateKrw: z.number().min(500).max(3000).default(1400),
  monthlyBudgetKrw: z.number().min(0).default(30000),
  globalProactiveEnabled: z.boolean().default(true),
  onboardingCompleted: z.boolean().default(false),
  memoryIntervalTurns: z.number().int().min(2).max(40).default(10),
  memoryRecentShortCount: z.number().int().min(1).max(20).default(5),
  memoryFoldShortCount: z.number().int().min(2).max(20).default(5),
  memoryLongEnabled: z.boolean().default(true),
  memoryRecentRawLogs: z.number().int().min(0).max(60).default(12),
  memoryMaxTokens: z.number().int().min(400).max(12000).default(2500),
  memorySummaryLength: z.enum(["very_short", "short", "normal"]).default("short"),
  memoryCustomInstruction: z.string().max(2000).default(""),
  memoryModelConfigId: z.string().nullable().default(null),
  /** AI 제작 상담실: how many recent author+AI turns the AI reads word for word (older ones are summarized). */
  studioConsultMemoryTurns: z.number().int().min(2).max(60).default(10),
  enterToSend: z.boolean().default(true),
  homeBannerMode: z.enum(["guide", "custom", "hidden"]).default("guide"),
  homeBannerImageUrl: z.string().nullable().default(null),
  homeBannerFocusY: z.number().int().min(0).max(100).default(35),
  homeBannerHeight: z.enum(["compact", "normal", "tall"]).default("normal"),
  homeBannerCaption: z.string().max(120).default(""),
  // Opened by "단계" (Settings): advanced tools stay hidden until the user turns them on.
  unlockRegex: z.boolean().default(false),
  showReasoning: z.boolean().default(false),
  /** How hard reasoning models think before they answer, for every model ("auto" = the model decides). */
  reasoningLevel: z.enum(["auto", "low", "medium", "high"]).default("auto"),
  // Show ₩/$ amounts. Off = token counts only.
  showPrices: z.boolean().default(true),
  // Draw a scene illustration automatically after each new AI reply in RP rooms.
  autoIllustration: z.boolean().default(false),
  /** Model that turns foreign-language replies into Korean (null = the room's own model). */
  translationModelConfigId: z.string().nullable().default(null),
  /**
   * 단계 (Settings): 1 = 정량제처럼 (simple), 2 = 종량제처럼 (every model, prices, values,
   * foreign output), 3 = 프론트엔드 맛보기 (regex, preset blocks, reasoning...).
   */
  featureStage: z.number().int().min(1).max(3).default(2),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

/** Languages a room can ask the AI to write in. The screen shows a Korean translation. */
export const OUTPUT_LANGUAGES = [
  { id: "en", label: "영어", short: "EN", english: "English" },
  { id: "ja", label: "일본어", short: "JA", english: "Japanese" },
  { id: "zh", label: "중국어", short: "ZH", english: "Simplified Chinese" },
] as const;
export type OutputLanguage = "" | (typeof OUTPUT_LANGUAGES)[number]["id"];
export function isOutputLanguage(v: unknown): v is Exclude<OutputLanguage, ""> {
  return OUTPUT_LANGUAGES.some((l) => l.id === v);
}

/** A reply's Korean translation (or why it failed). The AI is always sent the original. */
export interface SwipeTranslation {
  text?: string;
  error?: string;
  /** Language of the original ("" = not known). */
  from: string;
  model?: string;
  at: string;
}

export interface HubCard {
  id: string;
  source: string;
  sourceUrl: string;
  downloadUrl: string | null;
  name: string;
  tagline: string;
  description: string;
  tags: string[];
  avatarUrl: string | null;
  author: string;
  downloads: number;
}

export interface CuratedSite {
  id: string;
  name: string;
  url: string;
  badge: string;
  tip: string;
  supportsInAppSearch: boolean;
}

export const imageProviderKindSchema = z.enum(["pixai", "novelai", "nanogpt"]);
export type ImageProviderKind = z.infer<typeof imageProviderKindSchema>;

export const pixaiLoraSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  modelVersionId: z.string().min(1),
  weight: z.number().min(0.05).max(2).default(0.8),
  enabled: z.boolean().default(true),
});
export type PixaiLora = z.infer<typeof pixaiLoraSchema>;

/** A saved NovelAI art style: the main prompt (artist / style / quality tags) and its negative prompt. */
export const naiStyleSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(40),
  prompt: z.string().max(4000).default(""),
  negativePrompt: z.string().max(4000).default(""),
});
export type NaiStyle = z.infer<typeof naiStyleSchema>;

export const imageGenConfigSchema = z.object({
  activeProvider: imageProviderKindSchema.default("pixai"),
  autoTranslatePrompt: z.boolean().default(true),
  pixai: z
    .object({
      modelVersionId: z.string().default("1861558740588989558"),
      modelName: z.string().default("Tsubaki / 기본 모델"),
      aspectRatio: z.string().default("2:3"),
      samplingSteps: z.number().int().min(0).max(50).default(0),
      cfgScale: z.number().min(0).max(20).default(0),
      samplingMethod: z.string().default("auto"),
      loras: z.array(pixaiLoraSchema).default([]),
      qualityPrefix: z.string().default("masterpiece, best quality, very aesthetic"),
      negativePrompt: z
        .string()
        .default("lowres, bad anatomy, bad hands, text, error, missing fingers, watermark, worst quality, bad quality"),
    })
    .default({}),
  novelai: z
    .object({
      model: z.string().default("nai-diffusion-4-5-full"),
      width: z.number().int().min(512).max(1600).default(832),
      height: z.number().int().min(512).max(1600).default(1216),
      steps: z.number().int().min(10).max(50).default(28),
      scale: z.number().min(1).max(15).default(5),
      sampler: z.string().default("k_euler_ancestral"),
      noiseSchedule: z.string().default("karras"),
      qualityPrefix: z.string().default("very aesthetic, masterpiece, no text"),
      negativePrompt: z
        .string()
        .default("lowres, artistic error, worst quality, bad quality, jpeg artifacts, watermark, signature, text"),
      /** Saved art styles to switch between; picking one copies it into qualityPrefix / negativePrompt. */
      styles: z.array(naiStyleSchema).max(50).default([]),
      activeStyleId: z.string().nullable().default(null),
    })
    .default({}),
  nanogpt: z
    .object({
      model: z.string().default("flux-pro"),
      size: z.string().default("1024x1024"),
      qualityPrefix: z.string().default("high quality anime illustration, detailed lighting"),
      negativePrompt: z.string().default(""),
    })
    .default({}),
});
export type ImageGenConfig = z.infer<typeof imageGenConfigSchema>;

export interface ImageGenPublicConfig extends ImageGenConfig {
  keys: Record<ImageProviderKind, { hasKey: boolean; preview: string }>;
}
