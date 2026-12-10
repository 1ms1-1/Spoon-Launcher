import React, { useEffect, useMemo, useRef, useState } from "react";
import { estimateTokens, lastSummarizedSeq, rawHistoryStart, type AppSettings, type Chat } from "@spoon/shared";
import { api } from "../store/api";
import { shortConnectionLabels } from "../store/connectionNames";
import { currentMemoryLevel, MEMORY_LEVELS, planMemorySend } from "../store/memoryPlan";
import { useSpoonStore } from "../store/useSpoonStore";
import { CharacterAvatar } from "./CharacterAvatar";
import type { ChatModalKind } from "./ChatModals";
import {
  BellIcon,
  BookmarkIcon,
  BookOpenIcon,
  BrainIcon,
  BranchIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CompassIcon,
  DownloadIcon,
  EditIcon,
  ImageIcon,
  LayersIcon,
  MessageCircleIcon,
  NotebookIcon,
  PaletteIcon,
  PinIcon,
  PlusIcon,
  SettingsIcon,
  SlidersIcon,
  SparklesIcon,
  TrashIcon,
  UserIcon,
} from "./Icons";
import { swipeRightHandlers } from "../lib/swipe";
import styles from "./ChatDrawer.module.css";

type DrawerTab = "memory" | "persona" | "preset" | "lorebook" | "note" | "ui" | "character" | "chat";
type PatchChat = (patch: Record<string, unknown>, msg?: string) => Promise<void>;

const TAB_KEY = "spoon.chatDrawerTab";
const TABS: Array<[DrawerTab, string]> = [
  ["memory", "기억"],
  ["persona", "페르소나"],
  ["preset", "프리셋"],
  ["lorebook", "로어북"],
  ["note", "노트"],
  ["ui", "UI 컴포넌트"],
  ["character", "캐릭터"],
  ["chat", "설정"],
];

function readTab(): DrawerTab {
  try {
    const v = sessionStorage.getItem(TAB_KEY);
    if (v && TABS.some(([k]) => k === v)) return v as DrawerTab;
  } catch {
    // private mode
  }
  return "memory";
}

/** The room menu: eight text tabs on top, and the picked one's settings below. */
export function ChatDrawer({
  open,
  onClose,
  onOpenModal,
}: {
  open: boolean;
  onClose: () => void;
  onOpenModal: (kind: ChatModalKind) => void;
}) {
  const { activeChat, chatUserNotes, chatUiComponents, openChat, toast } = useSpoonStore();
  const [tab, setTabState] = useState<DrawerTab>(readTab);

  const setTab = (t: DrawerTab) => {
    setTabState(t);
    try {
      sessionStorage.setItem(TAB_KEY, t);
    } catch {
      // private mode
    }
  };

  if (!open || !activeChat) return null;

  const dots: Partial<Record<DrawerTab, boolean>> = {
    memory: activeChat.memoryEnabled,
    lorebook: activeChat.lorebookIds.length > 0,
    note: Boolean(activeChat.userNote.trim()) || chatUserNotes.some((n) => n.attached),
    ui: chatUiComponents.some((c) => c.attached),
  };

  const patchChat: PatchChat = async (patch, msg) => {
    try {
      await api(`/api/chats/${activeChat.id}`, { method: "PATCH", body: JSON.stringify(patch) });
      await openChat(activeChat.id);
      if (msg) toast(msg);
    } catch (e) {
      toast(e instanceof Error ? e.message : "저장하지 못했어요");
    }
  };

  const openChildModal = (kind: ChatModalKind) => {
    onClose();
    onOpenModal(kind);
  };

  return (
    <>
      <div className={styles.backdrop} onClick={onClose} />
      {/* Pushing the menu back to the right (left → right) closes it. */}
      <aside className={styles.drawer} aria-label="대화방 메뉴" {...swipeRightHandlers(onClose)}>
        {/* Four tabs a row; the close button sits at the end of the first row. */}
        <div className={styles.tabBar}>
          {TABS.slice(0, 4).map(([k, label]) => (
            <TabButton key={k} on={tab === k} dot={dots[k]} label={label} onClick={() => setTab(k)} />
          ))}
          <button type="button" className={styles.tabClose} onClick={onClose} aria-label="닫기">
            <CloseIcon size={17} />
          </button>
          {TABS.slice(4).map(([k, label]) => (
            <TabButton key={k} on={tab === k} dot={dots[k]} label={label} onClick={() => setTab(k)} />
          ))}
        </div>

        <div className={styles.scroll}>
          <div className={styles.sec}>
            {tab === "memory" && <MemoryTab chat={activeChat} patchChat={patchChat} openModal={openChildModal} />}
            {tab === "persona" && <PersonaTab chat={activeChat} patchChat={patchChat} onClose={onClose} />}
            {tab === "preset" && (
              <PresetTab chat={activeChat} patchChat={patchChat} openModal={openChildModal} onClose={onClose} />
            )}
            {tab === "lorebook" && <LorebookTab chat={activeChat} patchChat={patchChat} onClose={onClose} />}
            {tab === "note" && <NoteTab chat={activeChat} patchChat={patchChat} onClose={onClose} />}
            {tab === "ui" && <UiTab chat={activeChat} onClose={onClose} />}
            {tab === "character" && <CharacterTab chat={activeChat} openModal={openChildModal} onClose={onClose} />}
            {tab === "chat" && <ChatTab chat={activeChat} patchChat={patchChat} openModal={openChildModal} onClose={onClose} />}
          </div>
        </div>
      </aside>
    </>
  );
}

/* ───────────────────────── small parts ───────────────────────── */

function TabButton({ on, dot, label, onClick }: { on: boolean; dot?: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className={`${styles.tab} ${on ? styles.tabOn : ""}`} onClick={onClick} aria-pressed={on}>
      <span className={styles.tabLabel}>
        {label}
        {dot && <i className={styles.tabDot} aria-label="켜짐" />}
      </span>
    </button>
  );
}

function Switch({
  on,
  onChange,
  label,
  disabled,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={`${styles.switch} ${on ? styles.switchOn : ""}`}
      onClick={() => onChange(!on)}
    />
  );
}

function SecHead({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <h3 className={styles.h3}>
      <span className={styles.grow}>{title}</span>
      {children}
    </h3>
  );
}

function PickCard({
  on,
  lead,
  title,
  sub,
  onClick,
}: {
  on: boolean;
  lead: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`${styles.pick} ${on ? styles.pickOn : ""}`} onClick={onClick} aria-pressed={on}>
      <span className={styles.pickLead}>{lead}</span>
      <span className={styles.pickText}>
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      {on && <span className={styles.pill}>사용 중</span>}
    </button>
  );
}

function MenuRow({
  icon,
  label,
  right,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  right?: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button type="button" className={`${styles.menuRow} ${danger ? styles.menuDanger : ""}`} onClick={onClick}>
      <span className={styles.menuIcon}>{icon}</span>
      <span className={styles.grow}>{label}</span>
      {right}
      <ChevronRightIcon size={15} />
    </button>
  );
}

/** A slider that saves when you let go, not on every pixel of the drag. */
function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  hint,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (v: number) => string;
  hint?: string;
  onCommit: (v: number) => void;
}) {
  const [v, setV] = useState(value);
  const latest = useRef(value);
  useEffect(() => {
    setV(value);
    latest.current = value;
  }, [value]);
  const commit = () => {
    if (latest.current !== value) onCommit(latest.current);
  };
  return (
    <div className={styles.slider}>
      <div className={styles.sliderHead}>
        <span>{label}</span>
        <b>{format(v)}</b>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        onChange={(e) => {
          const n = Number(e.target.value);
          latest.current = n;
          setV(n);
        }}
        onPointerUp={commit}
        onTouchEnd={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      {hint && <small>{hint}</small>}
    </div>
  );
}

/* ───────────────────────── 기억 ───────────────────────── */

function MemoryTab({
  chat,
  patchChat,
  openModal,
}: {
  chat: Chat;
  patchChat: PatchChat;
  openModal: (k: ChatModalKind) => void;
}) {
  const { settings, updateSettings, memories, messages, models, connections, toast } = useSpoonStore();
  const [guide, setGuide] = useState(settings.memoryCustomInstruction || "");
  useEffect(() => setGuide(settings.memoryCustomInstruction || ""), [settings.memoryCustomInstruction]);

  const plan = useMemo(() => planMemorySend(memories, settings, chat.memoryEnabled), [memories, settings, chat.memoryEnabled]);
  const visible = messages.filter((m) => !m.hidden);
  // Same rule as the server: messages not yet summarized always go raw, and with memory off everything does.
  const rawCount =
    visible.length -
    rawHistoryStart(visible, {
      memoryEnabled: chat.memoryEnabled,
      rawLimit: settings.memoryRecentRawLogs,
      lastSummarizedSeq: lastSummarizedSeq(memories),
    });
  const rawTokens = useMemo(
    () => (rawCount > 0 ? visible.slice(-rawCount) : []).reduce((s, m) => s + estimateTokens(m.content) + 4, 0),
    [messages, rawCount]
  );
  const total = plan.longTokens + plan.shortTokens + rawTokens;
  const share = (n: number) => (total > 0 && n > 0 ? Math.max(4, (n / total) * 100) : 0);
  const level = currentMemoryLevel(settings);
  const simple = settings.featureStage === 1;
  const connLabels = shortConnectionLabels(connections);

  const save = (patch: Partial<AppSettings>) => void updateSettings(patch);

  return (
    <>
      <SecHead title="장기기억">
        <Switch
          on={chat.memoryEnabled}
          label="이 방에서 기억 쓰기"
          onChange={(v) => void patchChat({ memoryEnabled: v }, v ? "이 방의 기억을 켰어요" : "이 방의 기억을 껐어요")}
        />
      </SecHead>
      <p className={styles.lead}>
        {chat.memoryEnabled
          ? "대화가 길어지면 지난 이야기를 짧게 요약해 두고, AI가 잊지 않도록 같이 보내요."
          : "꺼 두면 요약 없이 최근 대화 원문만 보내요. 이야기가 길어지면 앞부분을 잊어요."}
      </p>

      <div className={styles.meterCard}>
        <div className={styles.meterHead}>
          <b>AI가 지금 기억하는 것</b>
          <span>전체 메시지 {visible.length}개</span>
        </div>
        <div className={styles.meter}>
          <span className={styles.mLong} style={{ width: `${share(plan.longTokens)}%` }} />
          <span className={styles.mShort} style={{ width: `${share(plan.shortTokens)}%` }} />
          <span className={styles.mRaw} style={{ width: `${share(rawTokens)}%` }} />
        </div>
        <div className={styles.legend}>
          <span>
            <i className={styles.mLong} />
            줄거리 {plan.longCount > 0 ? `${plan.longCount}개` : "없음"}
          </span>
          <span>
            <i className={styles.mShort} />
            요약 {plan.shortCount}개
          </span>
          <span>
            <i className={styles.mRaw} />
            원문 {rawCount}개
          </span>
          {plan.tokens > 0 && <span className={styles.legendTok}>기억 약 {plan.tokens.toLocaleString()} 토큰</span>}
        </div>
      </div>

      <h4 className={styles.h4}>기억력</h4>
      <div className={styles.seg}>
        {MEMORY_LEVELS.map((lv) => (
          <button
            key={lv.id}
            type="button"
            className={level === lv.id ? styles.segOn : ""}
            onClick={async () => {
              await updateSettings({ ...lv.values });
              toast(`기억력: ${lv.label} (${lv.sub})`);
            }}
          >
            <span>{lv.label}</span>
            <small>{lv.sub}</small>
          </button>
        ))}
      </div>
      {level === null && (
        <p className={styles.faint}>
          {simple
            ? "직접 맞춘 값을 쓰는 중이에요. 보통·추천·높음 중 하나를 고르면 그 값으로 바뀌어요."
            : "세부 조정으로 바꾼 값을 쓰는 중이에요."}
        </p>
      )}

      {simple ? (
        <p className={styles.stageHint}>
          세부 조정은 <b>설정 › 단계</b>에서 <b>종량제처럼</b>으로 바꾸면 할 수 있어요.
        </p>
      ) : (
      <details className={styles.details}>
        <summary>
          <ChevronDownIcon size={14} />
          세부 조정
        </summary>
        <div className={styles.detailsBody}>
          <SliderRow
            label="원문으로 보내는 최근 메시지"
            value={settings.memoryRecentRawLogs}
            min={0}
            max={40}
            format={(v) => (v === 0 ? "전부" : `${v}개`)}
            hint="최근 이만큼은 요약하지 않고 대화 원문 그대로 보내요. 아직 요약되지 않은 메시지는 이 수를 넘어도 원문으로 보내요. 0이면 모델이 받을 수 있는 만큼 보내요."
            onCommit={(v) => save({ memoryRecentRawLogs: v })}
          />
          <SliderRow
            label="요약 주기"
            value={settings.memoryIntervalTurns}
            min={2}
            max={30}
            format={(v) => `${v}개마다`}
            hint="메시지가 이만큼 쌓일 때마다 짧게 요약해요."
            onCommit={(v) => save({ memoryIntervalTurns: v })}
          />
          <SliderRow
            label="최근 요약"
            value={settings.memoryRecentShortCount}
            min={1}
            max={16}
            format={(v) => `${v}개`}
            hint="줄거리로 묶인 뒤에도 최근 요약은 이만큼 따로 보내요."
            onCommit={(v) => save({ memoryRecentShortCount: v })}
          />
          <SliderRow
            label="줄거리로 묶기"
            value={settings.memoryFoldShortCount}
            min={2}
            max={15}
            format={(v) => `요약 ${v}개마다`}
            hint="오래된 요약이 이만큼 쌓이면 긴 줄거리 하나로 묶어요. 줄거리가 많아지면 오래된 줄거리끼리 '앞 이야기' 하나로 한 번 더 묶어요. 묶인 카드는 지우지 않고 보관해요."
            onCommit={(v) => save({ memoryFoldShortCount: v })}
          />
          <SliderRow
            label="기억에 쓰는 최대 분량"
            value={settings.memoryMaxTokens}
            min={500}
            max={8000}
            step={250}
            format={(v) => `${v.toLocaleString()} 토큰`}
            hint="넘치면 가장 오래된 줄거리부터 빠지고, 최근 일은 끝까지 남아요. 크게 잡을수록 잘 기억하지만 요금이 조금 더 들어요."
            onCommit={(v) => save({ memoryMaxTokens: v })}
          />

          <label className={styles.switchRow}>
            <span className={styles.grow}>
              <b>긴 줄거리 쓰기</b>
              <small>끄면 요약만 쓰고 줄거리로 묶지 않아요.</small>
            </span>
            <Switch
              on={settings.memoryLongEnabled}
              label="긴 줄거리 쓰기"
              onChange={(v) => save({ memoryLongEnabled: v })}
            />
          </label>

          <div>
            <div className={styles.fieldLabel}>요약 길이</div>
            <div className={styles.seg}>
              {(
                [
                  ["very_short", "아주 짧게"],
                  ["short", "짧게"],
                  ["normal", "보통"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  className={`${styles.segLow} ${settings.memorySummaryLength === v ? styles.segOn : ""}`}
                  onClick={() => save({ memorySummaryLength: v })}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className={styles.fieldLabel}>추가 요약 지침</div>
            <textarea
              className="textarea"
              rows={3}
              value={guide}
              onChange={(e) => setGuide(e.target.value)}
              placeholder="예: 호감도 변화와 약속은 꼭 남겨 줘."
            />
            {guide !== (settings.memoryCustomInstruction || "") && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ marginTop: 6 }}
                onClick={async () => {
                  await updateSettings({ memoryCustomInstruction: guide });
                  toast("요약 지침을 저장했어요");
                }}
              >
                지침 저장
              </button>
            )}
          </div>

          <div>
            <div className={styles.fieldLabel}>요약을 쓰는 모델</div>
            <select
              className="select"
              value={settings.memoryModelConfigId ?? ""}
              onChange={(e) => save({ memoryModelConfigId: e.target.value || null })}
            >
              <option value="">기본 보조 모델 (자동)</option>
              {models.map((m) => {
                const conn = connLabels.get(m.connectionId);
                return (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                    {conn ? ` · ${conn}` : ""}
                  </option>
                );
              })}
            </select>
            <small className={styles.faint}>요약만 싸고 빠른 모델에게 맡기면 요금을 아낄 수 있어요.</small>
          </div>

          <p className={styles.faint}>기억력과 세부 조정은 모든 대화방에 함께 적용돼요.</p>
        </div>
      </details>
      )}

      <div className={styles.menuList}>
        <MenuRow
          icon={<BrainIcon size={16} />}
          label="기억 관리 (요약 보기 · 고치기)"
          right={<span className="badge">{memories.filter((m) => !m.archived).length}장</span>}
          onClick={() => openModal("memory")}
        />
        <MenuRow
          icon={<CompassIcon size={16} />}
          label="장면 보드"
          right={
            <span className={`badge ${chat.sceneBoard?.enabled ? "badge-accent" : ""}`}>
              {chat.sceneBoard?.enabled ? "켜짐" : "꺼짐"}
            </span>
          }
          onClick={() => openModal("board")}
        />
      </div>
    </>
  );
}

/* ───────────────────────── 페르소나 ───────────────────────── */

function PersonaTab({ chat, patchChat, onClose }: { chat: Chat; patchChat: PatchChat; onClose: () => void }) {
  const { personas, openLibrary } = useSpoonStore();
  const def = personas.find((p) => p.isDefault) ?? personas[0];
  return (
    <>
      <SecHead title="페르소나">
        <button
          type="button"
          className="btn btn-surface btn-sm"
          onClick={() => {
            onClose();
            openLibrary("personas");
          }}
        >
          관리
        </button>
      </SecHead>
      <p className={styles.lead}>이 대화에서 "나"는 누구인가요? AI가 이 이름과 설명으로 나를 알아봐요.</p>
      <div className={styles.pickList}>
        <PickCard
          on={!chat.personaId}
          lead={<UserIcon size={19} />}
          title="기본 페르소나 따르기"
          sub={def?.name ?? "나"}
          onClick={() => void patchChat({ personaId: null }, "기본 페르소나를 따라가요")}
        />
        {personas.map((p) => (
          <PickCard
            key={p.id}
            on={chat.personaId === p.id}
            lead={<CharacterAvatar name={p.name} avatarUrl={p.avatarUrl} size={38} />}
            title={p.name}
            sub={p.description || "설명 없음"}
            onClick={() => void patchChat({ personaId: p.id }, `이 대화의 나: ${p.name}`)}
          />
        ))}
      </div>
    </>
  );
}

/* ───────────────────────── 프리셋 ───────────────────────── */

function PresetTab({
  chat,
  patchChat,
  openModal,
  onClose,
}: {
  chat: Chat;
  patchChat: PatchChat;
  openModal: (k: ChatModalKind) => void;
  onClose: () => void;
}) {
  const { presets, openLibrary, settings } = useSpoonStore();
  const sameMode = presets.filter((p) => p.mode === chat.mode);
  const list = sameMode.length > 0 ? sameMode : presets;
  const def = list.find((p) => p.isDefault) ?? list[0];
  // Same stage rule as the preset editor: the token cap from stage 2, temperature at stage 3.
  const stage = settings.featureStage;
  const subOf = (p: (typeof list)[number]) => {
    const tokens = `답 길이 최대 ${p.maxTokens.toLocaleString()} 토큰`;
    if (stage >= 3) return `온도 ${p.temperature} · ${tokens}`;
    return stage === 2 ? tokens : undefined;
  };
  return (
    <>
      <SecHead title="프리셋">
        <button
          type="button"
          className="btn btn-surface btn-sm"
          onClick={() => {
            onClose();
            openLibrary("presets");
          }}
        >
          관리
        </button>
      </SecHead>
      <p className={styles.lead}>답의 길이·문체·분위기를 정하는 규칙 묶음이에요. 바꾸면 다음 답부터 적용돼요.</p>
      <div className={styles.pickList}>
        <PickCard
          on={!chat.presetId}
          lead={<SlidersIcon size={19} />}
          title="기본 프리셋 따르기"
          sub={def?.name ?? ""}
          onClick={() => void patchChat({ presetId: null }, "기본 프리셋을 따라가요")}
        />
        {list.map((p) => (
          <PickCard
            key={p.id}
            on={chat.presetId === p.id}
            lead={<SparklesIcon size={19} />}
            title={p.name}
            sub={subOf(p)}
            onClick={() => void patchChat({ presetId: p.id }, `"${p.name}"(으)로 바꿨어요`)}
          />
        ))}
      </div>
      <div className={styles.menuList}>
        <MenuRow
          icon={<SettingsIcon size={16} />}
          label="프리셋 옵션 · 답 길이 · 선택지"
          onClick={() => openModal("output")}
        />
        {stage >= 3 && (
          <MenuRow icon={<LayersIcon size={16} />} label="보낸 내용 보기 (AI에게 가는 글)" onClick={() => openModal("prompt")} />
        )}
      </div>
    </>
  );
}

/* ───────────────────────── 로어북 ───────────────────────── */

function LorebookTab({ chat, patchChat, onClose }: { chat: Chat; patchChat: PatchChat; onClose: () => void }) {
  const { lorebooks, refreshLibrary, refreshChats, openLibrary, toast } = useSpoonStore();
  const [creating, setCreating] = useState(false);
  const on = new Set(chat.lorebookIds);
  const charBooks = lorebooks.filter((l) => l.characterId === chat.characterId);
  const others = lorebooks.filter((l) => l.characterId !== chat.characterId);

  const toggle = (id: string, v: boolean) => {
    const next = new Set(on);
    if (v) next.add(id);
    else next.delete(id);
    // The library shows which rooms use each lorebook, so the room list is refreshed too.
    void patchChat({ lorebookIds: [...next] }).then(() => refreshChats());
  };

  const createForRoom = async () => {
    setCreating(true);
    try {
      const created = await api<{ id: string }>("/api/lorebooks", {
        method: "POST",
        body: JSON.stringify({
          name: `${chat.characterName} 설정`,
          description: `"${chat.title}" 대화용`,
          characterId: null,
          globalEnabled: false,
          entries: [],
        }),
      });
      await patchChat({ lorebookIds: [...on, created.id] });
      await Promise.all([refreshLibrary(), refreshChats()]);
      onClose();
      openLibrary("lorebooks", created.id);
      toast("이 대화에 켜진 새 로어북을 만들었어요. 항목을 채워 주세요!");
    } catch (e) {
      toast(e instanceof Error ? e.message : "로어북을 만들지 못했어요");
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <SecHead title="로어북">
        <button
          type="button"
          className="btn btn-surface btn-sm"
          onClick={() => {
            onClose();
            openLibrary("lorebooks");
          }}
        >
          관리
        </button>
      </SecHead>
      <p className={styles.lead}>대화에 키워드가 나오면 AI에게 살짝 보여 주는 설정 사전이에요.</p>

      {charBooks.map((b) => (
        <div key={b.id} className={styles.softCard}>
          <div className={styles.softHead}>
            <UserIcon size={17} />
            <b className={styles.grow}>캐릭터 로어북</b>
            <span className={styles.pillSoft}>항상 켜짐</span>
          </div>
          <small>
            {b.name} · {chat.characterName}에 딸린 항목 {b.entries.length}개
          </small>
        </div>
      ))}

      {others.length === 0 && charBooks.length === 0 && <p className={styles.faint}>만든 로어북이 없어요.</p>}

      {others.length > 0 && (
        <div className={styles.rows}>
          {others.map((b) => {
            const g = b.globalEnabled;
            return (
              <div key={b.id} className={styles.row}>
                <span className={styles.rowLead}>
                  <BookOpenIcon size={18} />
                </span>
                <span className={styles.rowText}>
                  <b>{b.name}</b>
                  <small>
                    항목 {b.entries.length}개{g ? " · 모든 대화에 켜짐" : ""}
                  </small>
                </span>
                <Switch on={g || on.has(b.id)} disabled={g} label={b.name} onChange={(v) => toggle(b.id, v)} />
              </div>
            );
          })}
        </div>
      )}

      <button type="button" className={`btn btn-surface ${styles.block}`} disabled={creating} onClick={() => void createForRoom()}>
        <PlusIcon size={14} />
        {creating ? "만드는 중..." : "이 대화용 로어북 만들기"}
      </button>
    </>
  );
}

/* ───────────────────────── 노트 ───────────────────────── */

function NoteTab({ chat, patchChat, onClose }: { chat: Chat; patchChat: PatchChat; onClose: () => void }) {
  const { chatUserNotes, refreshChatUserNotes, refreshLibrary, openLibrary, toast } = useSpoonStore();
  const [note, setNote] = useState(chat.userNote);
  useEffect(() => setNote(chat.userNote), [chat.id, chat.userNote]);
  const dirty = note !== chat.userNote;

  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newDefault, setNewDefault] = useState(false);
  const [busy, setBusy] = useState(false);

  const toggle = async (noteId: string, attached: boolean) => {
    try {
      await api(`/api/chats/${chat.id}/user-notes/${noteId}`, { method: "PUT", body: JSON.stringify({ attached }) });
      await refreshChatUserNotes(chat.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };

  const create = async () => {
    if (!newContent.trim()) return;
    setBusy(true);
    try {
      const created = await api<{ id: string }>("/api/user-notes", {
        method: "POST",
        body: JSON.stringify({ title: newTitle.trim() || "새 유저노트", content: newContent.trim(), globalEnabled: newDefault }),
      });
      await api(`/api/chats/${chat.id}/user-notes/${created.id}`, { method: "PUT", body: JSON.stringify({ attached: true }) });
      await Promise.all([refreshLibrary(), refreshChatUserNotes(chat.id)]);
      setNewTitle("");
      setNewContent("");
      setNewDefault(false);
      setAdding(false);
      toast("유저노트를 만들고 이 방에 켰어요");
    } catch (e) {
      toast(e instanceof Error ? e.message : "만들지 못했어요");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SecHead title="유저노트">
        <button
          type="button"
          className="btn btn-surface btn-sm"
          onClick={() => {
            onClose();
            openLibrary("notes");
          }}
        >
          관리
        </button>
      </SecHead>
      <p className={styles.lead}>자주 쓰는 지침·문체·규칙을 모아 둔 노트예요. 켜 둔 노트는 이 방에서 AI에게 같이 보내요.</p>

      {chatUserNotes.length === 0 && !adding && <p className={styles.faint}>모아 둔 유저노트가 없어요.</p>}
      {chatUserNotes.length > 0 && (
        <div className={styles.rows}>
          {chatUserNotes.map((n) => (
            <div key={n.id} className={styles.row}>
              <span className={styles.rowLead}>
                <NotebookIcon size={18} />
              </span>
              <span className={styles.rowText}>
                <b>{n.title}</b>
                <small className={styles.oneLine}>
                  {n.globalEnabled ? "새 방에 기본으로 켜짐 · " : ""}
                  {n.content}
                </small>
              </span>
              <Switch on={n.attached} label={n.title} onChange={(v) => void toggle(n.id, v)} />
            </div>
          ))}
        </div>
      )}

      {adding ? (
        <div className={styles.addCard}>
          <input
            className="input"
            placeholder="노트 이름 (예: 문체 부드럽게)"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <textarea
            className="textarea"
            rows={3}
            placeholder="AI에게 전할 지침"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
          />
          <label className={styles.switchRow}>
            <span className={styles.grow}>
              <b>새 방에도 기본으로 켜기</b>
            </span>
            <Switch on={newDefault} label="새 방에도 기본으로 켜기" onChange={setNewDefault} />
          </label>
          <div className={styles.btnRow}>
            <button type="button" className="btn btn-surface btn-sm" onClick={() => setAdding(false)}>
              취소
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !newContent.trim()}
              onClick={() => void create()}
            >
              {busy ? "만드는 중..." : "만들고 켜기"}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={`btn btn-surface ${styles.block}`} onClick={() => setAdding(true)}>
          <PlusIcon size={14} />새 유저노트 만들기
        </button>
      )}

      <h4 className={styles.h4}>이 방 전용 노트</h4>
      <p className={styles.lead}>이 대화에만 건네는 쪽지예요. 예: "지금은 비 오는 밤. 분위기를 차분하게 유지해."</p>
      <textarea
        className="textarea"
        rows={4}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="AI에게 전할 말"
      />
      <button
        type="button"
        className={`btn btn-primary ${styles.block}`}
        disabled={!dirty}
        onClick={() => void patchChat({ userNote: note }, "노트를 저장했어요")}
      >
        저장
      </button>
    </>
  );
}

/* ───────────────────────── UI 컴포넌트 ───────────────────────── */

function UiTab({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const { chatUiComponents, refreshChatUiComponents, openLibrary, toast } = useSpoonStore();

  const toggle = async (compId: string, attached: boolean) => {
    try {
      await api(`/api/chats/${chat.id}/ui-components/${compId}`, { method: "PUT", body: JSON.stringify({ attached }) });
      await refreshChatUiComponents(chat.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };

  return (
    <>
      <SecHead title="UI 컴포넌트">
        <button
          type="button"
          className="btn btn-surface btn-sm"
          onClick={() => {
            onClose();
            openLibrary("components");
          }}
        >
          관리
        </button>
      </SecHead>
      <p className={styles.lead}>
        켜면 AI가 답 속에 상태창 같은 태그를 넣고, 화면에서는 그 태그가 카드로 그려져요. 출력 규칙은 유저노트와 함께 AI에게
        전달돼요.
      </p>

      {chatUiComponents.length === 0 ? (
        <p className={styles.faint}>만든 UI 컴포넌트가 없어요. 관리에서 추가해 보세요.</p>
      ) : (
        <div className={styles.rows}>
          {chatUiComponents.map((comp) => {
            const noRule = !comp.promptGuide.trim();
            return (
              <div key={comp.id} className={styles.row}>
                <span className={styles.rowLead}>
                  <LayersIcon size={18} />
                </span>
                <span className={styles.rowText}>
                  <b>
                    {comp.name} <span className={styles.kind}>{comp.kind.toUpperCase()}</span>
                  </b>
                  <small className={styles.oneLine}>
                    <code>{`<${comp.tagName} />`}</code>
                    {comp.description ? ` · ${comp.description}` : ""}
                  </small>
                  {noRule && <small className={styles.warn}>출력 규칙이 비어 있어서 켜도 AI가 이 태그를 몰라요.</small>}
                </span>
                <Switch on={comp.attached} label={comp.name} onChange={(v) => void toggle(comp.id, v)} />
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/* ───────────────────────── 캐릭터 ───────────────────────── */

function CharacterTab({
  chat,
  openModal,
  onClose,
}: {
  chat: Chat;
  openModal: (k: ChatModalKind) => void;
  onClose: () => void;
}) {
  const { characters, messages, setEditingCharacterId, setPage } = useSpoonStore();
  const c = characters.find((x) => x.id === chat.characterId);
  const bookmarked = messages.filter((m) => m.bookmarked).length;
  const desc = c ? (c.useTranslation && c.translatedDescription) || c.description : "";
  return (
    <>
      <div className={styles.charHead}>
        <CharacterAvatar name={chat.characterName} avatarUrl={chat.characterAvatar} accentColor={chat.characterAccent} size={64} />
        <div className={styles.grow}>
          <h3 className={styles.h3} style={{ margin: 0 }}>
            {chat.characterName}
          </h3>
          {c?.tagline && <p className={styles.lead} style={{ margin: "4px 0 0" }}>{(c.useTranslation && c.translatedTagline) || c.tagline}</p>}
          <div className={styles.btnRow}>
            {c && (
              <button
                type="button"
                className="btn btn-surface btn-sm"
                onClick={() => {
                  onClose();
                  setEditingCharacterId(c.id);
                  setPage("studio");
                }}
              >
                <EditIcon size={13} />
                카드 고치기
              </button>
            )}
          </div>
        </div>
      </div>

      <div className={styles.menuList}>
        <MenuRow icon={<ImageIcon size={16} />} label="캐릭터 정보 · 삽화 앨범" onClick={() => openModal("album")} />
        <MenuRow
          icon={<BookmarkIcon size={16} filled={bookmarked > 0} />}
          label="북마크 모아보기"
          right={<span className={`badge ${bookmarked > 0 ? "badge-accent" : ""}`}>{bookmarked}개</span>}
          onClick={() => openModal("bookmarks")}
        />
      </div>

      {desc && (
        <>
          <h4 className={styles.h4}>설명</h4>
          <p className={styles.desc}>{desc}</p>
        </>
      )}
    </>
  );
}

/* ───────────────────────── 설정 ───────────────────────── */

function ChatTab({
  chat,
  patchChat,
  openModal,
  onClose,
}: {
  chat: Chat;
  patchChat: PatchChat;
  openModal: (k: ChatModalKind) => void;
  onClose: () => void;
}) {
  const {
    messages,
    roomSetups,
    proactive,
    settings,
    updateSettings,
    openChat,
    refreshChats,
    startChatWithCharacter,
    setPage,
    toast,
    askConfirm,
  } = useSpoonStore();
  const [title, setTitle] = useState(chat.title);
  const [triggering, setTriggering] = useState(false);
  useEffect(() => setTitle(chat.title), [chat.id, chat.title]);
  const sameModeSetups = roomSetups.filter((s) => s.mode === chat.mode);

  const proactivePatch = async (patch: Record<string, unknown>) => {
    await api(`/api/chats/${chat.id}/proactive`, { method: "PATCH", body: JSON.stringify(patch) });
    await openChat(chat.id);
  };

  const proactiveNow = async () => {
    setTriggering(true);
    try {
      await api(`/api/chats/${chat.id}/proactive/trigger`, { method: "POST" });
      await openChat(chat.id);
      toast(`${chat.characterName}에게서 선톡이 도착했어요!`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "선톡 요청 실패");
    } finally {
      setTriggering(false);
    }
  };

  const branchHere = async () => {
    const lastSeq = messages[messages.length - 1]?.seq ?? 1;
    const created = await api<{ id: string; title: string }>(`/api/chats/${chat.id}/branch`, {
      method: "POST",
      body: JSON.stringify({ upToSeq: lastSeq }),
    });
    await refreshChats();
    await openChat(created.id);
    onClose();
    toast(`새 분기 방 "${created.title}"을 만들었어요!`);
  };

  const deleteRoom = async () => {
    const ok = await askConfirm({
      title: "이 대화를 지울까요?",
      message: "메시지와 기억, 휴지통, 이 방에서만 쓰인 그림이 모두 지워지고 되돌릴 수 없어요.",
      confirmText: "지우기",
      danger: true,
    });
    if (!ok) return;
    await api(`/api/chats/${chat.id}`, { method: "DELETE" });
    await refreshChats();
    onClose();
    setPage("home");
    toast("대화를 지웠어요");
  };

  return (
    <>
      <SecHead title="대화 설정" />
      <div className={styles.fieldLabel}>대화 이름</div>
      <div className={styles.inputRow}>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button
          type="button"
          className="btn btn-surface btn-sm"
          disabled={title === chat.title || !title.trim()}
          onClick={() => void patchChat({ title }, "이름을 바꿨어요")}
        >
          저장
        </button>
      </div>
      <label className={styles.switchRow}>
        <span className={styles.grow}>
          <b>대화 목록 위에 고정</b>
        </span>
        <Switch
          on={chat.pinned}
          label="대화 목록 위에 고정"
          onChange={(v) => void patchChat({ pinned: v }).then(() => refreshChats())}
        />
      </label>

      {chat.mode === "talk" && proactive && (
        <>
          <h4 className={styles.h4}>캐릭터 선톡</h4>
          <label className={styles.switchRow}>
            <span className={styles.grow}>
              <b>먼저 말 걸기 (이 방)</b>
              <small>
                {settings.globalProactiveEnabled
                  ? `대화 없이 조용할 때 ${chat.characterName}이(가) 먼저 안부 톡을 보내요.`
                  : "아래 '모든 톡방 선톡'이 꺼져 있어서 지금은 오지 않아요."}
              </small>
            </span>
            <Switch on={proactive.enabled} label="선톡" onChange={(v) => void proactivePatch({ enabled: v })} />
          </label>
          <div className={styles.twoCol}>
            <label>
              <span className={styles.fieldLabel}>기다리는 시간</span>
              <select
                className="select"
                value={proactive.waitMinutes}
                onChange={(e) => void proactivePatch({ waitMinutes: Number(e.target.value) })}
              >
                <option value={10}>10분</option>
                <option value={30}>30분</option>
                <option value={60}>1시간</option>
                <option value={180}>3시간</option>
                <option value={360}>6시간</option>
              </select>
            </label>
            <label>
              <span className={styles.fieldLabel}>하루 최대</span>
              <select
                className="select"
                value={proactive.dailyCap}
                onChange={(e) => void proactivePatch({ dailyCap: Number(e.target.value) })}
              >
                <option value={1}>1회</option>
                <option value={3}>3회</option>
                <option value={5}>5회</option>
                <option value={10}>10회</option>
              </select>
            </label>
          </div>
          <button type="button" className={`btn btn-soft btn-sm ${styles.block}`} disabled={triggering} onClick={() => void proactiveNow()}>
            <BellIcon size={14} />
            {triggering ? "선톡 오는 중..." : "지금 선톡 받아보기"}
          </button>
          <label className={styles.switchRow}>
            <span className={styles.grow}>
              <b>모든 톡방 선톡</b>
              <small>끄면 모든 톡방에서 캐릭터가 먼저 말을 걸지 않아요. 방마다 켜 둔 설정은 그대로 남아요.</small>
            </span>
            <Switch
              on={settings.globalProactiveEnabled}
              label="모든 톡방 선톡"
              onChange={async (v) => {
                await updateSettings({ globalProactiveEnabled: v });
                toast(v ? "모든 톡방 선톡을 다시 켰어요" : "모든 톡방 선톡을 껐어요");
              }}
            />
          </label>
        </>
      )}

      <h4 className={styles.h4}>화면 · 출력</h4>
      <div className={styles.menuList}>
        <MenuRow icon={<PaletteIcon size={16} />} label="테마 설정" onClick={() => openModal("viewer")} />
        <MenuRow icon={<SettingsIcon size={16} />} label="출력 · 선택지 · 기타 설정" onClick={() => openModal("output")} />
        <MenuRow
          icon={<PinIcon size={16} />}
          label="방 세팅 저장 · 불러오기"
          right={<span className="badge">{sameModeSetups.length}</span>}
          onClick={() => openModal("setups")}
        />
      </div>

      <h4 className={styles.h4}>새로 열기 · 내보내기</h4>
      <div className={styles.menuList}>
        <MenuRow
          icon={chat.mode === "talk" ? <BookOpenIcon size={16} /> : <MessageCircleIcon size={16} />}
          label={chat.mode === "talk" ? "이 캐릭터로 새 롤플 방 열기" : "이 캐릭터로 새 톡방 열기"}
          onClick={async () => {
            onClose();
            const otherMode = chat.mode === "talk" ? "rp" : "talk";
            await startChatWithCharacter(chat.characterId, otherMode);
            toast(otherMode === "talk" ? `${chat.characterName}와 새 톡방을 열었어요!` : `${chat.characterName}와 새 롤플방을 열었어요!`);
          }}
        />
        <MenuRow icon={<BranchIcon size={16} />} label="지금 시점에서 새 분기 만들기" onClick={() => void branchHere()} />
        <a className={styles.menuRow} href={`/api/transfer/chat/${chat.id}/jsonl`} download>
          <span className={styles.menuIcon}>
            <DownloadIcon size={16} />
          </span>
          <span className={styles.grow}>JSONL로 내보내기 (다른 앱용)</span>
          <ChevronRightIcon size={15} />
        </a>
      </div>

      <h4 className={styles.h4}>지운 메시지</h4>
      <div className={styles.menuList}>
        <MenuRow icon={<TrashIcon size={16} />} label="휴지통 (30일 안에 되살리기)" onClick={() => openModal("trash")} />
      </div>

      <h4 className={`${styles.h4} ${styles.danger}`}>위험한 곳</h4>
      <button type="button" className={`btn ${styles.block} ${styles.dangerBtn}`} onClick={() => void deleteRoom()}>
        <TrashIcon size={15} />
        대화 지우기
      </button>
    </>
  );
}
