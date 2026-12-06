import React, { useEffect, useRef, useState } from "react";
import { usdToKrw } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { copyText } from "../lib/clipboard";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ContinueIcon,
  CopyIcon,
  EditIcon,
  RefreshIcon,
  SendIcon,
  SparklesIcon,
  TrashIcon,
} from "./Icons";
import styles from "../pages/SubPage.module.css";

export interface ConsultPatch {
  field: string;
  label: string;
  value: string;
  applied?: boolean;
  dismissed?: boolean;
}

/** What the coach sees of the card being edited. */
export interface ConsultCard {
  name: string;
  tagline: string;
  defaultMode: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  alternateGreetings: string[];
  tags: string[];
}

interface ConsultVersion {
  content: string;
  patch?: ConsultPatch | null;
  modelName?: string;
  costUsd?: number;
  /** Cut off by the output limit; can be continued. */
  truncated?: boolean;
}

interface ConsultMsg extends ConsultVersion {
  id: string;
  role: "user" | "assistant";
  /** Earlier answers kept when the reply was rerolled. */
  versions?: ConsultVersion[];
  versionIndex?: number;
}

interface ConsultReply {
  reply: string;
  patch: ConsultPatch | null;
  modelName: string;
  costUsd: number;
  truncated: boolean;
  memory: { memoryTurns: number; summarizedCount: number; rawCount: number; summaryFailed: boolean };
}

export const PATCH_FIELD_LABELS: Record<string, string> = {
  description: "캐릭터 설명",
  personality: "성격 키워드",
  scenario: "배경 · 시나리오",
  firstMessage: "기본 첫인사",
  tagline: "한 줄 소개",
  addAlternateGreeting: "새 대체 첫인사 추가",
};

const QUICK_COACH_PROMPTS = [
  "전체 카드 점검해 줘",
  "말투를 더 매력적으로 다듬어 줘",
  "대체 첫인사 1개 추천해 줘",
  "성격·배경 빈틈을 보강해 줘",
];

const MEMORY_OPTIONS = [4, 6, 10, 15, 20, 30, 40, 60];

const WELCOME =
  "안녕하세요! 봇카드 제작 상담실이에요.\n지금 편집 중인 캐릭터 카드를 실시간으로 보고 있어요. 설정 점검, 말투 다듬기, 대체 첫인사 아이디어까지 편하게 티키타카해 봐요!";

function isConsultMsg(v: unknown): v is ConsultMsg {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return typeof m.id === "string" && m.id !== "welcome" && (m.role === "user" || m.role === "assistant") && typeof m.content === "string";
}

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const toTurns = (list: ConsultMsg[]) => list.map((m) => ({ role: m.role, content: m.content }));

const versionFromReply = (res: ConsultReply): ConsultVersion => ({
  content: res.reply,
  patch: res.patch,
  modelName: res.modelName,
  costUsd: res.costUsd,
  truncated: res.truncated,
});

const currentVersion = (m: ConsultMsg): ConsultVersion => ({
  content: m.content,
  patch: m.patch,
  modelName: m.modelName,
  costUsd: m.costUsd,
  truncated: m.truncated,
});

/** Changes the shown answer and keeps the matching saved version in step. */
function withCurrent(m: ConsultMsg, change: Partial<ConsultVersion>): ConsultMsg {
  const next: ConsultMsg = { ...m, ...change };
  if (m.versions?.length && typeof m.versionIndex === "number") {
    next.versions = m.versions.map((v, i) => (i === m.versionIndex ? { ...v, ...change } : v));
  }
  return next;
}

function addVersion(m: ConsultMsg, v: ConsultVersion): ConsultMsg {
  const versions = [...(m.versions?.length ? m.versions : [currentVersion(m)]), v];
  return { ...m, ...v, versions, versionIndex: versions.length - 1 };
}

/** **bold**, "- " lists and "#" headings; everything else stays plain text. */
function renderInline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  );
}

function CoachText({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => {
        const heading = line.match(/^#{1,4}\s+(.*)$/);
        if (heading) {
          return (
            <div key={i} className={styles.coachHeading}>
              {renderInline(heading[1])}
            </div>
          );
        }
        const item = line.match(/^(\s*)[-*•]\s+(.*)$/);
        if (item) {
          return (
            <div key={i} className={styles.coachListItem} style={{ paddingLeft: Math.min(item[1].length, 6) * 6 }}>
              <span aria-hidden>•</span>
              <span>{renderInline(item[2])}</span>
            </div>
          );
        }
        return <div key={i}>{line ? renderInline(line) : " "}</div>;
      })}
    </>
  );
}

export function StudioCoachPanel({
  sessionKey,
  card,
  className,
  modelId,
  onModelChange,
  onApplyPatch,
}: {
  /** "new" for a card that isn't saved yet, otherwise "char:<id>". */
  sessionKey: string;
  card: ConsultCard;
  className?: string;
  /** Shared with the studio's AI draft button. */
  modelId: string;
  onModelChange: (id: string) => void;
  onApplyPatch: (patch: ConsultPatch) => void;
}) {
  const { models, settings, updateSettings, refreshLedger, toast, askConfirm } = useSpoonStore();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<null | { kind: "send" | "reroll" | "continue"; msgId?: string }>(null);
  const [msgs, setMsgs] = useState<ConsultMsg[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [memoryCut, setMemoryCut] = useState({ count: 0, failed: false });
  const [chipsOpen, setChipsOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  const endRef = useRef<HTMLDivElement>(null);
  const keyRef = useRef(sessionKey);
  const msgsRef = useRef<ConsultMsg[]>([]);
  const loadedKeyRef = useRef<string | null>(null);
  const cardRef = useRef(card);
  cardRef.current = card;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const saveTimers = useRef(new Map<string, { timer: number; list: ConsultMsg[] }>());

  const saveNow = (key: string, list: ConsultMsg[]) =>
    api(`/api/studio/consult-sessions/${key}`, { method: "PUT", body: JSON.stringify({ messages: list }) }).catch(() =>
      toastRef.current("상담 기록을 저장하지 못했어요.")
    );

  const scheduleSave = (key: string, list: ConsultMsg[]) => {
    const timers = saveTimers.current;
    const prev = timers.get(key);
    if (prev) window.clearTimeout(prev.timer);
    const timer = window.setTimeout(() => {
      timers.delete(key);
      void saveNow(key, list);
    }, 500);
    timers.set(key, { timer, list });
  };

  // Leaving the page, closing the tab or putting the phone to sleep still saves the last change.
  useEffect(() => {
    const flush = (closing: boolean) => {
      for (const [key, pending] of saveTimers.current) {
        window.clearTimeout(pending.timer);
        const body = JSON.stringify({ messages: pending.list });
        if (closing && body.length < 60_000) {
          // keepalive lets the save finish after the tab is gone (browsers allow ~64 KB).
          void fetch(`/api/studio/consult-sessions/${key}`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body,
            keepalive: true,
          }).catch(() => undefined);
        } else {
          void saveNow(key, pending.list);
        }
      }
      saveTimers.current.clear();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush(false);
    };
    const onPageHide = () => flush(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      flush(false);
    };
  }, []);

  useEffect(() => {
    keyRef.current = sessionKey;
    loadedKeyRef.current = null;
    msgsRef.current = [];
    setMsgs([]);
    setLoaded(false);
    setMemoryCut({ count: 0, failed: false });
    setEditId(null);
    let alive = true;
    const pending = saveTimers.current.get(sessionKey);
    const load = pending
      ? Promise.resolve({ messages: pending.list as unknown[], summarizedCount: 0 })
      : api<{ messages: unknown[]; summarizedCount: number }>(`/api/studio/consult-sessions/${sessionKey}`);
    load
      .then((s) => {
        if (!alive) return;
        const list = s.messages.filter(isConsultMsg);
        msgsRef.current = list;
        setMsgs(list);
        setMemoryCut({ count: s.summarizedCount, failed: false });
      })
      .catch(() => {
        // start empty
      })
      .finally(() => {
        if (!alive) return;
        loadedKeyRef.current = sessionKey;
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [sessionKey]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs.length, busy?.kind]);

  /** Changes the conversation of `key`, also when another card is open by the time a reply lands. */
  const updateFor = (key: string, fn: (list: ConsultMsg[]) => ConsultMsg[]) => {
    if (key === keyRef.current && loadedKeyRef.current === key) {
      const next = fn(msgsRef.current);
      msgsRef.current = next;
      setMsgs(next);
      scheduleSave(key, next);
      return;
    }
    const pending = saveTimers.current.get(key);
    if (pending) {
      scheduleSave(key, fn(pending.list));
      return;
    }
    void api<{ messages: unknown[] }>(`/api/studio/consult-sessions/${key}`)
      .then((s) => saveNow(key, fn(s.messages.filter(isConsultMsg))))
      .catch(() => toastRef.current("상담 기록을 저장하지 못했어요."));
  };

  const request = (key: string, body: Record<string, unknown>) =>
    api<ConsultReply>("/api/studio/consult", {
      method: "POST",
      body: JSON.stringify({
        modelConfigId: modelId || undefined,
        sessionKey: key,
        memoryTurns: settings.studioConsultMemoryTurns,
        card: cardRef.current,
        ...body,
      }),
    });

  const afterReply = (key: string, res: ConsultReply) => {
    if (key === keyRef.current) setMemoryCut({ count: res.memory.summarizedCount, failed: res.memory.summaryFailed });
    void refreshLedger();
  };

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || busy || !loaded) return;
    if (!textOverride) setInput("");
    setChipsOpen(false);
    const key = keyRef.current;
    const history = toTurns(msgsRef.current);
    const userId = newId("u");
    const replyId = newId("a");
    updateFor(key, (list) => [...list, { id: userId, role: "user", content: text }]);
    setBusy({ kind: "send" });
    try {
      // The ids let the server keep its own copy, so the answer survives a closed page or a restart.
      const res = await request(key, { message: text, history, save: { kind: "ask", userId, replyId } });
      updateFor(key, (list) =>
        list.some((m) => m.id === replyId) ? list : [...list, { id: replyId, role: "assistant", ...versionFromReply(res) }]
      );
      afterReply(key, res);
    } catch (e) {
      toast(e instanceof Error ? e.message : "상담 요청 실패");
    } finally {
      setBusy(null);
    }
  };

  /** New answer for the last reply (kept as another version), or an answer for an unanswered question. */
  const reroll = async (msgId: string) => {
    if (busy) return;
    const key = keyRef.current;
    const list = msgsRef.current;
    const idx = list.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const target = list[idx];
    const userIdx = target.role === "user" ? idx : idx - 1;
    if (userIdx < 0 || list[userIdx].role !== "user") {
      toast("다시 받을 질문을 찾지 못했어요.");
      return;
    }
    const userId = list[userIdx].id;
    const replyId = target.role === "assistant" ? msgId : newId("a");
    const save = target.role === "assistant" ? { kind: "version", replyId } : { kind: "answer", userId, replyId };
    setBusy({ kind: "reroll", msgId });
    try {
      const res = await request(key, { message: list[userIdx].content, history: toTurns(list.slice(0, userIdx)), save });
      const v = versionFromReply(res);
      if (target.role === "assistant") {
        updateFor(key, (l) => l.map((m) => (m.id === msgId ? addVersion(m, v) : m)));
      } else {
        updateFor(key, (l) => {
          if (l.some((m) => m.id === replyId)) return l;
          const at = l.findIndex((m) => m.id === userId);
          const reply: ConsultMsg = { id: replyId, role: "assistant", ...v };
          return at < 0 ? [...l, reply] : [...l.slice(0, at + 1), reply, ...l.slice(at + 1)];
        });
      }
      afterReply(key, res);
    } catch (e) {
      toast(e instanceof Error ? e.message : "다시 받기 실패");
    } finally {
      setBusy(null);
    }
  };

  /** Picks up a reply that hit the output limit from where it stopped. */
  const continueReply = async (msgId: string) => {
    if (busy) return;
    const key = keyRef.current;
    const list = msgsRef.current;
    const idx = list.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const target = list[idx];
    setBusy({ kind: "continue", msgId });
    try {
      const res = await request(key, {
        mode: "continue",
        partial: target.content,
        history: toTurns(list.slice(0, idx)),
        save: { kind: "continue", replyId: msgId },
      });
      updateFor(key, (l) =>
        l.map((m) =>
          m.id === msgId
            ? withCurrent(m, {
                content: res.reply,
                patch: res.patch ?? m.patch,
                truncated: res.truncated,
                modelName: res.modelName,
                costUsd: (m.costUsd ?? 0) + res.costUsd,
              })
            : m
        )
      );
      afterReply(key, res);
    } catch (e) {
      toast(e instanceof Error ? e.message : "이어서 받기 실패");
    } finally {
      setBusy(null);
    }
  };

  const switchVersion = (msgId: string, dir: -1 | 1) => {
    updateFor(keyRef.current, (l) =>
      l.map((m) => {
        if (m.id !== msgId || !m.versions?.length) return m;
        const cur = m.versionIndex ?? m.versions.length - 1;
        const nextIdx = Math.min(m.versions.length - 1, Math.max(0, cur + dir));
        return { ...m, ...m.versions[nextIdx], versionIndex: nextIdx };
      })
    );
  };

  const saveEdit = () => {
    if (!editId) return;
    const text = editDraft;
    if (!text.trim()) {
      toast("내용을 비울 수는 없어요. 지우려면 삭제를 눌러 주세요.");
      return;
    }
    const id = editId;
    updateFor(keyRef.current, (l) => l.map((m) => (m.id === id ? withCurrent(m, { content: text, truncated: false }) : m)));
    setEditId(null);
  };

  const removeMsg = async (m: ConsultMsg) => {
    const ok = await askConfirm({
      title: "상담 메시지 삭제",
      message: "이 메시지를 삭제할까요?\n삭제한 메시지는 AI도 더 이상 기억하지 않아요.",
      confirmText: "삭제",
      danger: true,
    });
    if (!ok) return;
    updateFor(keyRef.current, (l) => l.filter((x) => x.id !== m.id));
  };

  const copyMsg = async (m: ConsultMsg) => {
    const ok = await copyText(m.content);
    toast(ok ? "복사했어요" : "복사하지 못했어요. 길게 눌러 직접 선택해 주세요.");
  };

  const resetAll = async () => {
    if (msgsRef.current.length === 0) return;
    const ok = await askConfirm({
      title: "상담 기록 초기화",
      message: "이 카드의 상담 기록을 모두 지울까요?\n지운 기록은 되돌릴 수 없어요.",
      confirmText: "초기화",
      danger: true,
    });
    if (!ok) return;
    const key = keyRef.current;
    const pending = saveTimers.current.get(key);
    if (pending) window.clearTimeout(pending.timer);
    saveTimers.current.delete(key);
    msgsRef.current = [];
    setMsgs([]);
    setMemoryCut({ count: 0, failed: false });
    await api(`/api/studio/consult-sessions/${key}`, { method: "DELETE" }).catch(() => undefined);
    toast("상담 기록을 초기화했어요.");
  };

  const applyPatch = (msgId: string, patch: ConsultPatch) => {
    onApplyPatch(patch);
    updateFor(keyRef.current, (l) =>
      l.map((m) => (m.id === msgId && m.patch ? withCurrent(m, { patch: { ...m.patch, applied: true } }) : m))
    );
  };

  const dismissPatch = (msgId: string) => {
    updateFor(keyRef.current, (l) =>
      l.map((m) => (m.id === msgId && m.patch ? withCurrent(m, { patch: { ...m.patch, dismissed: true } }) : m))
    );
  };

  const memoryTurns = settings.studioConsultMemoryTurns;
  const cutAt = memoryCut.count > 0 && memoryCut.count < msgs.length ? memoryCut.count : 0;
  const lastMsg = msgs[msgs.length - 1];

  const chipButtons = (
    <>
      {QUICK_COACH_PROMPTS.map((q) => (
        <button
          key={q}
          type="button"
          className="btn btn-surface btn-sm"
          style={{ fontSize: 11.5, padding: "4px 9px", flexShrink: 0 }}
          disabled={Boolean(busy) || !loaded}
          onClick={() => void send(q)}
        >
          {q}
        </button>
      ))}
    </>
  );

  return (
    <aside className={`card ${styles.coachPanel} ${className ?? ""}`}>
      <div className={styles.coachHead}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <SparklesIcon size={16} />
          <strong style={{ fontSize: 13.5, whiteSpace: "nowrap" }}>AI 제작 상담실</strong>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <select
            className="select"
            style={{ padding: "4px 7px", fontSize: 11.5, maxWidth: 135 }}
            value={modelId}
            onChange={(e) => onModelChange(e.target.value)}
            title="상담에 사용할 AI 모델"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </select>
          <button
            className="btn btn-ghost btn-sm"
            style={{ padding: "4px 7px", fontSize: 11.5 }}
            disabled={msgs.length === 0 || Boolean(busy)}
            onClick={() => void resetAll()}
          >
            초기화
          </button>
        </div>
      </div>

      <div className={styles.coachMessages}>
        <div className={styles.coachRowAi}>
          <div className={styles.coachMsgAi}>
            <CoachText text={WELCOME} />
          </div>
        </div>
        {loaded && msgs.length === 0 && <div className={styles.coachChipsInline}>{chipButtons}</div>}

        {msgs.map((m, i) => {
          const isUser = m.role === "user";
          const isEditing = editId === m.id;
          const working = busy && busy.msgId === m.id;
          const versionCount = m.versions?.length ?? 0;
          // Only the latest exchange can be re-asked: later messages would no longer fit an older answer.
          const canReroll = m.id === lastMsg?.id;
          return (
            <React.Fragment key={m.id}>
              {i === cutAt && cutAt > 0 && (
                <div className={styles.coachMemoryCut}>
                  {memoryCut.failed
                    ? "↑ 위 상담은 요약하지 못해 AI가 기억하지 않아요"
                    : `↑ 위 상담은 요약해서 기억해요 · 아래부터 AI가 그대로 읽어요`}
                </div>
              )}
              <div className={isUser ? styles.coachRowUser : styles.coachRowAi}>
                <div
                  className={isUser ? styles.coachMsgUser : styles.coachMsgAi}
                  style={working ? { opacity: 0.55 } : undefined}
                >
                  {isEditing ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 220 }}>
                      <textarea
                        className="textarea"
                        rows={Math.min(14, Math.max(3, editDraft.split("\n").length + 1))}
                        style={{ fontSize: 12.5, color: "var(--sp-text)" }}
                        value={editDraft}
                        autoFocus
                        onChange={(e) => setEditDraft(e.target.value)}
                      />
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                        <button className="btn btn-surface btn-sm" onClick={() => setEditId(null)}>
                          취소
                        </button>
                        <button className="btn btn-primary btn-sm" onClick={saveEdit}>
                          저장
                        </button>
                      </div>
                    </div>
                  ) : isUser ? (
                    m.content
                  ) : (
                    <CoachText text={m.content} />
                  )}

                  {!isUser && !isEditing && m.patch && !m.patch.dismissed && (
                    <div className={styles.patchCard}>
                      <div className={styles.rowBetween}>
                        <span className="badge badge-accent">{PATCH_FIELD_LABELS[m.patch.field] ?? m.patch.field}</span>
                        {m.patch.applied && <span className="badge">반영됨</span>}
                      </div>
                      <strong style={{ fontSize: 12 }}>{m.patch.label}</strong>
                      <div className={styles.patchPreview}>{m.patch.value}</div>
                      {!m.patch.applied && (
                        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          <button className="btn btn-surface btn-sm" onClick={() => dismissPatch(m.id)}>
                            무시
                          </button>
                          <button className="btn btn-primary btn-sm" onClick={() => applyPatch(m.id, m.patch!)}>
                            본문에 바로 반영
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!isUser && !isEditing && m.truncated && (
                    <div className={styles.coachTruncated}>
                      <span>답변이 모델의 최대 길이에 걸려 끊겼어요.</span>
                      <button
                        className="btn btn-soft btn-sm"
                        disabled={Boolean(busy)}
                        onClick={() => void continueReply(m.id)}
                      >
                        <ContinueIcon size={12} />
                        <span>이어서 받기</span>
                      </button>
                    </div>
                  )}
                </div>

                {!isEditing && (
                  <div className={styles.coachTools}>
                    {versionCount > 1 && (
                      <span className={styles.coachVersions}>
                        <button
                          aria-label="이전 답변"
                          disabled={Boolean(busy) || (m.versionIndex ?? versionCount - 1) <= 0}
                          onClick={() => switchVersion(m.id, -1)}
                        >
                          <ChevronLeftIcon size={12} />
                        </button>
                        <span>
                          {(m.versionIndex ?? versionCount - 1) + 1}/{versionCount}
                        </span>
                        <button
                          aria-label="다음 답변"
                          disabled={Boolean(busy) || (m.versionIndex ?? versionCount - 1) >= versionCount - 1}
                          onClick={() => switchVersion(m.id, 1)}
                        >
                          <ChevronRightIcon size={12} />
                        </button>
                      </span>
                    )}
                    <button title="복사" aria-label="복사" onClick={() => void copyMsg(m)}>
                      <CopyIcon size={13} />
                    </button>
                    <button
                      title="수정"
                      aria-label="수정"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setEditId(m.id);
                        setEditDraft(m.content);
                      }}
                    >
                      <EditIcon size={13} />
                    </button>
                    {canReroll && (
                      <button
                        title={isUser ? "답변 받기" : "다시 받기 (이전 답변은 < > 로 볼 수 있어요)"}
                        aria-label={isUser ? "답변 받기" : "다시 받기"}
                        disabled={Boolean(busy)}
                        onClick={() => void reroll(m.id)}
                      >
                        <RefreshIcon size={13} />
                        {isUser && <span>답변 받기</span>}
                      </button>
                    )}
                    <button title="삭제" aria-label="삭제" disabled={Boolean(busy)} onClick={() => void removeMsg(m)}>
                      <TrashIcon size={13} />
                    </button>
                    {working && <span>{busy?.kind === "continue" ? "이어 받는 중..." : "다시 받는 중..."}</span>}
                    {!isUser && m.modelName && (
                      <span className={styles.coachMeta}>
                        {m.modelName}
                        {settings.showPrices && typeof m.costUsd === "number" && m.costUsd > 0
                          ? ` · ₩${usdToKrw(m.costUsd, settings.exchangeRateKrw).toLocaleString()}`
                          : ""}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </React.Fragment>
          );
        })}

        {busy?.kind === "send" && (
          <div className={styles.coachRowAi}>
            <div className={styles.coachMsgAi} style={{ color: "var(--sp-text-muted)" }}>
              카드를 살펴보며 답장을 정리하고 있어요...
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className={styles.coachComposer}>
        {chipsOpen && msgs.length > 0 && <div className={styles.coachChipStrip}>{chipButtons}</div>}
        <textarea
          className="textarea"
          rows={2}
          style={{ fontSize: 12.5, padding: "8px 10px" }}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder="예: 츤데레 느낌을 조금 줄이고 능글맞게 고쳐줘 (Enter 전송)"
        />
        <div className={styles.rowBetween} style={{ gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            {msgs.length > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${chipsOpen ? "btn-soft" : "btn-ghost"}`}
                style={{ padding: "4px 8px", fontSize: 11.5 }}
                onClick={() => setChipsOpen((v) => !v)}
                aria-expanded={chipsOpen}
              >
                <SparklesIcon size={12} />
                <span>추천 질문</span>
              </button>
            )}
            <select
              className="select"
              style={{ padding: "3px 6px", fontSize: 11, width: "auto" }}
              value={memoryTurns}
              onChange={(e) => void updateSettings({ studioConsultMemoryTurns: Number(e.target.value) })}
              title="AI가 그대로 읽는 최근 대화 범위예요. 그보다 오래된 상담은 기억 전용 모델이 요약해서 함께 보내요."
            >
              {MEMORY_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  최근 {n}턴 기억
                </option>
              ))}
            </select>
          </div>
          <button
            className="btn btn-primary btn-sm"
            disabled={Boolean(busy) || !loaded || !input.trim()}
            onClick={() => void send()}
          >
            <SendIcon size={13} />
            <span>보내기</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
