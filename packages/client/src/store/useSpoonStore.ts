import { create } from "zustand";
import type {
  AppSettings,
  Character,
  Chat,
  ChatMode,
  ChatUiComponentState,
  ChatUserNoteState,
  Connection,
  LedgerSummary,
  Lorebook,
  MemoryCard,
  Message,
  ModelConfig,
  Persona,
  Preset,
  ProactiveStatus,
  RegexRule,
  RoomSetup,
  UiComponent,
  UserNote,
} from "@spoon/shared";
import { api } from "./api";
import { rememberBootTheme } from "../lib/bootSplash";

export type PageId = "home" | "chat" | "hub" | "studio" | "library" | "guide" | "migrate" | "settings";

export interface ToastMsg {
  id: string;
  text: string;
}

export interface ConfirmDialogState {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  /** Other ways to go ahead, shown between cancel and confirm; picking one answers with its key. */
  choices?: Array<{ key: string; text: string }>;
  resolve: (ok: boolean | string) => void;
}

export function resolveFontCss(fontFamily: AppSettings["fontFamily"]): string {
  switch (fontFamily) {
    case "paperlogy":
      return "var(--sp-font-paperlogy)";
    case "gyeonggi":
      return "var(--sp-font-gyeonggi)";
    case "sans":
      return "var(--sp-font-sans)";
    default:
      return "var(--sp-font-serif)";
  }
}

interface SpoonState {
  authChecked: boolean;
  authenticated: boolean;
  authEnabled: boolean;
  /** Opened from another device while login is off: the server refuses until a password is set. */
  setupRequired: boolean;
  page: PageId;
  activeChatId: string | null;
  activeChat: Chat | null;
  messages: Message[];
  hasMoreMessages: boolean;
  memories: MemoryCard[];
  chatUserNotes: ChatUserNoteState[];
  chatUiComponents: ChatUiComponentState[];
  proactive: ProactiveStatus | null;

  settings: AppSettings;
  characters: Character[];
  chats: Chat[];
  connections: Connection[];
  models: ModelConfig[];
  personas: Persona[];
  lorebooks: Lorebook[];
  presets: Preset[];
  userNotes: UserNote[];
  uiComponents: UiComponent[];
  regexRules: RegexRule[];
  roomSetups: RoomSetup[];
  ledger: LedgerSummary | null;

  onboardingOpen: boolean;
  receiptMessage: Message | null;
  mobileMenuOpen: boolean;
  editingCharacterId: string | null;
  basicStatusPromptChatId: string | null;
  toasts: ToastMsg[];
  confirmDialog: ConfirmDialogState | null;

  toast: (text: string) => void;
  askConfirm: (opts: Omit<ConfirmDialogState, "resolve">) => Promise<boolean | string>;
  resolveConfirm: (ok: boolean | string) => void;
  setPage: (page: PageId) => void;
  /** Settings tab to open next (from the help page and elsewhere). */
  settingsTab: string | null;
  openSettings: (tab?: string) => void;
  /** Library tab (and lorebook) to show when the library opens next. */
  libraryFocus: { tab: string; id?: string } | null;
  openLibrary: (tab: string, id?: string) => void;
  setOnboardingOpen: (open: boolean) => void;
  setReceiptMessage: (msg: Message | null) => void;
  setMobileMenuOpen: (open: boolean) => void;
  setEditingCharacterId: (id: string | null) => void;
  setBasicStatusPromptChatId: (id: string | null) => void;

  checkAuth: () => Promise<void>;
  bootstrap: () => Promise<void>;
  refreshChats: () => Promise<void>;
  refreshCharacters: () => Promise<void>;
  refreshModels: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  refreshRoomSetups: () => Promise<void>;
  refreshChatUserNotes: (chatId: string) => Promise<void>;
  refreshChatUiComponents: (chatId: string) => Promise<void>;
  refreshLedger: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  openChat: (chatId: string) => Promise<void>;
  /**
   * Refresh a chat's messages only if the user is looking at it right now. Unlike openChat it never
   * switches pages, so a late answer can't pull the user back into a chat they left.
   */
  reloadChat: (chatId: string) => Promise<void>;
  /** Chats whose "자동 삽화" is being drawn right now. */
  illustratingChats: Record<string, boolean>;
  setIllustrating: (chatId: string, on: boolean) => void;
  loadOlderMessages: () => Promise<void>;
  startChatWithCharacter: (characterId: string, mode?: ChatMode, greetingIndex?: number) => Promise<void>;
  uploadImportFile: (file: File) => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "white",
  accent: "coral",
  fontFamily: "serif",
  fontSize: 15,
  lineHeight: 1.85,
  letterSpacing: 0,
  contentWidth: 700,
  textAlign: "left",
  paragraphIndent: false,
  paragraphSpacing: "normal",
  singleNewlineMode: "br",
  highlightDialogue: true,
  autoScroll: true,
  regexDisplayEnabled: true,
  imageDisplay: "show",
  imageAlign: "center",
  exchangeRateKrw: 1400,
  monthlyBudgetKrw: 30000,
  globalProactiveEnabled: true,
  onboardingCompleted: false,
  memoryIntervalTurns: 10,
  memoryRecentShortCount: 5,
  memoryFoldShortCount: 5,
  memoryLongEnabled: true,
  memoryRecentRawLogs: 12,
  memoryMaxTokens: 2500,
  memorySummaryLength: "short",
  memoryCustomInstruction: "",
  memoryModelConfigId: null,
  studioConsultMemoryTurns: 10,
  translationModelConfigId: null,
  featureStage: 2,
  enterToSend: true,
  homeBannerMode: "guide",
  homeBannerImageUrl: null,
  homeBannerFocusY: 35,
  homeBannerHeight: "normal",
  homeBannerCaption: "",
  unlockRegex: false,
  showReasoning: false,
  reasoningLevel: "auto",
  showPrices: true,
  autoIllustration: false,
};

function applyDomTheme(s: AppSettings) {
  rememberBootTheme(s.theme, s.accent);
  document.documentElement.dataset.theme = s.theme;
  document.documentElement.dataset.accent = s.accent;
  document.documentElement.dataset.imgDisplay = s.imageDisplay ?? "show";
  document.documentElement.dataset.imgAlign = s.imageAlign ?? "center";
  document.documentElement.dataset.indent = s.paragraphIndent ? "on" : "off";
  document.documentElement.dataset.paraSpace = s.paragraphSpacing ?? "normal";
  document.documentElement.dataset.textAlign = s.textAlign ?? "left";
}

export const useSpoonStore = create<SpoonState>((set, get) => ({
  authChecked: false,
  authenticated: true,
  authEnabled: false,
  setupRequired: false,
  page: "home",
  activeChatId: null,
  activeChat: null,
  messages: [],
  hasMoreMessages: false,
  memories: [],
  chatUserNotes: [],
  chatUiComponents: [],
  proactive: null,

  settings: DEFAULT_SETTINGS,
  characters: [],
  chats: [],
  connections: [],
  models: [],
  personas: [],
  lorebooks: [],
  presets: [],
  userNotes: [],
  uiComponents: [],
  regexRules: [],
  roomSetups: [],
  ledger: null,

  onboardingOpen: false,
  receiptMessage: null,
  mobileMenuOpen: false,
  editingCharacterId: null,
  basicStatusPromptChatId: null,
  toasts: [],
  confirmDialog: null,

  toast: (text) => {
    const id = `${Date.now()}-${Math.random()}`;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3200);
  },

  askConfirm: (opts) =>
    new Promise<boolean | string>((resolve) => {
      set({ confirmDialog: { ...opts, resolve } });
    }),

  resolveConfirm: (ok) => {
    const cur = get().confirmDialog;
    set({ confirmDialog: null });
    cur?.resolve(ok);
  },

  setPage: (page) => set({ page, mobileMenuOpen: false }),
  settingsTab: null,
  openSettings: (tab) => set({ page: "settings", settingsTab: tab ?? null, mobileMenuOpen: false }),
  libraryFocus: null,
  openLibrary: (tab, id) => set({ page: "library", libraryFocus: { tab, id }, mobileMenuOpen: false }),
  setOnboardingOpen: (open) => set({ onboardingOpen: open }),
  setReceiptMessage: (msg) => set({ receiptMessage: msg }),
  setMobileMenuOpen: (open) => set({ mobileMenuOpen: open }),
  setEditingCharacterId: (id) => set({ editingCharacterId: id }),
  setBasicStatusPromptChatId: (id) => set({ basicStatusPromptChatId: id }),

  checkAuth: async () => {
    const res = await api<{ authenticated: boolean; authEnabled: boolean; setupRequired?: boolean }>("/api/auth/status");
    set({
      authChecked: true,
      authenticated: res.authenticated,
      authEnabled: res.authEnabled,
      setupRequired: Boolean(res.setupRequired),
    });
    if (res.authenticated) {
      await get().bootstrap();
    }
  },

  bootstrap: async () => {
    const [
      settings,
      characters,
      chats,
      connections,
      models,
      personas,
      lorebooks,
      presets,
      userNotes,
      uiComponents,
      regexRules,
      roomSetups,
      ledger,
    ] = await Promise.all([
      api<AppSettings>("/api/settings"),
      api<Character[]>("/api/characters"),
      api<Chat[]>("/api/chats"),
      api<Connection[]>("/api/connections"),
      api<ModelConfig[]>("/api/models"),
      api<Persona[]>("/api/personas"),
      api<Lorebook[]>("/api/lorebooks"),
      api<Preset[]>("/api/presets"),
      api<UserNote[]>("/api/user-notes"),
      api<UiComponent[]>("/api/ui-components"),
      api<RegexRule[]>("/api/regex"),
      api<RoomSetup[]>("/api/room-setups"),
      api<LedgerSummary>("/api/ledger"),
    ]);
    applyDomTheme(settings);
    set({
      settings,
      characters,
      chats,
      connections,
      models,
      personas,
      lorebooks,
      presets,
      userNotes,
      uiComponents,
      regexRules,
      roomSetups,
      ledger,
      onboardingOpen: !settings.onboardingCompleted && connections.length <= 1,
    });
  },

  refreshChats: async () => {
    const chats = await api<Chat[]>("/api/chats");
    set({ chats });
  },

  refreshCharacters: async () => {
    const characters = await api<Character[]>("/api/characters");
    set({ characters });
  },

  refreshModels: async () => {
    const [connections, models] = await Promise.all([
      api<Connection[]>("/api/connections"),
      api<ModelConfig[]>("/api/models"),
    ]);
    set({ connections, models });
  },

  refreshLibrary: async () => {
    const [personas, lorebooks, presets, userNotes, uiComponents, regexRules] = await Promise.all([
      api<Persona[]>("/api/personas"),
      api<Lorebook[]>("/api/lorebooks"),
      api<Preset[]>("/api/presets"),
      api<UserNote[]>("/api/user-notes"),
      api<UiComponent[]>("/api/ui-components"),
      api<RegexRule[]>("/api/regex"),
    ]);
    set({ personas, lorebooks, presets, userNotes, uiComponents, regexRules });
  },

  refreshRoomSetups: async () => {
    const roomSetups = await api<RoomSetup[]>("/api/room-setups");
    set({ roomSetups });
  },

  refreshChatUserNotes: async (chatId) => {
    const chatUserNotes = await api<ChatUserNoteState[]>(`/api/chats/${chatId}/user-notes`);
    set({ chatUserNotes });
  },

  refreshChatUiComponents: async (chatId) => {
    const chatUiComponents = await api<ChatUiComponentState[]>(`/api/chats/${chatId}/ui-components`);
    set({ chatUiComponents });
  },

  refreshLedger: async () => {
    const ledger = await api<LedgerSummary>("/api/ledger");
    set({ ledger });
  },

  updateSettings: async (patch) => {
    const updated = await api<AppSettings>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    applyDomTheme(updated);
    set({ settings: updated });
  },

  openChat: async (chatId) => {
    const [detail, memories, chatUserNotes, chatUiComponents, proactive] = await Promise.all([
      api<{ chat: Chat; messages: Message[]; hasMore: boolean }>(`/api/chats/${chatId}`),
      api<MemoryCard[]>(`/api/chats/${chatId}/memories`),
      api<ChatUserNoteState[]>(`/api/chats/${chatId}/user-notes`),
      api<ChatUiComponentState[]>(`/api/chats/${chatId}/ui-components`),
      api<ProactiveStatus>(`/api/chats/${chatId}/proactive`),
    ]);
    set({
      page: "chat",
      activeChatId: chatId,
      activeChat: detail.chat,
      messages: detail.messages,
      hasMoreMessages: detail.hasMore,
      memories,
      chatUserNotes,
      chatUiComponents,
      proactive,
      mobileMenuOpen: false,
    });
    void get().refreshChats();
  },

  reloadChat: async (chatId) => {
    const { activeChatId, page } = get();
    if (activeChatId !== chatId || page !== "chat") {
      void get().refreshChats();
      return;
    }
    const [detail, memories] = await Promise.all([
      api<{ chat: Chat; messages: Message[]; hasMore: boolean }>(`/api/chats/${chatId}`),
      api<MemoryCard[]>(`/api/chats/${chatId}/memories`),
    ]);
    if (get().activeChatId !== chatId) return;
    set({ activeChat: detail.chat, messages: detail.messages, hasMoreMessages: detail.hasMore, memories });
    void get().refreshChats();
  },

  illustratingChats: {},
  setIllustrating: (chatId, on) =>
    set((st) => {
      const next = { ...st.illustratingChats };
      if (on) next[chatId] = true;
      else delete next[chatId];
      return { illustratingChats: next };
    }),

  loadOlderMessages: async () => {
    const { activeChatId, messages, hasMoreMessages } = get();
    if (!activeChatId || !hasMoreMessages || messages.length === 0) return;
    const oldestSeq = messages[0].seq;
    const detail = await api<{ chat: Chat; messages: Message[]; hasMore: boolean }>(
      `/api/chats/${activeChatId}?beforeSeq=${oldestSeq}&limit=60`
    );
    set((s) => ({
      messages: [...detail.messages, ...s.messages],
      hasMoreMessages: detail.hasMore,
    }));
  },

  startChatWithCharacter: async (characterId, mode, greetingIndex = 0) => {
    try {
      const char = get().characters.find((c) => c.id === characterId);
      const chosenMode = mode ?? char?.defaultMode ?? "rp";
      const created = await api<Chat>("/api/chats", {
        method: "POST",
        body: JSON.stringify({ characterId, mode: chosenMode, greetingIndex }),
      });
      await get().refreshChats();
      await get().openChat(created.id);
      if (chosenMode === "rp") {
        const skip = typeof window !== "undefined" && window.localStorage.getItem("spoon_skip_basic_status_prompt") === "1";
        const basicComp = get().chatUiComponents.find((c) => c.id === "comp-basic-status-html");
        if (!skip && basicComp && !basicComp.attached) {
          set({ basicStatusPromptChatId: created.id });
        }
      }
    } catch (err) {
      get().toast(err instanceof Error ? err.message : "채팅방을 여는 중 오류가 발생했어요.");
    }
  },

  uploadImportFile: async (file) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await api<{ kind: string; id: string; name: string; details: string }>("/api/transfer/import", {
      method: "POST",
      body: fd,
    });
    get().toast(`${res.name}: ${res.details}`);
    // A regex file was brought in on purpose: open the 정규식 tab so its group can be managed.
    if (res.kind === "regex" && !get().settings.unlockRegex) await get().updateSettings({ unlockRegex: true });
    await get().bootstrap();
    if (res.kind === "chat") {
      await get().openChat(res.id);
    }
  },
}));
