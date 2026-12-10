import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  OUTPUT_LANGUAGES,
  inferIconProvider,
  splitTalkBubbles,
  stripHtmlComments,
  usdToKrw,
  type ChatCostEstimate,
  type Message,
  type MessageSwipe,
  type OutputLanguage,
} from "@spoon/shared";
import { api, streamPost } from "../store/api";
import { copyText } from "../lib/clipboard";
import { countReplyChars } from "../lib/charCount";
import { noticeReplyArrived } from "../lib/replyNotice";
import { swipeRightHandlers } from "../lib/swipe";
import { shortConnectionLabels } from "../store/connectionNames";
import { displayRulesForRoom, roomPresetId } from "../store/regexForRoom";
import { resolveFontCss, useSpoonStore } from "../store/useSpoonStore";
import { CharacterAvatar } from "../components/CharacterAvatar";
import { ChatDrawer } from "../components/ChatDrawer";
import { BasicStatusPromptModal, ChatModals, type ChatModalKind } from "../components/ChatModals";
import { CaptureModal } from "../components/CaptureModal";
import { MessageRenderer } from "../components/MessageRenderer";
import {
  ArrowLeftIcon,
  BellIcon,
  BookmarkIcon,
  BookOpenIcon,
  BrainIcon,
  BranchIcon,
  CameraIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CheckIcon,
  CheckSquareIcon,
  CloseIcon,
  ContinueIcon,
  CopyIcon,
  EditIcon,
  FeatherIcon,
  GlobeIcon,
  ImageIcon,
  MenuIcon,
  MessageCircleIcon,
  ProviderIcon,
  ReceiptIcon,
  RefreshIcon,
  ReplyIcon,
  SearchIcon,
  SendIcon,
  StopIcon,
  TrashIcon,
} from "../components/Icons";
import { ModelPopover } from "../components/ModelPopover";
import { OutputLangMenu, outputLangChipLabel } from "../components/OutputLangMenu";
import styles from "./ChatPage.module.css";

const QUICK_REACTIONS = ["❤️", "😂", "🥺", "👍", "✨"];

function formatClock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const ATTACHED_IMAGE_RE = /!\[첨부 이미지\]\(([^)\s]+)\)/g;

type GenAction = "chat" | "regenerate" | "continue" | "impersonate";

/** A picture message from "삽화 그리기" (not a text reply: no regenerate / continue). */
function isIllustrationMsg(msg: Message): boolean {
  const sw = msg.swipes.find((s) => s.id === msg.activeSwipeId) ?? msg.swipes[0];
  return Boolean(sw?.modelName?.startsWith("image:"));
}

/** The 글자수 of an RP reply, under it next to the time. */
function ReplyLength({ text }: { text: string }) {
  const n = useMemo(() => countReplyChars(text), [text]);
  if (n.withSpaces === 0) return null;
  return (
    <span className={styles.charCount} title={`공백 포함 ${n.withSpaces.toLocaleString()}자 · 공백 제외 ${n.noSpaces.toLocaleString()}자`}>
      {n.withSpaces.toLocaleString()}자
    </span>
  );
}

function formatTokens(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** Wait until the page is visible and online again, plus a short pause that grows with each try. */
function waitForReconnect(signal: AbortSignal, attempt: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: number | undefined;
    const finish = () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      signal.removeEventListener("abort", finish);
      if (timer !== undefined) window.clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (timer === undefined && document.visibilityState === "visible" && navigator.onLine !== false) {
        timer = window.setTimeout(finish, Math.min(5000, 500 * attempt));
      }
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    signal.addEventListener("abort", finish);
    check();
  });
}

/** Shown under the user's last message when no AI reply came back (error, stopped, tab closed). */
function UnansweredNotice({
  variant,
  reason,
  disabled,
  onResend,
  onReturnToInput,
}: {
  variant: "novel" | "talk";
  reason: string | null;
  disabled: boolean;
  onResend: () => void;
  onReturnToInput: () => void;
}) {
  return (
    <div className={variant === "talk" ? styles.unansweredTalk : styles.unanswered} role="status">
      <span className={styles.unansweredMark} aria-hidden>
        !
      </span>
      <span className={styles.unansweredText}>
        <span>응답을 받지 못했어요</span>
        {reason && <span className={styles.unansweredReason}>{reason}</span>}
      </span>
      <span className={styles.unansweredBtns}>
        <button className="btn btn-primary btn-sm" onClick={onResend} disabled={disabled} title="이 메시지로 다시 응답 받기">
          <RefreshIcon size={12} />
          <span>{variant === "talk" ? "재전송" : "다시 보내기"}</span>
        </button>
        <button
          className="btn btn-surface btn-sm"
          onClick={onReturnToInput}
          disabled={disabled}
          title="메시지를 지우고 입력창으로 돌려놓기 (고쳐서 다시 보내기)"
        >
          <EditIcon size={12} />
          <span>입력창으로</span>
        </button>
      </span>
    </div>
  );
}

export function ChatPage() {
  const {
    activeChat,
    messages,
    hasMoreMessages,
    loadOlderMessages,
    models,
    connections,
    personas,
    settings,
    regexRules,
    proactive,
    openChat,
    reloadChat,
    illustratingChats,
    refreshChats,
    refreshLedger,
    setPage,
    setReceiptMessage,
    setMobileMenuOpen,
    toast,
    askConfirm,
  } = useSpoonStore();
  const presets = useSpoonStore((s) => s.presets);

  // On-screen regex rules for this room's preset, by message role and how far up from the newest.
  const displayRules = useMemo(
    () => displayRulesForRoom(regexRules, roomPresetId(activeChat, presets)),
    [regexRules, presets, activeChat?.presetId, activeChat?.mode]
  );
  const depthOf = useMemo(() => {
    const m = new Map<string, number>();
    messages.forEach((x, i) => m.set(x.id, messages.length - 1 - i));
    return m;
  }, [messages]);
  const rulesFor = (m: { id: string; role: string }) =>
    displayRules(m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user", depthOf.get(m.id) ?? 0);

  const [input, setInput] = useState("");
  const [instruction, setInstruction] = useState("");
  const [showInstruction, setShowInstruction] = useState(false);
  const [showSelfie, setShowSelfie] = useState(false);
  const [selfieCue, setSelfieCue] = useState("");
  const [selfieBusy, setSelfieBusy] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [streamThinking, setStreamThinking] = useState("");
  /** "translating" while the server turns a foreign-language reply into Korean. */
  const [streamStatus, setStreamStatus] = useState("");
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  /** Swipes whose original (not the Korean translation) is shown. */
  const [originalShown, setOriginalShown] = useState<Record<string, boolean>>({});
  const [translatingIds, setTranslatingIds] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [modalKind, setModalKind] = useState<ChatModalKind>(null);
  const [captureMsgId, setCaptureMsgId] = useState<string | null>(null);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [costEstimate, setCostEstimate] = useState<ChatCostEstimate | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  /** RP reply whose folded tools (copy, continue, capture...) are open on phones. */
  const [openToolsMsgId, setOpenToolsMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  /** The edit box holds the Korean translation, not the original ("번역 고치기"). */
  const [editingTranslation, setEditingTranslation] = useState(false);
  /** Scrolled up away from the newest message: shows the "맨 아래로" button. */
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  // Why the last reply failed in this chat (error text / stopped). Cleared when a reply arrives.
  const [genFailure, setGenFailure] = useState<{ chatId: string; reason: string } | null>(null);
  // "선택 삭제": pick several messages, then delete them together.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  // "추론 보기": reasoning text per swipe id that the user opened (null while loading).
  const [openReasoning, setOpenReasoning] = useState<Record<string, string | null>>({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const draftTimerRef = useRef<number | null>(null);
  // The reply this page is following right now (cancel = stop following; the server keeps writing).
  const followRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false);
  const hiddenAtRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setStreamingState = (on: boolean) => {
    streamingRef.current = on;
    setStreaming(on);
    if (!on) {
      setStreamText("");
      setStreamThinking("");
      setStreamStatus("");
    }
  };

  /**
   * Follow a reply the server is writing for `chatId`: either the one just requested, or (attach)
   * whatever is running there. Replies keep going on the server when the user leaves the chat or
   * the phone sleeps; if the connection drops we re-attach once the page is visible again and get
   * the text so far plus the rest. Returns false when a newer follow took over.
   * Uses only setters, refs and the store's getState, so it is safe to call from effects.
   */
  const followGeneration = async (
    chatId: string,
    first: { path: string; body: Record<string, unknown> },
    knownAction: GenAction | null
  ): Promise<boolean> => {
    followRef.current?.abort();
    const ctrl = new AbortController();
    followRef.current = ctrl;
    let action = knownAction;
    let doneData: Record<string, unknown> | null = null;
    let failReason: string | null = null;
    let stopped = false;
    let unseen: { status: string; action: string; error?: string } | null = null;
    let followed = knownAction !== null;
    let request = first;
    let drops = 0;
    if (knownAction) {
      setStreamingState(true);
    }
    try {
      while (true) {
        const end = await streamPost(
          request.path,
          request.body,
          {
            onStart: (d) => {
              // The user left this room before the reply began: the server has it now, so stop
              // following here (the app will say when it arrives) instead of tracking it unseen.
              if (!mountedRef.current || useSpoonStore.getState().activeChatId !== chatId) {
                ctrl.abort();
                return;
              }
              if (d.action) action = d.action as GenAction;
              followed = true;
              setStreamingState(true);
            },
            onDelta: (t) => setStreamText((prev) => prev + t),
            onThinking: (t) => setStreamThinking((prev) => prev + t),
            onStatus: (s) => setStreamStatus(s),
            onDone: (d) => {
              doneData = d;
            },
            onError: (e) => {
              failReason = e;
            },
            onStopped: () => {
              stopped = true;
            },
            onIdle: (d) => {
              unseen = d.outcome;
            },
          },
          { signal: ctrl.signal }
        );
        if (end === "aborted") return false;
        if (end === "finished") break;
        // The connection dropped mid-reply: wait to be back, then pick the reply up again.
        drops += 1;
        if (drops > 40) {
          failReason = "서버와 연결이 끊겼어요. 답장은 서버에서 계속 쓰고 있을 수 있으니 잠시 뒤 방을 다시 열어 보세요.";
          break;
        }
        await waitForReconnect(ctrl.signal, drops);
        if (ctrl.signal.aborted) return false;
        request = { path: "/api/generation/attach", body: { chatId } };
      }
    } finally {
      if (followRef.current === ctrl) {
        followRef.current = null;
        setStreamingState(false);
      }
    }

    const st = useSpoonStore.getState();
    const missed = unseen as { status: string; action: string; error?: string } | null;
    if (missed) {
      // The reply ended while nobody was watching (the user was in another room or the phone slept).
      action = (missed.action as GenAction) ?? action;
      followed = true;
      if (missed.status === "error") failReason = missed.error || "답장을 받지 못했어요.";
      else if (missed.status === "done") doneData = doneData ?? {};
      else if (missed.status === "stopped") stopped = true;
    }
    if (!followed) return true; // nothing was running in this chat
    const done = doneData as Record<string, unknown> | null;
    if (failReason) st.toast(failReason);
    if (action === "impersonate" && done && typeof done.impersonateText === "string") {
      setInput(done.impersonateText);
      inputRef.current?.focus();
    }
    if (action === "chat") {
      if (done) {
        const chat = st.chats.find((c) => c.id === chatId);
        noticeReplyArrived(chat?.characterName ?? "캐릭터");
      }
      if (done) setGenFailure(null);
      else if (failReason) setGenFailure({ chatId, reason: failReason });
      else if (stopped) setGenFailure({ chatId, reason: "응답을 멈췄어요." });
      // Followed a reply but its result is gone (the server restarted midway).
      else setGenFailure({ chatId, reason: "답장이 중간에 끊겼어요. 서버가 다시 시작됐을 수 있어요." });
    }
    if (done && done.illustrating === true) st.setIllustrating(chatId, true);
    await st.reloadChat(chatId).catch(() => {});
    if (done) void st.refreshLedger().catch(() => {});
    return true;
  };

  // Opening a chat: pick up a reply still being written there (or one that finished while away),
  // and see whether its illustration is still being drawn.
  useEffect(() => {
    const chatId = activeChat?.id;
    if (!chatId) return;
    setStreamingState(false);
    void followGeneration(chatId, { path: "/api/generation/attach", body: { chatId } }, null);
    void api<{ status: string } | null>(`/api/chats/${chatId}/illustration`)
      .then((s) => useSpoonStore.getState().setIllustrating(chatId, s?.status === "running"))
      .catch(() => {});
    return () => {
      // Leaving the chat only stops following; the reply keeps going on the server.
      followRef.current?.abort();
      followRef.current = null;
    };
  }, [activeChat?.id]);

  // Back from another app or tab after a while: the old connection may be silently dead, so
  // re-attach (the server replays the text so far, nothing is lost or doubled).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenFor = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = null;
      const chatId = useSpoonStore.getState().activeChatId;
      if (chatId && streamingRef.current && hiddenFor > 4000) {
        void followGeneration(chatId, { path: "/api/generation/attach", body: { chatId } }, null);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // While an illustration is being drawn, check now and then in case its finish event was missed.
  const illustratingHere = Boolean(activeChat?.id && illustratingChats[activeChat.id]);
  useEffect(() => {
    const chatId = activeChat?.id;
    if (!chatId || !illustratingHere) return;
    const timer = window.setInterval(() => {
      void api<{ status: string } | null>(`/api/chats/${chatId}/illustration`)
        .then((s) => {
          if (s?.status !== "running") {
            useSpoonStore.getState().setIllustrating(chatId, false);
            if (s?.status === "done") void useSpoonStore.getState().reloadChat(chatId);
          }
        })
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeChat?.id, illustratingHere]);

  useEffect(() => {
    setInput(activeChat?.draft ?? "");
    setReplyTo(null);
    setEditingMsgId(null);
    setSearchOpen(false);
    setSearchQuery("");
    setAttachedImages([]);
    setSelectMode(false);
    setSelectedIds(new Set());
  }, [activeChat?.id]);

  useEffect(() => {
    if (!settings.autoScroll && streamText) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeChat?.id, messages.length, streamText, settings.autoScroll]);

  const onChatScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const away = el.scrollHeight - el.scrollTop - el.clientHeight > 320;
    if (away !== awayFromBottom) setAwayFromBottom(away);
  };
  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => {
    if (!activeChat?.id) return;
    let cancelled = false;
    void api<ChatCostEstimate>(
      `/api/chats/${activeChat.id}/cost-estimate${activeChat.modelConfigId ? `?modelConfigId=${encodeURIComponent(activeChat.modelConfigId)}` : ""}`
    )
      .then((est) => {
        if (!cancelled) setCostEstimate(est);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    activeChat?.id,
    activeChat?.modelConfigId,
    activeChat?.mode,
    activeChat?.userNote,
    activeChat?.memoryEnabled,
    activeChat?.updatedAt,
    messages.length,
    settings.exchangeRateKrw,
    settings.memoryRecentRawLogs,
    settings.memoryRecentShortCount,
    settings.memoryMaxTokens,
    settings.memoryLongEnabled,
  ]);

  if (!activeChat) {
    return (
      <div className={styles.emptyState}>
        <p>선택된 채팅방이 없습니다.</p>
        <button className="btn btn-primary" onClick={() => setPage("home")}>
          홈으로 가기
        </button>
      </div>
    );
  }

  const currentModel =
    models.find((m) => m.id === activeChat.modelConfigId) ?? models.find((m) => m.isDefaultChat) ?? models[0];
  const currentPersona =
    personas.find((p) => p.id === activeChat.personaId) ?? personas.find((p) => p.isDefault) ?? personas[0];
  // With several API keys, say which one this room's model goes through.
  const currentConnLabel =
    currentModel && connections.filter((c) => c.provider !== "demo").length > 1
      ? (shortConnectionLabels(connections).get(currentModel.connectionId) ?? "")
      : "";
  const isTalk = activeChat.mode === "talk";

  /** 셀카받기: the character sends a photo of themselves, drawn from their 외형 tab and the chat. */
  const takeSelfie = async () => {
    const chatId = activeChat.id;
    setSelfieBusy(true);
    try {
      await api(`/api/chats/${chatId}/selfie`, { method: "POST", body: JSON.stringify({ prompt: selfieCue.trim() }) });
      setSelfieCue("");
      setShowSelfie(false);
      if (useSpoonStore.getState().activeChat?.id === chatId) await openChat(chatId);
      void refreshChats();
    } catch (e) {
      toast(e instanceof Error ? e.message : "셀카를 받지 못했어요");
    } finally {
      setSelfieBusy(false);
    }
  };

  const saveDraftDebounced = (val: string) => {
    if (draftTimerRef.current) window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => {
      void api(`/api/chats/${activeChat.id}`, { method: "PATCH", body: JSON.stringify({ draft: val }) }).catch(() => {});
    }, 500);
  };

  const runGeneration = async (action: GenAction, targetMessageId?: string, overrideInstruction?: string) => {
    const chatId = activeChat.id;
    const body = {
      chatId,
      action,
      targetMessageId,
      instruction: overrideInstruction ?? (instruction.trim() || undefined),
      modelConfigId: currentModel?.id,
    };
    if (instruction.trim()) {
      setInstruction("");
      setShowInstruction(false);
    }
    await followGeneration(chatId, { path: "/api/generation/stream", body }, action);
  };

  const handleAttachImageFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (list.length === 0) return;
    setUploadingImage(true);
    try {
      const uploaded: string[] = [];
      for (const file of list.slice(0, 4 - attachedImages.length)) {
        const fd = new FormData();
        fd.append("file", file);
        const res = await api<{ url: string }>("/api/assets", { method: "POST", body: fd });
        uploaded.push(res.url);
      }
      if (uploaded.length > 0) {
        setAttachedImages((prev) => [...prev, ...uploaded].slice(0, 4));
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "이미지 업로드 실패");
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSend = async () => {
    if (streaming) {
      await api("/api/generation/stop", { method: "POST", body: JSON.stringify({ chatId: activeChat.id }) }).catch((e) =>
        toast(e instanceof Error ? e.message : "멈추지 못했어요")
      );
      return;
    }
    const text = input.trim();
    const imgMarkdown = attachedImages.map((u) => `![첨부 이미지](${u})`).join("\n\n");
    const combined = [imgMarkdown, text].filter(Boolean).join("\n\n");

    if (!combined) {
      // Empty send -> continue or generate reply
      const last = messages[messages.length - 1];
      if (last && last.role === "assistant" && !isIllustrationMsg(last)) {
        await runGeneration("continue", last.id);
      } else {
        await runGeneration("chat");
      }
      return;
    }

    const prevImages = attachedImages;
    const prevReplyTo = replyTo;
    setInput("");
    setAttachedImages([]);
    const replyId = replyTo?.id ?? null;
    setReplyTo(null);
    // Show the "writing" state right away so the just-sent message never flashes as unanswered.
    setStreamingState(true);
    try {
      await api(`/api/chats/${activeChat.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ role: "user", content: combined, replyToId: replyId }),
      });
    } catch (e) {
      // The message never reached the server: give it back instead of losing it.
      setStreamingState(false);
      setInput(input);
      setAttachedImages(prevImages);
      setReplyTo(prevReplyTo);
      const reason = e instanceof Error && e.message !== "Failed to fetch" ? e.message : "서버에 연결하지 못했어요.";
      toast(`메시지를 보내지 못했어요. 입력창에 그대로 남겨 뒀어요. (${reason})`);
      return;
    }
    // reloadChat (not openChat): if the user already left this room, don't pull them back.
    await reloadChat(activeChat.id);
    await runGeneration("chat");
  };

  /** Ask for a reply again to the user's last, unanswered message (no duplicate message is created). */
  const handleResend = async () => {
    if (streaming) return;
    await runGeneration("chat");
  };

  /** Remove the unanswered message and put its text and images back into the composer to edit. */
  const handleReturnToInput = async (msg: Message) => {
    if (streaming) return;
    const images = [...msg.content.matchAll(ATTACHED_IMAGE_RE)].map((m) => m[1]);
    const text = msg.content.replace(ATTACHED_IMAGE_RE, "").trim();
    try {
      await api(`/api/messages/${msg.id}?discard=true`, { method: "DELETE" });
    } catch (e) {
      toast(e instanceof Error ? e.message : "메시지를 되돌리지 못했어요");
      return;
    }
    const nextInput = input.trim() ? `${text}\n\n${input}` : text;
    setInput(nextInput);
    saveDraftDebounced(nextInput);
    if (images.length > 0) setAttachedImages((prev) => [...images, ...prev].slice(0, 4));
    setGenFailure(null);
    await openChat(activeChat.id);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const toggleReasoning = (swipeId: string) => {
    if (swipeId in openReasoning) {
      setOpenReasoning((prev) => {
        const next = { ...prev };
        delete next[swipeId];
        return next;
      });
      return;
    }
    setOpenReasoning((prev) => ({ ...prev, [swipeId]: null }));
    void api<{ reasoning: string }>(`/api/swipes/${swipeId}/reasoning`)
      .then((r) => setOpenReasoning((prev) => (swipeId in prev ? { ...prev, [swipeId]: r.reasoning || "(저장된 추론이 없어요)" } : prev)))
      .catch((e) => {
        toast(e instanceof Error ? e.message : "추론을 불러오지 못했어요");
        setOpenReasoning((prev) => {
          const next = { ...prev };
          delete next[swipeId];
          return next;
        });
      });
  };

  // ---- Foreign-language replies: the AI writes in another language, the screen shows Korean ----
  const canTranslate = settings.featureStage >= 2 || Boolean(activeChat?.outputLang);

  // How full the room for sent text is, drawn as a thin line under the model button.
  const ctxGauge = (() => {
    const ctx = costEstimate?.context;
    if (!ctx || ctx.limitTokens <= 0 || costEstimate.priceSource === "demo") return null;
    const pct = Math.min(100, Math.round((ctx.usedTokens / ctx.limitTokens) * 100));
    const dropped =
      ctx.droppedMessages > 0 ? `\n자리가 모자라 오래된 메시지 ${ctx.droppedMessages}개는 이번에 보내지 않아요.` : "";
    return {
      pct,
      level: pct >= 95 || ctx.droppedMessages > 0 ? "full" : pct >= 75 ? "high" : "ok",
      title: `컨텍스트 ${pct}% 사용 (약 ${ctx.usedTokens.toLocaleString()} / ${ctx.limitTokens.toLocaleString()} 토큰)${dropped}`,
    };
  })();

  /** What the reply shows: its Korean translation unless the user asked for the original. */
  const shownText = (msg: Message, swipe: MessageSwipe | undefined) => {
    const tr = swipe?.translation;
    return msg.role === "assistant" && swipe && tr?.text && !originalShown[swipe.id] ? tr.text : msg.content;
  };

  const setOutputLang = async (lang: OutputLanguage) => {
    if (!activeChat) return;
    setLangMenuOpen(false);
    if (lang === activeChat.outputLang) return;
    try {
      await api(`/api/chats/${activeChat.id}`, { method: "PATCH", body: JSON.stringify({ outputLang: lang }) });
      await openChat(activeChat.id);
      const l = OUTPUT_LANGUAGES.find((x) => x.id === lang);
      toast(l ? `다음 답부터 ${l.label}로 받고, 화면엔 한국어 번역을 보여 드려요.` : "다음 답부터 한국어로 바로 받아요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "출력 언어를 바꾸지 못했어요");
    }
  };

  const translateMsg = async (msg: Message) => {
    if (!activeChat || translatingIds[msg.id]) return;
    setTranslatingIds((prev) => ({ ...prev, [msg.id]: true }));
    try {
      await api(`/api/messages/${msg.id}/translate`, {
        method: "POST",
        body: JSON.stringify({ from: activeChat.outputLang || undefined }),
      });
      setOriginalShown((prev) => {
        const next = { ...prev };
        delete next[msg.activeSwipeId];
        return next;
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "번역하지 못했어요");
    } finally {
      setTranslatingIds((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      await reloadChat(activeChat.id).catch(() => {});
      void useSpoonStore.getState().refreshLedger().catch(() => {});
    }
  };

  /** "원문 보기 / 번역 보기" line above a translated reply, or "번역 다시" after a failure. */
  const translationBar = (msg: Message, swipe: MessageSwipe | undefined, isEditing = false) => {
    if (msg.role !== "assistant" || !swipe) return null;
    if (isEditing) {
      return editingTranslation ? (
        <div className={styles.trBar} role="status">
          <GlobeIcon size={12} /> 번역만 고치는 중이에요. AI가 읽는 원문은 그대로 둬요.
        </div>
      ) : null;
    }
    if (translatingIds[msg.id]) {
      return (
        <div className={styles.trBar} role="status">
          <GlobeIcon size={12} /> 한국어로 옮기는 중...
        </div>
      );
    }
    const tr = swipe.translation;
    if (!tr) return null;
    if (tr.error) {
      return (
        <div className={`${styles.trBar} ${styles.trBarWarn}`}>
          <GlobeIcon size={12} />
          <span title={tr.error}>번역하지 못했어요</span>
          <button type="button" onClick={() => void translateMsg(msg)} disabled={streaming}>
            번역 다시
          </button>
        </div>
      );
    }
    const orig = Boolean(originalShown[swipe.id]);
    const from = OUTPUT_LANGUAGES.find((l) => l.id === tr.from)?.label;
    return (
      <div className={styles.trBar}>
        <GlobeIcon size={12} />
        <span>{orig ? `${from ?? "외국어"} 원문` : `${from ? `${from} → ` : ""}한국어 번역`}</span>
        <button type="button" onClick={() => setOriginalShown((prev) => ({ ...prev, [swipe.id]: !orig }))}>
          {orig ? "번역 보기" : "원문 보기"}
        </button>
        {!orig && (
          <button
            type="button"
            disabled={streaming}
            title="원문은 그대로 두고 화면에 보이는 한국어만 고쳐요"
            onClick={() => {
              setEditingTranslation(true);
              setEditDraft(tr.text ?? "");
              setEditingMsgId(msg.id);
            }}
          >
            번역 고치기
          </button>
        )}
      </div>
    );
  };

  const reasoningPanel = (swipeId: string | undefined) => {
    if (!swipeId || !settings.showReasoning || !(swipeId in openReasoning)) return null;
    const text = openReasoning[swipeId];
    return (
      <div className={styles.reasoningBox}>
        <div className={styles.reasoningHead}>
          <BrainIcon size={12} /> AI가 답하기 전에 생각한 내용
        </div>
        <div className={styles.reasoningText}>{text === null ? "불러오는 중..." : text}</div>
      </div>
    );
  };

  const previewOf = (msg: Message) => {
    const text = stripHtmlComments(msg.content).replace(ATTACHED_IMAGE_RE, "[사진]").replace(/\s+/g, " ").trim();
    if (!text) return "(빈 메시지)";
    return text.length > 40 ? `${text.slice(0, 40)}…` : text;
  };

  /**
   * A message's trash button. Asks first, and offers the wider and narrower ways to delete:
   * every later message too, or (for a reply with several swipes) just the swipe on screen.
   * Whatever goes can be put back from the room's trash for 30 days.
   */
  const handleDeleteMessage = async (msg: Message) => {
    const idx = messages.findIndex((m) => m.id === msg.id);
    const fromHere = idx >= 0 ? messages.length - idx : 1;
    const swipeNo = msg.swipes.findIndex((s) => s.id === msg.activeSwipeId) + 1;
    const canDropSwipe = msg.role === "assistant" && msg.seq > 1 && msg.swipes.length > 1 && swipeNo > 0;
    const answer = await askConfirm({
      title: "메시지 삭제",
      message: `이 메시지를 삭제할까요?\n“${previewOf(msg)}”\n\n지운 메시지는 휴지통에 30일 동안 남아요.\n방 메뉴(☰) › 설정 › 휴지통에서 되살릴 수 있어요.`,
      confirmText: canDropSwipe ? "메시지 통째로 삭제" : "이 메시지만 삭제",
      choices: [
        ...(canDropSwipe ? [{ key: "swipe", text: `이 답만 삭제 (${swipeNo}/${msg.swipes.length})` }] : []),
        ...(fromHere > 1 ? [{ key: "after", text: `이후 전부 삭제 (${fromHere}개)` }] : []),
      ],
      danger: true,
    });
    if (!answer) return;
    try {
      if (answer === "swipe") await api(`/api/swipes/${msg.activeSwipeId}`, { method: "DELETE" });
      else await api(`/api/messages/${msg.id}${answer === "after" ? "?cascade=true" : ""}`, { method: "DELETE" });
    } catch (e) {
      toast(e instanceof Error ? e.message : "메시지를 삭제하지 못했어요");
      return;
    }
    await openChat(activeChat.id);
    toast(
      answer === "swipe"
        ? "이 답만 휴지통으로 옮겼어요"
        : answer === "after"
          ? `메시지 ${fromHere}개를 휴지통으로 옮겼어요`
          : "메시지를 휴지통으로 옮겼어요"
    );
  };

  const startSelectMode = () => {
    if (streaming) return;
    setEditingMsgId(null);
    setReactionTargetId(null);
    setModelPopoverOpen(false);
    setSelectedIds(new Set());
    setSelectMode(true);
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDeleteSelected = async () => {
    const ids = messages.filter((m) => selectedIds.has(m.id)).map((m) => m.id);
    if (ids.length === 0) return;
    const ok = await askConfirm({
      title: "선택한 메시지 삭제",
      message: `메시지 ${ids.length}개를 삭제할까요?\n지운 메시지는 휴지통에 30일 동안 남아요.`,
      confirmText: `${ids.length}개 삭제`,
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      const res = await api<{ deleted: number }>(`/api/chats/${activeChat.id}/messages/delete`, {
        method: "POST",
        body: JSON.stringify({ ids }),
      });
      exitSelectMode();
      await openChat(activeChat.id);
      toast(`메시지 ${res.deleted}개를 휴지통으로 옮겼어요`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "메시지를 삭제하지 못했어요");
    } finally {
      setDeleting(false);
    }
  };

  /** In "선택 삭제" mode every message becomes one big checkbox; its own buttons are switched off. */
  const wrapSelectable = (msg: Message, node: React.ReactElement) => {
    if (!selectMode) return node;
    const checked = selectedIds.has(msg.id);
    return (
      <div
        key={msg.id}
        role="checkbox"
        aria-checked={checked}
        aria-label={`${msg.senderName}: ${previewOf(msg)}`}
        tabIndex={0}
        className={`${styles.selectRow} ${checked ? styles.selectRowOn : ""}`}
        onClick={() => toggleSelected(msg.id)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            toggleSelected(msg.id);
          }
        }}
      >
        <span className={styles.selectCheck} aria-hidden>
          {checked && <CheckIcon size={13} />}
        </span>
        <div className={styles.selectBody}>{node}</div>
      </div>
    );
  };

  const lastMessage = messages[messages.length - 1];
  // Every send asks for a reply, so a user message at the very end means that reply never arrived.
  const unansweredMsgId = !streaming && lastMessage?.role === "user" ? lastMessage.id : null;
  const unansweredReason = genFailure && genFailure.chatId === activeChat.id ? genFailure.reason || null : null;

  const insertSnippet = (left: string, right: string) => {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart ?? input.length;
    const end = el.selectionEnd ?? input.length;
    const selected = input.slice(start, end);
    const next = input.slice(0, start) + left + selected + right + input.slice(end);
    setInput(next);
    saveDraftDebounced(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + left.length + selected.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const switchSwipe = async (msg: Message, delta: number) => {
    if (msg.swipes.length <= 1) return;
    const idx = msg.swipes.findIndex((s) => s.id === msg.activeSwipeId);
    const nextIdx = (idx + delta + msg.swipes.length) % msg.swipes.length;
    await api(`/api/messages/${msg.id}`, {
      method: "PATCH",
      body: JSON.stringify({ activeSwipeId: msg.swipes[nextIdx].id }),
    });
    await openChat(activeChat.id);
  };

  const toggleReaction = async (msg: Message, emoji: string) => {
    const exists = msg.reactions.includes(emoji);
    const next = exists ? msg.reactions.filter((r) => r !== emoji) : [...msg.reactions, emoji];
    await api(`/api/messages/${msg.id}`, {
      method: "PATCH",
      body: JSON.stringify({ reactions: next }),
    });
    setReactionTargetId(null);
    await openChat(activeChat.id);
  };

  const handleSaveEdit = async (msgId: string) => {
    await api(`/api/messages/${msgId}`, {
      method: "PATCH",
      body: JSON.stringify(editingTranslation ? { translationText: editDraft } : { content: editDraft }),
    });
    setEditingMsgId(null);
    await openChat(activeChat.id);
    toast(editingTranslation ? "번역을 고쳤어요. 원문은 그대로예요." : "메시지를 수정했어요");
  };

  const handleBranchAt = async (msg: Message) => {
    const created = await api<{ id: string; title: string }>(`/api/chats/${activeChat.id}/branch`, {
      method: "POST",
      body: JSON.stringify({ upToSeq: msg.seq }),
    });
    await refreshChats();
    await openChat(created.id);
    toast(`이 지점에서 분기 방을 만들었어요!`);
  };

  const handleSelectModel = async (modelId: string) => {
    await api(`/api/chats/${activeChat.id}`, {
      method: "PATCH",
      body: JSON.stringify({ modelConfigId: modelId }),
    });
    await openChat(activeChat.id);
    const m = models.find((x) => x.id === modelId);
    if (m) toast(`모델을 ${m.displayName}(으)로 변경했어요`);
  };

  const visibleMessages = searchQuery.trim()
    ? messages.filter((m) => m.content.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : messages;
  const bookmarkedCount = messages.filter((m) => m.bookmarked).length;
  const selectedCount = messages.filter((m) => selectedIds.has(m.id)).length;
  const allVisibleSelected = visibleMessages.length > 0 && visibleMessages.every((m) => selectedIds.has(m.id));

  const jumpToMessage = (msgId: string) => {
    setSearchQuery("");
    setSearchOpen(false);
    requestAnimationFrame(() => {
      const target = scrollRef.current?.querySelector(`[data-msg-id="${msgId}"]`) as HTMLElement | null;
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.style.transition = "box-shadow 0.3s ease";
        target.style.boxShadow = "0 0 0 3px var(--sp-accent-soft)";
        window.setTimeout(() => {
          target.style.boxShadow = "";
        }, 1600);
      }
    });
  };

  const novelStyle: React.CSSProperties = {
    fontFamily: isTalk ? "var(--sp-font-sans)" : resolveFontCss(settings.fontFamily),
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing ?? 0}em`,
  };

  return (
    <div
      className={styles.page}
      style={{ background: isTalk ? "var(--sp-talk-bg)" : "var(--sp-chat-bg)" }}
      onClick={() => {
        if (modelPopoverOpen) setModelPopoverOpen(false);
        if (reactionTargetId) setReactionTargetId(null);
      }}
    >
      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)}>
            <MenuIcon size={18} />
          </button>
          <button className="btn btn-ghost btn-icon desktop-only" onClick={() => setPage("home")} title="홈으로">
            <ArrowLeftIcon size={17} />
          </button>
          <CharacterAvatar
            name={activeChat.characterName}
            avatarUrl={activeChat.characterAvatar}
            accentColor={activeChat.characterAccent}
            size={36}
          />
          <div className={styles.titleBlock}>
            <div className={styles.titleTop}>
              <strong>{activeChat.characterName}</strong>
              <span className="badge">{activeChat.title}</span>
              {isTalk && proactive?.enabled && (
                <span className="badge badge-accent" title="선톡 켜짐">
                  <BellIcon size={11} />
                  <span>선톡 ON</span>
                </span>
              )}
            </div>
            <div className={styles.titleSub}>
              {currentPersona?.name ?? "유저"} · {currentModel?.displayName ?? "연습 엔진"}
              {currentConnLabel && ` (${currentConnLabel})`}
            </div>
          </div>
        </div>

        <div className={styles.headerRight}>
          <span className={`badge badge-accent ${styles.sessionBadge}`} title="롤플과 톡은 별도 세션으로 분리되어 관리됩니다">
            {isTalk ? <MessageCircleIcon size={12} /> : <BookOpenIcon size={12} />}
            <span>{isTalk ? "톡 세션" : "롤플 세션"}</span>
          </span>
          <button
            className="btn btn-ghost btn-icon"
            onClick={() => (selectMode ? exitSelectMode() : startSelectMode())}
            disabled={!selectMode && (streaming || messages.length === 0)}
            title={selectMode ? "선택 삭제 끝내기" : "선택 삭제 (여러 메시지 골라서 지우기)"}
            aria-pressed={selectMode}
            style={{ color: selectMode ? "var(--sp-accent)" : undefined }}
          >
            <CheckSquareIcon size={17} />
          </button>
          <button
            className="btn btn-ghost btn-icon"
            onClick={() => setModalKind("bookmarks")}
            title={`북마크 모아보기 (${bookmarkedCount}개)`}
            style={{ color: bookmarkedCount > 0 ? "var(--sp-accent)" : undefined }}
          >
            <BookmarkIcon size={17} filled={bookmarkedCount > 0} />
          </button>
          <button
            className="btn btn-ghost btn-icon"
            onClick={() => setSearchOpen((v) => !v)}
            title="대화 내용 검색"
          >
            <SearchIcon size={17} />
          </button>
          <button className="btn btn-surface btn-icon" onClick={() => setDrawerOpen(true)} title="대화 설정">
            <MenuIcon size={17} />
          </button>
        </div>
      </header>

      {/* Optional in-chat search bar */}
      {searchOpen && (
        <div className={styles.searchBar}>
          <SearchIcon size={14} />
          <input
            className={styles.searchField}
            placeholder="이 채팅방에서 대화 내용 찾기..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            autoFocus
          />
          {searchQuery && (
            <span className="badge">{visibleMessages.length}건</span>
          )}
        </div>
      )}

      {/* Messages Scroll Surface */}
      {/* Phones: swiping left → right over the chat opens the room menu too. */}
      <div ref={scrollRef} className={styles.scrollArea} onScroll={onChatScroll} {...swipeRightHandlers(() => setDrawerOpen(true), !drawerOpen && !selectMode)}>
        <div
          className={isTalk ? styles.talkCol : styles.novelCol}
          style={isTalk ? undefined : { maxWidth: `${settings.contentWidth || 700}px` }}
        >
          {hasMoreMessages && (
            <div style={{ textAlign: "center" }}>
              <button className="btn btn-surface btn-pill btn-sm" onClick={() => void loadOlderMessages()}>
                이전 대화 더 불러오기
              </button>
            </div>
          )}

          {visibleMessages.map((msg) => {
            const activeSwipe = msg.swipes.find((s) => s.id === msg.activeSwipeId) ?? msg.swipes[0];
            const swipeIdx = Math.max(0, msg.swipes.findIndex((s) => s.id === msg.activeSwipeId));
            const rawKrw = (activeSwipe?.costUsd ?? 0) * (settings.exchangeRateKrw || 1400);
            const krwText = !settings.showPrices
              ? `${formatTokens((activeSwipe?.inputTokens ?? 0) + (activeSwipe?.outputTokens ?? 0))} 토큰`
              : rawKrw <= 0
                ? "₩0"
                : rawKrw < 1
                  ? `₩${rawKrw.toFixed(1)}`
                  : `₩${Math.round(rawKrw).toLocaleString()}`;
            const isPicture = isIllustrationMsg(msg);
            const canShowReasoning = settings.showReasoning && msg.role === "assistant" && Boolean(activeSwipe?.hasReasoning);
            const quotedMsg = msg.replyToId ? messages.find((x) => x.id === msg.replyToId) : null;
            const isEditing = editingMsgId === msg.id;

            // ===== TALK (CONVO) MODE RENDERING =====
            if (isTalk) {
              const isUser = msg.role === "user";
              // Hidden <!-- notes --> go first, so they never leave an empty bubble behind.
              const bubbles = splitTalkBubbles(stripHtmlComments(shownText(msg, activeSwipe)));
              return wrapSelectable(msg, (
                <div key={msg.id} data-msg-id={msg.id} className={`${styles.talkRow} ${isUser ? styles.talkRowUser : styles.talkRowAi}`}>
                  {!isUser && (
                    <CharacterAvatar
                      name={activeChat.characterName}
                      avatarUrl={activeChat.characterAvatar}
                      accentColor={activeChat.characterAccent}
                      size={34}
                    />
                  )}
                  <div className={styles.talkStack}>
                    {!isUser && (
                      <div className={styles.talkSenderLine}>
                        <span>{msg.senderName}</span>
                        {msg.isProactive && (
                          <span className="badge badge-accent">
                            <BellIcon size={10} /> 선톡
                          </span>
                        )}
                      </div>
                    )}

                    {quotedMsg && (
                      <div className={styles.replyQuote}>
                        <strong>{quotedMsg.senderName}에게 답장:</strong> {quotedMsg.content.slice(0, 50)}
                      </div>
                    )}

                    {reasoningPanel(activeSwipe?.id)}
                    {translationBar(msg, activeSwipe, isEditing)}

                    {isEditing ? (
                      <div className={styles.editBox}>
                        <textarea
                          className="textarea"
                          rows={3}
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                        />
                        <div className={styles.editBtns}>
                          <button className="btn btn-surface btn-sm" onClick={() => setEditingMsgId(null)}>
                            취소
                          </button>
                          <button className="btn btn-primary btn-sm" onClick={() => void handleSaveEdit(msg.id)}>
                            저장
                          </button>
                        </div>
                      </div>
                    ) : (
                      bubbles.map((b, bi) => (
                        <div
                          key={bi}
                          className={`${styles.talkBubble} ${isUser ? styles.bubbleUser : styles.bubbleAi}`}
                        >
                          <MessageRenderer content={b} highlightDialogue={false} />
                        </div>
                      ))
                    )}

                    {msg.id === unansweredMsgId && !isEditing && (
                      <UnansweredNotice
                        variant="talk"
                        reason={unansweredReason}
                        disabled={streaming}
                        onResend={() => void handleResend()}
                        onReturnToInput={() => void handleReturnToInput(msg)}
                      />
                    )}

                    {/* Reactions & Talk Footer */}
                    <div className={`${styles.talkFoot} ${isUser ? styles.talkFootUser : ""}`}>
                      <span>{formatClock(msg.createdAt)}</span>
                      {msg.reactions.length > 0 && (
                        <span className={styles.reactionList}>
                          {msg.reactions.map((r) => (
                            <button key={r} className={styles.reactionPill} onClick={() => void toggleReaction(msg, r)}>
                              {r}
                            </button>
                          ))}
                        </span>
                      )}
                      <div className={styles.talkHoverTools}>
                        <button onClick={() => setReplyTo(msg)} title="답장">
                          <ReplyIcon size={12} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setReactionTargetId(reactionTargetId === msg.id ? null : msg.id);
                          }}
                          title="반응"
                        >
                          +
                        </button>
                        <button
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditingTranslation(false);
                            setEditDraft(msg.content);
                          }}
                          title="수정"
                        >
                          <EditIcon size={12} />
                        </button>
                        {!isUser && !isPicture && (
                          <button onClick={() => void runGeneration("regenerate", msg.id)} disabled={streaming} title="다시 받기">
                            <RefreshIcon size={12} />
                          </button>
                        )}
                        {canShowReasoning && activeSwipe && (
                          <button
                            onClick={() => toggleReasoning(activeSwipe.id)}
                            title="추론 보기"
                            style={{ color: activeSwipe.id in openReasoning ? "var(--sp-accent)" : undefined }}
                          >
                            <BrainIcon size={12} />
                          </button>
                        )}
                        {!isUser && !isPicture && canTranslate && (
                          <button
                            onClick={() => void translateMsg(msg)}
                            disabled={streaming || Boolean(translatingIds[msg.id])}
                            title={activeSwipe?.translation?.text ? "다시 번역하기" : "한국어로 번역하기"}
                          >
                            <GlobeIcon size={12} />
                          </button>
                        )}
                        <button
                          onClick={() => setCaptureMsgId(msg.id)}
                          title="장면 캡쳐 (PNG 저장)"
                        >
                          <CameraIcon size={12} />
                        </button>
                        <button
                          onClick={async () => {
                            await api(`/api/messages/${msg.id}`, {
                              method: "PATCH",
                              body: JSON.stringify({ bookmarked: !msg.bookmarked }),
                            });
                            await openChat(activeChat.id);
                          }}
                          title="북마크"
                          style={{ color: msg.bookmarked ? "var(--sp-accent)" : undefined }}
                        >
                          <BookmarkIcon size={12} filled={msg.bookmarked} />
                        </button>
                        {!isUser && activeSwipe && (activeSwipe.inputTokens > 0 || activeSwipe.outputTokens > 0) && (
                          <button onClick={() => setReceiptMessage(msg)} title={settings.showPrices ? "비용 영수증" : "사용 토큰 보기"}>
                            <ReceiptIcon size={12} />
                          </button>
                        )}
                        <button onClick={() => void handleDeleteMessage(msg)} title="삭제">
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>

                    {reactionTargetId === msg.id && (
                      <div className={styles.reactionPicker} onClick={(e) => e.stopPropagation()}>
                        {QUICK_REACTIONS.map((em) => (
                          <button key={em} onClick={() => void toggleReaction(msg, em)}>
                            {em}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ));
            }

            // ===== NOVEL (RP) MODE RENDERING =====
            if (msg.role === "user") {
              return wrapSelectable(msg, (
                <div key={msg.id} data-msg-id={msg.id} className={styles.novelUserCard}>
                  <div className={styles.novelUserHead}>
                    <strong>{msg.senderName}</strong>
                    <div className={styles.msgActions}>
                      <button
                        onClick={() => setCaptureMsgId(msg.id)}
                        title="장면 캡쳐 (PNG 저장)"
                      >
                        <CameraIcon size={13} />
                      </button>
                      <button
                        onClick={() => {
                          setEditingMsgId(msg.id);
                          setEditingTranslation(false);
                          setEditDraft(msg.content);
                        }}
                        title="수정"
                      >
                        <EditIcon size={13} />
                      </button>
                      <button onClick={() => void handleDeleteMessage(msg)} title="삭제">
                        <TrashIcon size={13} />
                      </button>
                    </div>
                  </div>
                  {isEditing ? (
                    <div className={styles.editBox}>
                      <textarea
                        className="textarea"
                        rows={4}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                      />
                      <div className={styles.editBtns}>
                        <button className="btn btn-surface btn-sm" onClick={() => setEditingMsgId(null)}>
                          취소
                        </button>
                        <button className="btn btn-primary btn-sm" onClick={() => void handleSaveEdit(msg.id)}>
                          저장
                        </button>
                      </div>
                    </div>
                  ) : (
                    <MessageRenderer
                      content={msg.content}
                      highlightDialogue={settings.highlightDialogue}
                      singleNewlineMode={settings.singleNewlineMode}
                      regexRules={rulesFor(msg)}
                      regexEnabled={settings.regexDisplayEnabled}
                      style={novelStyle}
                    />
                  )}
                  {msg.id === unansweredMsgId && !isEditing && (
                    <UnansweredNotice
                      variant="novel"
                      reason={unansweredReason}
                      disabled={streaming}
                      onResend={() => void handleResend()}
                      onReturnToInput={() => void handleReturnToInput(msg)}
                    />
                  )}
                </div>
              ));
            }

            return wrapSelectable(msg, (
              <article key={msg.id} data-msg-id={msg.id} className={styles.novelAiBlock}>
                {msg.seq === 1 && msg.swipes.length > 1 && (
                  <div className={styles.greetingBanner}>
                    <span>첫인사 선택 ({swipeIdx + 1} / {msg.swipes.length})</span>
                    <div className={styles.greetingNav}>
                      <button className="btn btn-surface btn-sm" onClick={() => void switchSwipe(msg, -1)}>
                        <ChevronLeftIcon size={14} /> 이전 첫인사
                      </button>
                      <button className="btn btn-soft btn-sm" onClick={() => void switchSwipe(msg, 1)}>
                        다음 첫인사 <ChevronRightIcon size={14} />
                      </button>
                    </div>
                  </div>
                )}
                {reasoningPanel(activeSwipe?.id)}
                {translationBar(msg, activeSwipe, isEditing)}
                {isEditing ? (
                  <div className={styles.editBox}>
                    <textarea
                      className="textarea"
                      rows={8}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                    />
                    <div className={styles.editBtns}>
                      <button className="btn btn-surface btn-sm" onClick={() => setEditingMsgId(null)}>
                        취소
                      </button>
                      <button className="btn btn-primary btn-sm" onClick={() => void handleSaveEdit(msg.id)}>
                        저장
                      </button>
                    </div>
                  </div>
                ) : (
                  <MessageRenderer
                    content={shownText(msg, activeSwipe)}
                    highlightDialogue={settings.highlightDialogue}
                    singleNewlineMode={settings.singleNewlineMode}
                    regexRules={rulesFor(msg)}
                    regexEnabled={settings.regexDisplayEnabled}
                    style={novelStyle}
                  />
                )}

                <div className={styles.novelFooter}>
                  <div className={styles.footerLeft}>
                    <span>{formatClock(msg.createdAt)}</span>
                    {!isPicture && !isEditing && <ReplyLength text={shownText(msg, activeSwipe)} />}
                    {msg.seq > 1 && msg.swipes.length > 1 && (
                      <span className={styles.swipeBox}>
                        <button onClick={() => void switchSwipe(msg, -1)}>
                          <ChevronLeftIcon size={13} />
                        </button>
                        <span>
                          {swipeIdx + 1}/{msg.swipes.length}
                        </span>
                        <button onClick={() => void switchSwipe(msg, 1)}>
                          <ChevronRightIcon size={13} />
                        </button>
                      </span>
                    )}
                  </div>
                  <div className={`${styles.footerRight} ${openToolsMsgId === msg.id ? styles.footerOpen : ""}`}>
                    <button
                      className={styles.footerExtra}
                      onClick={async () => {
                        toast((await copyText(shownText(msg, activeSwipe))) ? "복사했어요" : "복사하지 못했어요");
                      }}
                      title="복사"
                    >
                      <CopyIcon size={14} />
                    </button>
                    <button
                      onClick={() => {
                        setEditingMsgId(msg.id);
                        setEditingTranslation(false);
                        setEditDraft(msg.content);
                      }}
                      title="수정"
                    >
                      <EditIcon size={14} />
                    </button>
                    {!isPicture && (
                      <>
                        <button
                          onClick={() => void runGeneration("regenerate", msg.id)}
                          disabled={streaming}
                          title="다시 생성 (새 스와이프)"
                        >
                          <RefreshIcon size={14} />
                        </button>
                        <button
                          className={styles.footerExtra}
                          onClick={() => void runGeneration("continue", msg.id)}
                          disabled={streaming}
                          title="이어 쓰기"
                        >
                          <ContinueIcon size={14} />
                        </button>
                      </>
                    )}
                    {!isPicture && canTranslate && (
                      <button
                        className={styles.footerExtra}
                        onClick={() => void translateMsg(msg)}
                        disabled={streaming || Boolean(translatingIds[msg.id])}
                        title={activeSwipe?.translation?.text ? "다시 번역하기" : "한국어로 번역하기"}
                      >
                        <GlobeIcon size={14} />
                      </button>
                    )}
                    {canShowReasoning && activeSwipe && (
                      <button
                        className={styles.footerExtra}
                        onClick={() => toggleReasoning(activeSwipe.id)}
                        title="추론 보기"
                        style={{ color: activeSwipe.id in openReasoning ? "var(--sp-accent)" : undefined }}
                      >
                        <BrainIcon size={14} />
                      </button>
                    )}
                    <button
                      className={styles.footerExtra}
                      onClick={() => setCaptureMsgId(msg.id)}
                      title="장면 캡쳐 (PNG 저장)"
                    >
                      <CameraIcon size={14} />
                    </button>
                    <button
                      className={styles.footerExtra}
                      onClick={async () => {
                        await api(`/api/messages/${msg.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ bookmarked: !msg.bookmarked }),
                        });
                        await openChat(activeChat.id);
                      }}
                      title="북마크"
                      style={{ color: msg.bookmarked ? "var(--sp-accent)" : undefined }}
                    >
                      <BookmarkIcon size={14} filled={msg.bookmarked} />
                    </button>
                    <button className={styles.footerExtra} onClick={() => void handleBranchAt(msg)} title="이 시점에서 분기">
                      <BranchIcon size={14} />
                    </button>
                    {activeSwipe && (activeSwipe.inputTokens > 0 || activeSwipe.outputTokens > 0) && (
                      <button
                        className={styles.receiptPill}
                        onClick={() => setReceiptMessage(msg)}
                        title={settings.showPrices ? "실제 사용 영수증 보기" : "사용 토큰 보기"}
                      >
                        <ReceiptIcon size={12} />
                        <span>{krwText}</span>
                      </button>
                    )}
                    <button onClick={() => void handleDeleteMessage(msg)} title="삭제">
                      <TrashIcon size={14} />
                    </button>
                    {/* Phones: the less-used tools fold behind this toggle. */}
                    <button
                      className={styles.footerMore}
                      onClick={() => setOpenToolsMsgId((cur) => (cur === msg.id ? null : msg.id))}
                      aria-expanded={openToolsMsgId === msg.id}
                      title={openToolsMsgId === msg.id ? "도구 접기" : "도구 더 보기 (복사 · 이어 쓰기 · 캡쳐 · 북마크 · 분기)"}
                    >
                      {openToolsMsgId === msg.id ? <ChevronLeftIcon size={14} /> : <ChevronRightIcon size={14} />}
                    </button>
                  </div>
                </div>
              </article>
            ));
          })}

          {/* Live Streaming Preview */}
          {streaming && (
            <div className={isTalk ? styles.talkRowAi : styles.novelAiBlock}>
              {streamThinking &&
                (settings.showReasoning ? (
                  <div className={styles.reasoningBox}>
                    <div className={styles.reasoningHead}>
                      <BrainIcon size={12} /> 생각하는 중...
                    </div>
                    <div className={styles.reasoningText}>{streamThinking.slice(-1200)}</div>
                  </div>
                ) : (
                  !streamText && <div className={styles.thinkingBox}>생각 정리 중...</div>
                ))}
              <div
                className={isTalk ? `${styles.talkBubble} ${styles.bubbleAi}` : undefined}
              >
                {streamText ? (
                  <MessageRenderer
                    content={streamText}
                    highlightDialogue={settings.highlightDialogue && !isTalk}
                    style={isTalk ? undefined : novelStyle}
                  />
                ) : (
                  <span className={styles.typingDots}>답변을 작성하고 있어요...</span>
                )}
              </div>
              {!isTalk && streamText && (
                <div className={styles.novelFooter}>
                  <div className={styles.footerLeft}>
                    <span>작성 중</span>
                    <ReplyLength text={streamText} />
                  </div>
                </div>
              )}
              {streamStatus === "translating" && (
                <div className={styles.trBar} role="status">
                  <GlobeIcon size={12} /> 한국어로 옮기는 중...
                </div>
              )}
            </div>
          )}
          {illustratingHere && (
            <div className={styles.illustratingNote} role="status">
              <ImageIcon size={13} /> 자동 삽화를 그리고 있어요... 다 그리면 방금 답장 아래에 붙여 둘게요.
            </div>
          )}
        </div>
      </div>

      {/* Bottom Platform Composer */}
      <div className={styles.composerWrap}>
        <div className={styles.composerInner}>
          {awayFromBottom && (
            <button type="button" className={styles.toBottomBtn} onClick={scrollToBottom} aria-label="맨 아래로" title="맨 아래로">
              <ChevronDownIcon size={17} />
            </button>
          )}
          {selectMode ? (
            <div className={styles.selectBar} role="toolbar" aria-label="선택 삭제">
              <span className={styles.selectCount}>
                {selectedCount === 0 ? (
                  "지울 메시지를 눌러서 골라 주세요"
                ) : (
                  <>
                    <strong>{selectedCount}</strong>개 선택됨
                  </>
                )}
              </span>
              <div className={styles.selectBarBtns}>
                <button
                  className="btn btn-surface btn-sm"
                  onClick={() =>
                    setSelectedIds(allVisibleSelected ? new Set() : new Set(visibleMessages.map((m) => m.id)))
                  }
                  disabled={visibleMessages.length === 0}
                  title={hasMoreMessages ? "지금 불러온 메시지만 선택돼요" : undefined}
                >
                  {allVisibleSelected ? "선택 해제" : searchQuery.trim() ? "검색 결과 모두" : "모두 선택"}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={exitSelectMode}>
                  취소
                </button>
                <button
                  className="btn btn-sm"
                  style={{ background: "#ef4444", color: "#ffffff" }}
                  onClick={() => void handleDeleteSelected()}
                  disabled={selectedCount === 0 || deleting}
                >
                  <TrashIcon size={13} />
                  <span>{deleting ? "삭제 중..." : selectedCount > 0 ? `${selectedCount}개 삭제` : "삭제"}</span>
                </button>
              </div>
            </div>
          ) : (
          <>
          {langMenuOpen && (
            <OutputLangMenu
              value={activeChat.outputLang}
              onSelect={(lang) => void setOutputLang(lang)}
              onClose={() => setLangMenuOpen(false)}
            />
          )}
          {modelPopoverOpen && (
            <ModelPopover
              selectedModelId={currentModel?.id ?? null}
              costEstimate={costEstimate}
              onSelect={(id) => void handleSelectModel(id)}
              onClose={() => setModelPopoverOpen(false)}
            />
          )}

          {replyTo && (
            <div className={styles.replyBanner}>
              <span>
                <strong>{replyTo.senderName}</strong>에게 답장: {replyTo.content.slice(0, 60)}
              </span>
              <button onClick={() => setReplyTo(null)}>취소</button>
            </div>
          )}

          {showInstruction && (
            <div className={styles.instructionRow}>
              <input
                className="input"
                style={{ padding: "7px 10px", fontSize: 12.5 }}
                placeholder="이번 턴에만 AI에게 따로 줄 지시 (예: 조금 더 다정하게, 짧게 답해줘)"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
            </div>
          )}

          {isTalk && showSelfie && (
            <div className={styles.selfieRow}>
              <input
                className="input"
                style={{ padding: "7px 10px", fontSize: 12.5 }}
                placeholder="어떤 셀카? (비워 두면 지금 대화에 맞춰 찍어요. 예: 잠옷 입고 침대에서)"
                value={selfieCue}
                maxLength={300}
                disabled={selfieBusy}
                onChange={(e) => setSelfieCue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void takeSelfie();
                  }
                }}
              />
              <button type="button" className="btn btn-primary btn-sm" disabled={selfieBusy} onClick={() => void takeSelfie()}>
                <CameraIcon size={13} />
                <span>{selfieBusy ? "찍는 중..." : "셀카 받기"}</span>
              </button>
            </div>
          )}

          <div className={styles.composerCard}>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files?.length) void handleAttachImageFiles(e.target.files);
                e.target.value = "";
              }}
            />

            {attachedImages.length > 0 && (
              <div className={styles.attachStrip}>
                {attachedImages.map((url, idx) => (
                  <div key={`${url}-${idx}`} className={styles.attachThumb}>
                    <img src={url} alt="첨부 미리보기" />
                    <button
                      type="button"
                      className={styles.attachRemove}
                      onClick={() => setAttachedImages((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="이미지 제거"
                    >
                      <CloseIcon size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              ref={inputRef}
              className={styles.composerInput}
              rows={2}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                saveDraftDebounced(e.target.value);
              }}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const imgFiles = items
                  .filter((it) => it.type.startsWith("image/"))
                  .map((it) => it.getAsFile())
                  .filter((f): f is File => Boolean(f));
                if (imgFiles.length > 0) {
                  e.preventDefault();
                  void handleAttachImageFiles(imgFiles);
                }
              }}
              onKeyDown={(e) => {
                if (settings.enterToSend && e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                isTalk
                  ? `${activeChat.characterName}에게 톡 보내기...`
                  : "메시지를 입력하세요... (비워두고 보내면 이어 쓰기)"
              }
            />

            <div className={styles.composerBar}>
              <div className={styles.quickChips}>
                <button
                  type="button"
                  className={`${styles.chip} ${attachedImages.length > 0 ? styles.chipActive : ""}`}
                  disabled={streaming || uploadingImage || attachedImages.length >= 4}
                  onClick={() => imageInputRef.current?.click()}
                  title="이미지 첨부 · 전송 (클립보드 붙여넣기 가능)"
                >
                  <ImageIcon size={13} />
                  <span>{uploadingImage ? "업로드..." : attachedImages.length > 0 ? `사진 ${attachedImages.length}` : "사진"}</span>
                </button>
                {!isTalk && (
                  <>
                    <button className={styles.chip} onClick={() => insertSnippet("*", "*")}>
                      * 행동
                    </button>
                    <button className={styles.chip} onClick={() => insertSnippet('"', '"')}>
                      "" 대사
                    </button>
                  </>
                )}
                <button
                  className={`${styles.chip} ${showInstruction ? styles.chipActive : ""}`}
                  onClick={() => setShowInstruction((v) => !v)}
                >
                  지시
                </button>
                <button
                  className={styles.chip}
                  disabled={streaming}
                  onClick={() => setModalKind("impersonate")}
                  title="AI가 내 대사를 대신 써줍니다 (안내 후 실행)"
                >
                  <FeatherIcon size={12} />
                  <span>대필</span>
                </button>
                {isTalk && (
                  <button
                    type="button"
                    className={`${styles.chip} ${showSelfie || selfieBusy ? styles.chipActive : ""}`}
                    onClick={() => setShowSelfie((v) => !v)}
                    title={`${activeChat.characterName}에게 셀카 받기 (이미지 생성 설정 필요)`}
                  >
                    <CameraIcon size={12} />
                    <span>{selfieBusy ? "셀카 찍는 중..." : "셀카"}</span>
                  </button>
                )}
                {canTranslate && (
                  <button
                    type="button"
                    className={`${styles.chip} ${activeChat.outputLang ? styles.chipActive : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setLangMenuOpen((v) => !v);
                    }}
                    title="AI가 쓸 언어 (외국어로 받고 한국어 번역으로 보기)"
                    aria-expanded={langMenuOpen}
                  >
                    <GlobeIcon size={12} />
                    <span>{outputLangChipLabel(activeChat.outputLang)}</span>
                  </button>
                )}
              </div>

              <div className={styles.sendGroup}>
                <button
                  className={styles.modelPill}
                  title={[currentConnLabel ? `${currentModel?.displayName} · ${currentConnLabel}` : "모델 바꾸기", ctxGauge?.title]
                    .filter(Boolean)
                    .join("\n")}
                  onClick={(e) => {
                    e.stopPropagation();
                    setModelPopoverOpen((v) => !v);
                  }}
                >
                  <ProviderIcon
                    provider={currentModel ? inferIconProvider(currentModel.modelId, currentModel.provider) : "demo"}
                    size={15}
                  />
                  <span>{currentModel?.displayName ?? "연습 엔진"}</span>
                  <ChevronDownIcon size={13} />
                  {ctxGauge && (
                    <i className={styles.ctxGauge} data-level={ctxGauge.level} aria-hidden="true">
                      <i style={{ width: `${ctxGauge.pct}%` }} />
                    </i>
                  )}
                </button>

                <button
                  className={`${styles.sendBtn} ${streaming ? styles.stopBtn : ""}`}
                  onClick={() => void handleSend()}
                  title={streaming ? "생성 멈추기" : "전송"}
                >
                  {streaming ? <StopIcon size={14} /> : <SendIcon size={15} />}
                </button>
              </div>
            </div>
          </div>
          </>
          )}
        </div>
      </div>

      <ChatDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onOpenModal={(k) => setModalKind(k)}
      />

      <ChatModals
        kind={modalKind}
        onClose={() => setModalKind(null)}
        costEstimate={costEstimate}
        onRunImpersonate={(dir) => void runGeneration("impersonate", undefined, dir)}
        onJumpToMessage={jumpToMessage}
      />

      <CaptureModal
        targetMessageId={captureMsgId}
        onClose={() => setCaptureMsgId(null)}
      />

      <BasicStatusPromptModal />
    </div>
  );
}
