import React, { useEffect, useMemo, useState } from "react";
import {
  choicePickIds,
  estimateTokens,
  inferIconProvider,
  lastSummarizedSeq,
  memoryCardTarget,
  type ChatCostEstimate,
  type MemoryCard,
  type PresetChoiceBlock,
} from "@spoon/shared";
import { api } from "../store/api";
import { copyText } from "../lib/clipboard";
import { resolveFontCss, useSpoonStore } from "../store/useSpoonStore";
import { planMemorySend } from "../store/memoryPlan";
import { CharacterAvatar } from "./CharacterAvatar";
import { SandboxComponentFrame } from "./SandboxComponentFrame";
import { SceneBoardPanel } from "./SceneBoardPanel";
import {
  BookmarkIcon,
  BrainIcon,
  CloseIcon,
  CodeIcon,
  CompassIcon,
  CopyIcon,
  EditIcon,
  FeatherIcon,
  LayersIcon,
  PaletteIcon,
  PinIcon,
  ProviderIcon,
  RefreshIcon,
  SettingsIcon,
  SparklesIcon,
  TrashIcon,
} from "./Icons";
import styles from "./ChatModals.module.css";

export type ChatModalKind = null | "impersonate" | "album" | "viewer" | "memory" | "board" | "output" | "setups" | "bookmarks" | "prompt" | "trash";

export function ChatModals({
  kind,
  onClose,
  costEstimate,
  onRunImpersonate,
  onJumpToMessage,
}: {
  kind: ChatModalKind;
  onClose: () => void;
  costEstimate: ChatCostEstimate | null;
  onRunImpersonate: (direction?: string) => void;
  onJumpToMessage?: (msgId: string) => void;
}) {
  if (!kind) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`${styles.modalCard} ${kind === "memory" || kind === "board" || kind === "prompt" ? styles.modalCardWide : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        {kind === "impersonate" && (
          <ImpersonateSheet onClose={onClose} costEstimate={costEstimate} onRun={onRunImpersonate} />
        )}
        {kind === "album" && <AlbumSheet onClose={onClose} />}
        {kind === "viewer" && <ViewerSheet onClose={onClose} />}
        {(kind === "memory" || kind === "board") && (
          <MemorySheet onClose={onClose} initialTab={kind === "board" ? "board" : "short"} />
        )}
        {kind === "output" && <OutputSettingsSheet onClose={onClose} />}
        {kind === "setups" && <RoomSetupsSheet onClose={onClose} />}
        {kind === "bookmarks" && <BookmarksSheet onClose={onClose} onJumpToMessage={onJumpToMessage} />}
        {kind === "prompt" && <PromptPeekSheet onClose={onClose} />}
        {kind === "trash" && <TrashSheet onClose={onClose} />}
      </div>
    </div>
  );
}

/* ── 1. 대필 안내 & 실행 모달 ── */
function ImpersonateSheet({
  onClose,
  costEstimate,
  onRun,
}: {
  onClose: () => void;
  costEstimate: ChatCostEstimate | null;
  onRun: (direction?: string) => void;
}) {
  const [direction, setDirection] = useState("");
  const showPrices = useSpoonStore((st) => st.settings.showPrices);
  const estLabel =
    costEstimate?.priceSource === "demo"
      ? "무료 (연습 모드)"
      : !showPrices
        ? "현재 모델로 1회 호출해요"
        : costEstimate && costEstimate.priceSource !== "unknown"
        ? `약 ₩${costEstimate.avgTotalKrw < 1 ? costEstimate.avgTotalKrw.toFixed(1) : Math.round(costEstimate.avgTotalKrw).toLocaleString()} (1회 호출)`
        : "현재 모델 1회 호출 비용 발생";

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <FeatherIcon size={17} />
          <strong>대필 (내 답장 대신 써주기)</strong>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.infoBox}>
          <strong>어떤 기능인가요?</strong>
          <p>
            어떻게 답할지 막막할 때, AI가 <strong>내 페르소나 시점</strong>에서 자연스러운 다음 대사·행동을 대신 써서
            입력창에 채워주는 기능이에요.
          </p>
          <p style={{ marginTop: 6 }}>
            생성된 글은 <strong>바로 전송되지 않고 입력창에 들어가니</strong>, 직접 확인하고 마음에 맞게 고쳐서 보낼 수
            있어요!
          </p>
        </div>

        <div className={styles.costLine}>
          <span>예상 비용</span>
          <strong>{estLabel}</strong>
        </div>

        <div>
          <label className={styles.label}>원하는 방향 (선택 · 비워둬도 OK)</label>
          <input
            className="input"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            placeholder="예: 살짝 당황하면서 농담으로 넘기는 느낌으로 써줘"
          />
        </div>

        <div className={styles.footerBtns}>
          <button className="btn btn-surface" onClick={onClose}>
            취소
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              onClose();
              onRun(direction.trim() || undefined);
            }}
          >
            <FeatherIcon size={14} />
            <span>대필 생성하기</span>
          </button>
        </div>
      </div>
    </>
  );
}

/* ── 2. 앨범 & 캐릭터 정보 모달 (+ 장면 그리기 삽화 생성!) ── */
function AlbumSheet({ onClose }: { onClose: () => void }) {
  const { activeChat, characters, messages, openChat, setPage, toast, settings, updateSettings } = useSpoonStore();
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [cue, setCue] = useState("");
  const [drawing, setDrawing] = useState(false);
  const char = characters.find((c) => c.id === activeChat?.characterId);

  const handleDrawScene = async () => {
    if (!activeChat) return;
    setDrawing(true);
    try {
      await api("/api/image-gen/generate", {
        method: "POST",
        body: JSON.stringify({
          prompt: cue.trim(),
          chatId: activeChat.id,
          appendToChat: true,
        }),
      });
      setCue("");
      await openChat(activeChat.id);
      toast("장면 삽화를 생성해서 채팅방과 앨범에 담았어요!");
    } catch (e) {
      toast(e instanceof Error ? e.message : "삽화 생성 실패");
    } finally {
      setDrawing(false);
    }
  };

  const images = useMemo(() => {
    const found: Array<{ url: string; caption: string }> = [];
    const seen = new Set<string>();
    if (char?.avatarUrl) {
      seen.add(char.avatarUrl);
      found.push({ url: char.avatarUrl, caption: `${char.name} 프로필` });
    }
    const htmlImgRe = /<img[^>]+src=["']([^"']+)["']/gi;
    const mdImgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
    for (const m of messages) {
      let match: RegExpExecArray | null;
      while ((match = htmlImgRe.exec(m.content)) !== null) {
        if (!seen.has(match[1])) {
          seen.add(match[1]);
          found.push({ url: match[1], caption: `${m.seq}턴 삽화` });
        }
      }
      while ((match = mdImgRe.exec(m.content)) !== null) {
        if (!seen.has(match[1])) {
          seen.add(match[1]);
          found.push({ url: match[1], caption: `${m.seq}턴 삽화` });
        }
      }
    }
    return found;
  }, [char?.avatarUrl, char?.name, messages]);

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <SparklesIcon size={17} />
          <strong>캐릭터 정보 & 삽화 앨범</strong>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        {char && (
          <div className={styles.charInfoCard}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <CharacterAvatar name={char.name} avatarUrl={char.avatarUrl} accentColor={char.accentColor} size={48} rounded="md" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <strong style={{ fontSize: 15 }}>{char.name}</strong>
                <div className={styles.muted}>{char.tagline || "소개 없음"}</div>
              </div>
            </div>
            {char.description && (
              <details className={styles.detailsBox}>
                <summary>상세 설명 보기</summary>
                <p className={styles.descText}>{char.description}</p>
              </details>
            )}
          </div>
        )}

        <div>
          <label className={styles.switchRow} style={{ marginBottom: 10 }}>
            <div>
              <strong>자동 삽화</strong>
              <span>
                {activeChat?.mode === "talk"
                  ? "롤플 방에서 AI 답장이 올 때마다 장면을 그려 답장 아래에 붙여요. (톡방에서는 그리지 않아요)"
                  : "AI 답장이 올 때마다 장면을 자동으로 그려 답장 아래에 붙여요. 그릴 때마다 이미지 API 사용료가 들어요."}
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.autoIllustration}
              onChange={(e) => {
                void updateSettings({ autoIllustration: e.target.checked });
                toast(e.target.checked ? "자동 삽화를 켰어요. 다음 답장부터 그려요!" : "자동 삽화를 껐어요.");
              }}
            />
          </label>
          <div className={styles.infoBox} style={{ marginBottom: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            <div className={styles.rowBetween}>
              <strong style={{ fontSize: 13 }}>지금 장면 직접 그리기</strong>
              <button
                className="btn btn-ghost btn-sm"
                style={{ fontSize: 11.5, padding: "2px 6px" }}
                onClick={() => {
                  onClose();
                  setPage("settings");
                }}
              >
                이미지 API 설정 ›
              </button>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input"
                style={{ padding: "7px 10px", fontSize: 12.5 }}
                value={cue}
                onChange={(e) => setCue(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !drawing && void handleDrawScene()}
                placeholder="비워두면 최근 대화를 자동 묘사 · 추가 연출 입력 가능"
              />
              <button className="btn btn-primary btn-sm" disabled={drawing} onClick={() => void handleDrawScene()}>
                <SparklesIcon size={13} />
                <span>{drawing ? "그리는 중..." : "장면 그리기"}</span>
              </button>
            </div>
          </div>

          <div className={styles.rowBetween} style={{ marginBottom: 10 }}>
            <strong style={{ fontSize: 13.5 }}>이 방의 이미지 앨범</strong>
            <span className="badge">{images.length}장</span>
          </div>
          {images.length === 0 ? (
            <div className={styles.emptyBox}>
              아직 대화 중에 출력된 삽화 이미지가 없어요. 본문에 이미지가 출력되면 이곳에 자동으로 모여요!
            </div>
          ) : (
            <div className={styles.albumGrid}>
              {images.map((img) => (
                <button key={img.url} className={styles.albumTile} onClick={() => setZoomUrl(img.url)}>
                  <img src={img.url} alt={img.caption} />
                  <span>{img.caption}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {zoomUrl && (
          <div className={styles.lightbox} onClick={() => setZoomUrl(null)}>
            <img src={zoomUrl} alt="확대 이미지" />
          </div>
        )}
      </div>
    </>
  );
}

/* ── 3. 테마 설정 모달 (글자 · 문단 + 실시간 미리보기) ── */
function ViewerSheet({ onClose }: { onClose: () => void }) {
  const { settings, updateSettings } = useSpoonStore();
  const [subTab, setSubTab] = useState<"font" | "paragraph">("font");

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <PaletteIcon size={17} />
          <strong>테마 설정</strong>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.segmented3} style={{ gridTemplateColumns: "1fr 1fr" }}>
          <button
            className={`${styles.segBtn} ${subTab === "font" ? styles.segActive : ""}`}
            onClick={() => setSubTab("font")}
          >
            글자 · 테마
          </button>
          <button
            className={`${styles.segBtn} ${subTab === "paragraph" ? styles.segActive : ""}`}
            onClick={() => setSubTab("paragraph")}
          >
            문단 · 들여쓰기
          </button>
        </div>

        {subTab === "font" ? (
          <>
            {/* Theme Visual Mini Cards */}
            <div className={styles.themeCardGrid}>
              {([
                ["white", "퓨어 화이트", "#ffffff", "#d8dee8"],
                ["paper", "웜 페이퍼", "#f6f3ec", "#d4cbb9"],
                ["dark", "소프트 다크", "#181b22", "#363c4a"],
              ] as const).map(([id, label, bg, bar]) => (
                <button
                  key={id}
                  className={`${styles.themeMini} ${settings.theme === id ? styles.themeMiniActive : ""}`}
                  onClick={() => void updateSettings({ theme: id })}
                >
                  <div className={styles.themePreviewTop} style={{ background: bg }}>
                    <span style={{ background: bar, width: "70%" }} />
                    <span style={{ background: bar, width: "90%" }} />
                    <span style={{ background: bar, width: "55%" }} />
                  </div>
                  <div className={styles.themeMiniLabel}>{label}</div>
                </button>
              ))}
            </div>

            <div className={styles.settingRow}>
              <span>포인트 컬러</span>
              <div style={{ display: "flex", gap: 6 }}>
                {([
                  ["coral", "#f0567d", "코랄"],
                  ["blue", "#2f7cf6", "블루"],
                  ["mint", "#10b981", "민트"],
                  ["mono", "linear-gradient(135deg, #222226 50%, #e6e6ea 50%)", "흑백"],
                ] as const).map(([id, hex, label]) => (
                  <button
                    key={id}
                    className={`btn btn-sm ${settings.accent === id ? "btn-soft" : "btn-surface"}`}
                    onClick={() => void updateSettings({ accent: id })}
                  >
                    <span style={{ width: 9, height: 9, borderRadius: 99, background: hex, display: "inline-block" }} />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.settingRow}>
              <span>글자 크기</span>
              <div className={styles.stepper}>
                <button onClick={() => void updateSettings({ fontSize: Math.max(13, settings.fontSize - 1) })}>−</button>
                <strong>{settings.fontSize} px</strong>
                <button onClick={() => void updateSettings({ fontSize: Math.min(20, settings.fontSize + 1) })}>+</button>
              </div>
            </div>

            <div className={styles.settingRow}>
              <span>줄 간격</span>
              <div className={styles.stepper}>
                <button onClick={() => void updateSettings({ lineHeight: Math.max(1.4, Math.round((settings.lineHeight - 0.1) * 10) / 10) })}>−</button>
                <strong>{settings.lineHeight.toFixed(1)}</strong>
                <button onClick={() => void updateSettings({ lineHeight: Math.min(2.2, Math.round((settings.lineHeight + 0.1) * 10) / 10) })}>+</button>
              </div>
            </div>

            <div className={styles.settingRow}>
              <span>자간</span>
              <div className={styles.stepper}>
                <button onClick={() => void updateSettings({ letterSpacing: Math.max(-0.04, Math.round((settings.letterSpacing - 0.01) * 100) / 100) })}>−</button>
                <strong>{settings.letterSpacing === 0 ? "기본" : `${settings.letterSpacing > 0 ? "+" : ""}${settings.letterSpacing}em`}</strong>
                <button onClick={() => void updateSettings({ letterSpacing: Math.min(0.08, Math.round((settings.letterSpacing + 0.01) * 100) / 100) })}>+</button>
              </div>
            </div>

            <div className={styles.settingRow} style={{ alignItems: "flex-start" }}>
              <span style={{ paddingTop: 5 }}>글씨체</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end", maxWidth: 290 }}>
                {([
                  ["serif", "명조체"],
                  ["sans", "고딕체"],
                  ["paperlogy", "페이퍼로지"],
                  ["gyeonggi", "경기천년바탕"],
                ] as const).map(([fId, label]) => (
                  <button
                    key={fId}
                    className={`btn btn-sm ${settings.fontFamily === fId ? "btn-soft" : "btn-surface"}`}
                    onClick={() => void updateSettings({ fontFamily: fId })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <label className={styles.settingRow} style={{ cursor: "pointer" }}>
              <span>대사("...") 컬러 강조</span>
              <input
                type="checkbox"
                checked={settings.highlightDialogue}
                onChange={(e) => void updateSettings({ highlightDialogue: e.target.checked })}
              />
            </label>

            <div className={styles.settingRow}>
              <span>본문 이미지 표시</span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className={`btn btn-sm ${settings.imageDisplay === "show" ? "btn-soft" : "btn-surface"}`}
                  onClick={() => void updateSettings({ imageDisplay: "show" })}
                >
                  표시
                </button>
                <button
                  className={`btn btn-sm ${settings.imageDisplay === "hide" ? "btn-soft" : "btn-surface"}`}
                  onClick={() => void updateSettings({ imageDisplay: "hide" })}
                >
                  숨김
                </button>
              </div>
            </div>

            <div>
              <div className={styles.label}>글자 미리보기</div>
              <div
                className={styles.previewBox}
                style={{
                  fontFamily: resolveFontCss(settings.fontFamily),
                  fontSize: `${settings.fontSize}px`,
                  lineHeight: settings.lineHeight,
                  letterSpacing: `${settings.letterSpacing}em`,
                }}
              >
                그가 찻잔을 내려놓으며 피식 웃었다.{" "}
                <span className={settings.highlightDialogue ? "dialogue-highlight" : undefined}>
                  "벌써 쏟아지는데, 무슨 비가 오려나 타령이야."
                </span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className={styles.settingRow}>
              <span>본문 너비</span>
              <div className={styles.stepper}>
                <button onClick={() => void updateSettings({ contentWidth: Math.max(540, (settings.contentWidth || 700) - 24) })}>−</button>
                <strong>{settings.contentWidth || 700} px</strong>
                <button onClick={() => void updateSettings({ contentWidth: Math.min(900, (settings.contentWidth || 700) + 24) })}>+</button>
              </div>
            </div>

            <div className={styles.settingRow}>
              <span>문단 정렬</span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className={`btn btn-sm ${settings.textAlign === "left" ? "btn-soft" : "btn-surface"}`}
                  onClick={() => void updateSettings({ textAlign: "left" })}
                >
                  기본 (왼쪽)
                </button>
                <button
                  className={`btn btn-sm ${settings.textAlign === "justify" ? "btn-soft" : "btn-surface"}`}
                  onClick={() => void updateSettings({ textAlign: "justify" })}
                >
                  양쪽 정렬
                </button>
              </div>
            </div>

            <label className={styles.settingRow} style={{ cursor: "pointer" }}>
              <span>문단 첫 줄 들여쓰기</span>
              <input
                type="checkbox"
                checked={settings.paragraphIndent}
                onChange={(e) => void updateSettings({ paragraphIndent: e.target.checked })}
              />
            </label>

            <div className={styles.settingRow}>
              <span>줄바꿈 구분</span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className={`btn btn-sm ${settings.singleNewlineMode === "br" ? "btn-soft" : "btn-surface"}`}
                  onClick={() => void updateSettings({ singleNewlineMode: "br" })}
                >
                  빈 줄만 문단
                </button>
                <button
                  className={`btn btn-sm ${settings.singleNewlineMode === "paragraph" ? "btn-soft" : "btn-surface"}`}
                  onClick={() => void updateSettings({ singleNewlineMode: "paragraph" })}
                >
                  모두 문단
                </button>
              </div>
            </div>

            <div className={styles.settingRow}>
              <span>문단 간격</span>
              <div style={{ display: "flex", gap: 6 }}>
                {([
                  ["compact", "좁게"],
                  ["normal", "기본"],
                  ["wide", "넓게"],
                ] as const).map(([v, label]) => (
                  <button
                    key={v}
                    className={`btn btn-sm ${settings.paragraphSpacing === v ? "btn-soft" : "btn-surface"}`}
                    onClick={() => void updateSettings({ paragraphSpacing: v })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className={styles.label}>문단 미리보기</div>
              <div
                className={styles.previewBox}
                style={{
                  fontFamily: resolveFontCss(settings.fontFamily),
                  fontSize: `${settings.fontSize}px`,
                  lineHeight: settings.lineHeight,
                  textAlign: settings.textAlign,
                }}
              >
                <p style={{ margin: `0 0 ${settings.paragraphSpacing === "compact" ? 6 : settings.paragraphSpacing === "wide" ? 20 : 12}px`, textIndent: settings.paragraphIndent ? "1em" : 0 }}>
                  네 편지를 오래도록 간직하고 있었어.
                </p>
                <p style={{ margin: 0, textIndent: settings.paragraphIndent ? "1em" : 0 }}>
                  그는 품속에서 반듯하게 접힌 편지 봉투를 조용히 꺼내 테이블 위에 올려놓았다.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/* ── 4. 기억 창 모달 (단기 요약 · 장기 줄거리 · 장면 보드 + 기억 모델 선택) ── */
function MemorySheet({ onClose, initialTab = "short" }: { onClose: () => void; initialTab?: "short" | "long" | "board" }) {
  const { activeChat, messages, memories, models, settings, updateSettings, openChat, toast, askConfirm } = useSpoonStore();
  const [tierTab, setTierTab] = useState<"short" | "long" | "board">(initialTab);
  const [archiveTab, setArchiveTab] = useState<"active" | "archived">("active");
  const [showSettings, setShowSettings] = useState(false);

  React.useEffect(() => {
    setTierTab(initialTab);
  }, [initialTab]);

  const [summarizing, setSummarizing] = useState(false);
  const [folding, setFolding] = useState(false);
  const [regenId, setRegenId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSummary, setNewSummary] = useState("");
  const [newKind, setNewKind] = useState<"short" | "long">("short");

  const [editId, setEditId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editKind, setEditKind] = useState<"short" | "long">("short");
  const [customGuide, setCustomGuide] = useState(settings.memoryCustomInstruction || "");

  if (!activeChat) return null;

  const activeShorts = memories.filter((m) => m.kind === "short" && !m.archived);
  const archivedShorts = memories.filter((m) => m.kind === "short" && m.archived);
  const activeLongs = memories.filter((m) => m.kind === "long" && !m.archived);
  const archivedLongs = memories.filter((m) => m.kind === "long" && m.archived);

  // Calculate which memory IDs will actually be sent on the next turn (mirrors server prompt.ts)
  const { sentIdSet, sentTotalTokens } = useMemo(() => {
    const plan = planMemorySend(memories, settings, activeChat.memoryEnabled);
    return { sentIdSet: plan.ids, sentTotalTokens: plan.tokens };
  }, [
    activeChat.memoryEnabled,
    memories,
    settings.memoryLongEnabled,
    settings.memoryMaxTokens,
    settings.memoryRecentShortCount,
  ]);

  const maxSummarizedSeq = lastSummarizedSeq(memories);
  const unsummarizedCount = messages.filter((m) => !m.hidden && m.seq > maxSummarizedSeq).length;

  const activeMemModel =
    models.find((m) => m.id === settings.memoryModelConfigId) ??
    models.find((m) => m.isDefaultMemory) ??
    models.find((m) => m.isDefaultChat) ??
    models[0];

  const listToShow =
    tierTab === "short"
      ? archiveTab === "active"
        ? activeShorts
        : archivedShorts
      : archiveTab === "active"
        ? activeLongs
        : archivedLongs;

  const handleSummarize = async () => {
    setSummarizing(true);
    try {
      const card = await api<MemoryCard | null>(`/api/chats/${activeChat.id}/memories/summarize`, { method: "POST" });
      await openChat(activeChat.id);
      toast(card ? "새 단기 요약을 생성했어요!" : "아직 요약할 새 메시지가 없어요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "요약 생성 실패");
    } finally {
      setSummarizing(false);
    }
  };

  const handleFoldNow = async () => {
    setFolding(true);
    try {
      const card = await api<MemoryCard | null>(`/api/chats/${activeChat.id}/memories/fold`, { method: "POST" });
      await openChat(activeChat.id);
      if (card) {
        setTierTab("long");
        setArchiveTab("active");
        toast("활성 단기 요약을 모아 장기 줄거리로 압축했어요!");
      } else {
        toast("압축할 활성 단기 요약이 없어요.");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "장기 줄거리 압축 실패");
    } finally {
      setFolding(false);
    }
  };

  const handleRegenerate = async (m: MemoryCard) => {
    setRegenId(m.id);
    try {
      await api(`/api/memories/${m.id}/regenerate`, { method: "POST" });
      await openChat(activeChat.id);
      toast("해당 구간 요약을 다시 생성했어요!");
    } catch (e) {
      toast(e instanceof Error ? e.message : "재생성 실패");
    } finally {
      setRegenId(null);
    }
  };

  const handleManualAdd = async () => {
    if (!newSummary.trim()) return;
    await api(`/api/chats/${activeChat.id}/memories`, {
      method: "POST",
      body: JSON.stringify({
        title: newTitle.trim() || (newKind === "long" ? "직접 적은 장기 줄거리" : "직접 적은 단기 기억"),
        summary: newSummary.trim(),
        keywords: [],
        kind: newKind,
        pinned: true,
      }),
    });
    setNewTitle("");
    setNewSummary("");
    setAdding(false);
    setTierTab(newKind);
    setArchiveTab("active");
    await openChat(activeChat.id);
    toast("기억 카드를 직접 추가했어요!");
  };

  const startEdit = (m: MemoryCard) => {
    setEditId(m.id);
    setEditTitle(m.title);
    setEditSummary(m.summary);
    setEditKind(m.kind);
  };

  const renderCard = (m: MemoryCard, idx: number, total: number) => {
    const num = total - idx;
    const tok = estimateTokens(`${m.title} ${m.summary}`);
    const target = memoryCardTarget(m.kind, settings.memorySummaryLength);
    const overTarget = tok > target;
    const isSent = sentIdSet.has(m.id);
    const isExpanded = Boolean(expandedIds[m.id]);
    const isLongText = m.summary.length > 220;

    return (
      <div key={m.id} className={styles.memCard}>
        <div className={styles.memCardBody}>
          <div className={styles.rowBetween}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <SparklesIcon size={13} />
              <strong style={{ fontSize: 13 }}>
                {m.kind === "long" ? `장기 줄거리 #${num}` : `단기기억 #${num}`}
              </strong>
              {isSent && <span className="badge badge-accent">이번 턴 전송</span>}
              {m.archived && <span className="badge">숨김·보관</span>}
            </div>
            <button
              className="btn btn-ghost btn-icon"
              style={{ width: 26, height: 26, color: m.pinned ? "var(--sp-accent)" : undefined }}
              onClick={async () => {
                await api(`/api/memories/${m.id}`, { method: "PATCH", body: JSON.stringify({ pinned: !m.pinned }) });
                await openChat(activeChat.id);
              }}
              title={m.pinned ? "고정 해제" : "항상 전송 고정"}
            >
              <PinIcon size={13} filled={m.pinned} />
            </button>
          </div>

          <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 4 }}>{m.title}</div>

          <div className={styles.memMetaRow}>
            <span className="badge" style={m.source === "auto" ? { color: "#10b981", background: "rgba(16,185,129,0.12)" } : undefined}>
              {m.source === "manual" ? "수동" : "자동"}
            </span>
            {m.toSeq > 0 && (
              <span className="badge">
                메시지 {m.fromSeq === m.toSeq ? m.toSeq : `${m.fromSeq}-${m.toSeq}`}
              </span>
            )}
            <span
              className="badge"
              style={{
                fontFamily: "monospace",
                ...(overTarget ? { color: "#ef4444", background: "rgba(239,68,68,0.12)", fontWeight: 700 } : {}),
              }}
              title={
                overTarget
                  ? `권장 길이(약 ${target.toLocaleString()} 토큰)보다 길어요. 그래도 그대로 저장되고 AI에게도 그대로 보내요. 줄이고 싶으면 편집하거나 다시 만들어 주세요.`
                  : `권장 길이 약 ${target.toLocaleString()} 토큰`
              }
            >
              ~{tok.toLocaleString()}/{target.toLocaleString()} tok
            </span>
          </div>

          {editId === m.id ? (
            <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 7 }}>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  style={{ padding: "6px 9px", fontSize: 12.5 }}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="기억 제목"
                />
                <select
                  className="select"
                  style={{ width: 112, padding: "6px 8px", fontSize: 12 }}
                  value={editKind}
                  onChange={(e) => setEditKind(e.target.value as "short" | "long")}
                >
                  <option value="short">단기 요약</option>
                  <option value="long">장기 줄거리</option>
                </select>
              </div>
              <textarea
                className="textarea"
                rows={4}
                value={editSummary}
                onChange={(e) => setEditSummary(e.target.value)}
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                <button className="btn btn-surface btn-sm" onClick={() => setEditId(null)}>
                  취소
                </button>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    await api(`/api/memories/${m.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({
                        title: editTitle.trim() || m.title,
                        summary: editSummary,
                        kind: editKind,
                      }),
                    });
                    setEditId(null);
                    await openChat(activeChat.id);
                    toast("기억 내용을 수정했어요!");
                  }}
                >
                  저장
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className={styles.memText}>
                {isLongText && !isExpanded ? `${m.summary.slice(0, 220)}...` : m.summary}
              </p>
              {isLongText && (
                <button
                  style={{ marginTop: 4, fontSize: 12, fontWeight: 700, color: "var(--sp-accent)" }}
                  onClick={() => setExpandedIds((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                >
                  {isExpanded ? "접기" : "더 보기"}
                </button>
              )}
            </>
          )}
        </div>

        <div className={styles.memActionBar}>
          <button className={styles.memActionBtn} onClick={() => startEdit(m)}>
            <EditIcon size={13} />
            <span>편집</span>
          </button>
          <button
            className={styles.memActionBtn}
            onClick={async () => {
              toast((await copyText(`[${m.title}]\n${m.summary}`)) ? "기억 내용을 복사했어요!" : "복사하지 못했어요");
            }}
          >
            <CopyIcon size={13} />
            <span>복사</span>
          </button>
          <button
            className={styles.memActionBtn}
            disabled={regenId === m.id}
            onClick={() => void handleRegenerate(m)}
            title="오류나 누락이 있을 때 해당 메시지 구간을 다시 요약합니다"
          >
            <RefreshIcon size={13} />
            <span>{regenId === m.id ? "생성 중" : "재생성"}</span>
          </button>
          <button
            className={styles.memActionBtn}
            onClick={async () => {
              await api(`/api/memories/${m.id}`, {
                method: "PATCH",
                body: JSON.stringify({ archived: !m.archived }),
              });
              await openChat(activeChat.id);
              toast(m.archived ? "활성 기억으로 복원했어요!" : "숨김·보관함으로 옮겼어요.");
            }}
          >
            <LayersIcon size={13} />
            <span>{m.archived ? "복원" : "숨기기"}</span>
          </button>
          <button
            className={`${styles.memActionBtn} ${styles.memActionDanger}`}
            onClick={async () => {
              const ok = await askConfirm({
                title: "기억 카드 삭제",
                message: "이 기억 카드를 삭제할까요?\n숨기기 기능을 쓰면 보관함에 남겨둘 수도 있어요.",
                confirmText: "삭제",
                danger: true,
              });
              if (!ok) return;
              await api(`/api/memories/${m.id}`, { method: "DELETE" });
              await openChat(activeChat.id);
              toast("기억을 삭제했어요.");
            }}
          >
            <TrashIcon size={13} />
            <span>삭제</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <BrainIcon size={17} />
          <strong>기억 관리</strong>
          <span className="badge" style={{ fontFamily: "monospace" }}>
            ~{sentTotalTokens.toLocaleString()} tok 전송
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            className={`btn btn-sm ${showSettings ? "btn-soft" : "btn-surface"}`}
            onClick={() => setShowSettings((v) => !v)}
          >
            <SettingsIcon size={13} />
            <span>세부 설정</span>
          </button>
          <button className="btn btn-ghost btn-icon" onClick={onClose}>
            <CloseIcon size={17} />
          </button>
        </div>
      </div>

      <div className={styles.body}>
        {/* 3 Clean SVG Tabs: 단기 요약 / 장기 줄거리 / 장면 보드 */}
        <div className={styles.segmented3}>
          <button
            className={`${styles.segBtn} ${tierTab === "short" ? styles.segActive : ""}`}
            onClick={() => setTierTab("short")}
          >
            단기 요약 ({activeShorts.length})
          </button>
          <button
            className={`${styles.segBtn} ${tierTab === "long" ? styles.segActive : ""}`}
            onClick={() => setTierTab("long")}
          >
            장기 줄거리 ({activeLongs.length})
          </button>
          <button
            className={`${styles.segBtn} ${tierTab === "board" ? styles.segActive : ""}`}
            onClick={() => setTierTab("board")}
            style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}
          >
            <CompassIcon size={13} />
            <span>장면 보드</span>
          </button>
        </div>

        {/* Memory Dedicated Model Picker (Independent from RP Chat Model!) */}
        {tierTab !== "board" && (
          <div className={styles.infoBox} style={{ padding: "10px 13px" }}>
            <div className={styles.rowBetween} style={{ flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                {activeMemModel && (
                  <ProviderIcon
                    provider={inferIconProvider(activeMemModel.modelId, activeMemModel.provider)}
                    size={16}
                  />
                )}
                <div>
                  <strong style={{ fontSize: 12.5 }}>기억 생성 전용 모델</strong>
                  <div className={styles.muted} style={{ fontSize: 11 }}>
                    롤플 모델과 별개로 요약·압축에만 쓰는 모델
                  </div>
                </div>
              </div>
              <select
                className="select"
                style={{ width: "auto", minWidth: 185, maxWidth: 240, padding: "6px 9px", fontSize: 12 }}
                value={settings.memoryModelConfigId ?? ""}
                onChange={async (e) => {
                  const val = e.target.value || null;
                  await updateSettings({ memoryModelConfigId: val });
                  const picked = models.find((m) => m.id === val);
                  toast(
                    picked
                      ? `기억 생성 모델을 ${picked.displayName}(으)로 설정했어요!`
                      : "기억 생성 모델을 기본 보조 모델(자동)로 설정했어요."
                  );
                }}
              >
                <option value="">기본 보조 모델 (자동)</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {tierTab === "board" ? (
          <SceneBoardPanel />
        ) : (
          <>
        {/* Status Header Card */}
        <div className={styles.infoBox}>
          <div className={styles.rowBetween} style={{ flexWrap: "wrap" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <strong>자동 요약</strong>
                <span
                  className="badge"
                  style={
                    activeChat.memoryEnabled
                      ? { color: "#10b981", background: "rgba(16,185,129,0.14)" }
                      : undefined
                  }
                >
                  {activeChat.memoryEnabled ? `켜짐 · ${settings.memoryIntervalTurns}개마다` : "꺼짐"}
                </span>
              </div>
              <div className={styles.muted} style={{ marginTop: 4 }}>
                미처리 메시지 {unsummarizedCount}개 · 최근 통로그{" "}
                {settings.memoryRecentRawLogs > 0 ? `${settings.memoryRecentRawLogs}개` : "전체"} · 단기{" "}
                {settings.memoryFoldShortCount}개마다 장기 압축
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              {tierTab === "short" ? (
                <button
                  className="btn btn-surface btn-sm"
                  disabled={summarizing}
                  onClick={() => void handleSummarize()}
                >
                  <RefreshIcon size={13} />
                  <span>{summarizing ? "요약 중..." : "이어 생성"}</span>
                </button>
              ) : (
                <button
                  className="btn btn-surface btn-sm"
                  disabled={folding || activeShorts.length === 0}
                  onClick={() => void handleFoldNow()}
                >
                  <SparklesIcon size={13} />
                  <span>{folding ? "압축 중..." : "지금 장기 압축"}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Token Budget Notice */}
        {sentTotalTokens > 0 && (
          <div className={styles.memTokenWarn}>
            <span>
              이번 턴 전송 기억이 약 <strong>~{sentTotalTokens.toLocaleString()} tok</strong>입니다.
              {sentTotalTokens >= settings.memoryMaxTokens * 0.8
                ? " 입력이 붐비면 오래된 단기기억을 숨겨 주세요."
                : ` (예산 ${settings.memoryMaxTokens.toLocaleString()} tok)`}
            </span>
          </div>
        )}

        {/* Collapsible Fine Settings Panel */}
        {showSettings && (
          <div className={styles.infoBox} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <label className={styles.rowBetween} style={{ cursor: "pointer" }}>
              <span>이 방에서 자동 기억 사용</span>
              <input
                type="checkbox"
                checked={activeChat.memoryEnabled}
                onChange={async (e) => {
                  await api(`/api/chats/${activeChat.id}`, {
                    method: "PATCH",
                    body: JSON.stringify({ memoryEnabled: e.target.checked }),
                  });
                  await openChat(activeChat.id);
                }}
              />
            </label>

            <label className={styles.rowBetween} style={{ cursor: "pointer" }}>
              <span>장기 줄거리 자동 압축 · 전송 사용</span>
              <input
                type="checkbox"
                checked={settings.memoryLongEnabled}
                onChange={(e) => void updateSettings({ memoryLongEnabled: e.target.checked })}
              />
            </label>

            <div className={styles.divider} />

            <div>
              <div className={styles.rowBetween}>
                <span>통으로 보내는 최신 로그 수</span>
                <strong style={{ color: "var(--sp-accent)" }}>
                  {settings.memoryRecentRawLogs === 0 ? "전체 (한도까지)" : `${settings.memoryRecentRawLogs} 개`}
                </strong>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                step={1}
                value={settings.memoryRecentRawLogs}
                onChange={(e) => void updateSettings({ memoryRecentRawLogs: Number(e.target.value) })}
                style={{ width: "100%", marginTop: 4 }}
              />
              <div className={styles.muted}>
                0이면 컨텍스트 한도까지 원문을 보내고, 숫자를 지정하면 최신 N개 메시지만 통으로 보냅니다. 아직 요약되지 않은
                메시지는 N개를 넘어도 함께 보내요.
              </div>
            </div>

            <div>
              <div className={styles.rowBetween}>
                <span>단기 요약 주기 (몇 개 메시지마다 압축)</span>
                <strong style={{ color: "var(--sp-accent)" }}>{settings.memoryIntervalTurns} 개마다</strong>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                value={settings.memoryIntervalTurns}
                onChange={(e) => void updateSettings({ memoryIntervalTurns: Number(e.target.value) })}
                style={{ width: "100%", marginTop: 4 }}
              />
            </div>

            <div>
              <div className={styles.rowBetween}>
                <span>이번 턴에 보낼 최근 단기 요약 수</span>
                <strong style={{ color: "var(--sp-accent)" }}>최근 {settings.memoryRecentShortCount} 개</strong>
              </div>
              <input
                type="range"
                min={1}
                max={16}
                value={settings.memoryRecentShortCount}
                onChange={(e) => void updateSettings({ memoryRecentShortCount: Number(e.target.value) })}
                style={{ width: "100%", marginTop: 4 }}
              />
            </div>

            <div>
              <div className={styles.rowBetween}>
                <span>장기 줄거리 압축 기준 (단기기억 N개 모이면 합치기)</span>
                <strong style={{ color: "var(--sp-accent)" }}>{settings.memoryFoldShortCount} 개마다</strong>
              </div>
              <input
                type="range"
                min={2}
                max={15}
                value={settings.memoryFoldShortCount}
                onChange={(e) => void updateSettings({ memoryFoldShortCount: Number(e.target.value) })}
                style={{ width: "100%", marginTop: 4 }}
              />
              <div className={styles.muted}>
                합쳐진 오래된 단기기억은 삭제되지 않고 자동으로 ‘숨김·보관’ 탭으로 이동해요. 장기 줄거리가 예산의 절반을
                넘으면 오래된 줄거리끼리 ‘앞 이야기’ 하나로 다시 합쳐요.
              </div>
            </div>

            <div>
              <div className={styles.rowBetween}>
                <span>기억 최대 입력 토큰 예산</span>
                <strong style={{ color: "var(--sp-accent)" }}>{settings.memoryMaxTokens.toLocaleString()} tok</strong>
              </div>
              <input
                type="range"
                min={500}
                max={8000}
                step={250}
                value={settings.memoryMaxTokens}
                onChange={(e) => void updateSettings({ memoryMaxTokens: Number(e.target.value) })}
                style={{ width: "100%", marginTop: 4 }}
              />
              <div className={styles.muted}>넘치면 가장 오래된 줄거리부터 빠지고, 최근 요약은 끝까지 남아요.</div>
            </div>

            <div>
              <div className={styles.label}>요약 길이</div>
              <div className={styles.segmented3}>
                {([
                  ["very_short", "매우 짧게"],
                  ["short", "짧게"],
                  ["normal", "보통"],
                ] as const).map(([v, label]) => (
                  <button
                    key={v}
                    className={`${styles.segBtn} ${settings.memorySummaryLength === v ? styles.segActive : ""}`}
                    onClick={() => void updateSettings({ memorySummaryLength: v })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className={styles.label}>요약 전용 지침 (단기 · 장기 · 재생성 공통)</div>
              <textarea
                className="textarea"
                rows={2}
                value={customGuide}
                onChange={(e) => setCustomGuide(e.target.value)}
                placeholder="예: 날짜·장소·약속·감정 변화 중심으로 정리하고 추측은 적지 마세요."
              />
              <button
                className="btn btn-primary btn-sm"
                style={{ marginTop: 6 }}
                onClick={async () => {
                  await updateSettings({ memoryCustomInstruction: customGuide });
                  toast("요약 전용 지침을 저장했어요!");
                }}
              >
                지침 저장
              </button>
            </div>
          </div>
        )}

        {/* Active vs Archived Filter */}
        <div className={styles.rowBetween}>
          <div style={{ display: "inline-flex", gap: 4, padding: 3, borderRadius: 10, background: "var(--sp-surface)", border: "1px solid var(--sp-border)" }}>
            <button
              className={`btn btn-sm ${archiveTab === "active" ? "btn-soft" : "btn-ghost"}`}
              style={{ padding: "4px 10px" }}
              onClick={() => setArchiveTab("active")}
            >
              활성 {tierTab === "short" ? activeShorts.length : activeLongs.length}
            </button>
            <button
              className={`btn btn-sm ${archiveTab === "archived" ? "btn-soft" : "btn-ghost"}`}
              style={{ padding: "4px 10px" }}
              onClick={() => setArchiveTab("archived")}
            >
              숨김·보관 {tierTab === "short" ? archivedShorts.length : archivedLongs.length}
            </button>
          </div>
          <span className={styles.muted} style={{ fontSize: 11.5 }}>
            {tierTab === "short"
              ? `최근 ${settings.memoryRecentShortCount}개 + 수동 기억 전송`
              : settings.memoryLongEnabled
                ? "활성 장기 줄거리 전체 전송"
                : "장기 줄거리 전송 꺼짐"}
          </span>
        </div>

        {/* Manual Add Form */}
        {adding && (
          <div className={styles.infoBox} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input"
                placeholder="기억 제목"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
              <select
                className="select"
                style={{ width: 120 }}
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as "short" | "long")}
              >
                <option value="short">단기 요약</option>
                <option value="long">장기 줄거리</option>
              </select>
            </div>
            <textarea
              className="textarea"
              rows={3}
              placeholder="캐릭터가 꼭 기억해야 할 사건이나 줄거리를 적어주세요."
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
              <button className="btn btn-surface btn-sm" onClick={() => setAdding(false)}>
                취소
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => void handleManualAdd()}>
                기억 저장
              </button>
            </div>
          </div>
        )}

        {/* Memory Cards List */}
        {listToShow.length === 0 ? (
          <div className={styles.emptyBox}>
            {archiveTab === "archived"
              ? "숨김·보관된 기억이 없어요. 장기 줄거리로 압축된 오래된 단기기억이나 직접 숨긴 기억이 여기에 보관돼요."
              : tierTab === "short"
                ? `아직 활성 단기 요약이 없어요. 대화가 ${settings.memoryIntervalTurns}개 쌓이면 자동으로 요약되거나 아래 [AI로 요약 생성] 버튼으로 바로 만들 수 있어요!`
                : `아직 장기 줄거리가 없어요. 단기 요약이 ${settings.memoryFoldShortCount}개 모이면 자동으로 장기 줄거리로 압축돼요!`}
          </div>
        ) : (
          <div className={styles.timeline}>
            {listToShow.map((m, idx) => renderCard(m, idx, listToShow.length))}
          </div>
        )}
          </>
        )}
      </div>

      {/* Bottom Sticky Action Footer */}
      {tierTab !== "board" && (
        <div className={styles.memFooterBar}>
          <button
            className="btn btn-surface"
            onClick={() => {
              setNewKind(tierTab);
              setAdding((v) => !v);
            }}
          >
            <EditIcon size={14} />
            <span>직접 작성</span>
          </button>
          {tierTab === "short" ? (
            <button
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={summarizing}
              onClick={() => void handleSummarize()}
            >
              <SparklesIcon size={14} />
              <span>{summarizing ? "AI가 요약하는 중..." : "AI로 요약 생성"}</span>
            </button>
          ) : (
            <button
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={folding || activeShorts.length === 0}
              onClick={() => void handleFoldNow()}
            >
              <SparklesIcon size={14} />
              <span>
                {folding
                  ? "장기 줄거리 압축 중..."
                  : `단기기억 ${Math.min(activeShorts.length, settings.memoryFoldShortCount)}개 장기 줄거리로 압축`}
              </span>
            </button>
          )}
        </div>
      )}
    </>
  );
}

/* ── 5. 출력 & 기타 설정 모달 ── */
function OutputSettingsSheet({ onClose }: { onClose: () => void }) {
  const { activeChat, settings, presets, regexRules, updateSettings, openChat, refreshLibrary, setPage, toast } = useSpoonStore();
  if (!activeChat) return null;

  const activePreset =
    presets.find((pr) => pr.id === activeChat.presetId) ??
    presets.find((pr) => pr.isDefault && pr.mode === activeChat.mode) ??
    presets[0];

  const patchChat = async (patch: Record<string, unknown>, msg?: string) => {
    await api(`/api/chats/${activeChat.id}`, { method: "PATCH", body: JSON.stringify(patch) });
    await openChat(activeChat.id);
    if (msg) toast(msg);
  };

  const togglePresetChoice = async (cb: PresetChoiceBlock, optionId: string) => {
    if (!activePreset) return;
    const current = { ...(activePreset.choiceValues ?? {}) };
    if (cb.multiSelect) {
      const arr = choicePickIds(cb, current[cb.variableName]);
      current[cb.variableName] = arr.includes(optionId) ? arr.filter((x) => x !== optionId) : [...arr, optionId];
    } else {
      current[cb.variableName] = optionId;
    }
    await api(`/api/presets/${activePreset.id}`, {
      method: "PATCH",
      body: JSON.stringify({ choiceValues: current }),
    });
    await refreshLibrary();
    toast("프리셋 선택지를 적용했어요!");
  };

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <SettingsIcon size={17} />
          <strong>출력 · 기타 설정</strong>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        <div>
          <div className={styles.label}>이미지 정렬</div>
          <div className={styles.segmented3}>
            {([
              ["left", "왼쪽"],
              ["center", "가운데"],
              ["right", "오른쪽"],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                className={`${styles.segBtn} ${settings.imageAlign === val ? styles.segActive : ""}`}
                onClick={() => void updateSettings({ imageAlign: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.divider} />

        <label className={styles.switchRow}>
          <div>
            <strong>자동 스크롤</strong>
            <span>응답이 출력되는 동안 화면을 자동으로 아래로 내립니다.</span>
          </div>
          <input
            type="checkbox"
            checked={settings.autoScroll}
            onChange={(e) => void updateSettings({ autoScroll: e.target.checked })}
          />
        </label>

        {settings.unlockRegex && (
        <div className={styles.switchRow}>
          <div>
            <strong>정규식 화면 변환 ({regexRules.filter((r) => r.enabled).length}개 켜짐)</strong>
            <span>등록된 표시용 정규식 규칙을 채팅 화면에 적용합니다.</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              className="btn btn-surface btn-sm"
              onClick={() => {
                onClose();
                setPage("library");
              }}
            >
              규칙 관리
            </button>
            <input
              type="checkbox"
              checked={settings.regexDisplayEnabled}
              onChange={(e) => void updateSettings({ regexDisplayEnabled: e.target.checked })}
            />
          </div>
        </div>
        )}

        <label className={styles.switchRow}>
          <div>
            <strong>선택지 모드 (이 방)</strong>
            <span>매 턴 끝에 이어서 고를 수 있는 행동 선택지 3개를 제안합니다.</span>
          </div>
          <input
            type="checkbox"
            checked={activeChat.choiceMode}
            onChange={(e) => void patchChat({ choiceMode: e.target.checked }, e.target.checked ? "선택지 모드를 켰어요!" : "선택지 모드를 껐어요")}
          />
        </label>

        <label className={styles.switchRow}>
          <div>
            <strong>최대 출력량 증가 (이 방)</strong>
            <span>답변이 중간에 잘리지 않도록 최대 토큰 한도를 넉넉하게 늘립니다.</span>
          </div>
          <input
            type="checkbox"
            checked={activeChat.maxOutputBoost}
            onChange={(e) => void patchChat({ maxOutputBoost: e.target.checked })}
          />
        </label>

        <label className={styles.switchRow}>
          <div>
            <strong>Enter 키로 바로 전송</strong>
            <span>끄면 Enter는 줄바꿈이 되고 버튼으로만 전송합니다.</span>
          </div>
          <input
            type="checkbox"
            checked={settings.enterToSend}
            onChange={(e) => void updateSettings({ enterToSend: e.target.checked })}
          />
        </label>

        <div className={styles.divider} />

        <div>
          <label className={styles.label}>이 방의 프롬프트 프리셋</label>
          <select
            className="select"
            value={activeChat.presetId ?? ""}
            onChange={(e) => void patchChat({ presetId: e.target.value || null }, "프리셋을 변경했어요")}
          >
            <option value="">기본 프리셋 자동 선택</option>
            {presets.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name} ({pr.mode === "talk" ? "톡" : "RP"})
              </option>
            ))}
          </select>
        </div>

        {activePreset && activePreset.choiceBlocks && activePreset.choiceBlocks.length > 0 && (
          <div className={styles.infoBox} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className={styles.rowBetween}>
              <strong>{activePreset.name} · 선택지 설정</strong>
              <span className="badge badge-accent">{activePreset.choiceBlocks.length}개 항목</span>
            </div>
            {activePreset.choiceBlocks.map((cb) => {
              const selectedIds = choicePickIds(cb, activePreset.choiceValues?.[cb.variableName]);
              return (
                <div key={cb.id}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                    {cb.question} {cb.multiSelect && <span className={styles.muted}>(복수 선택)</span>}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {cb.options.map((opt) => {
                      const active = selectedIds.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          className={`btn btn-sm ${active ? "btn-primary" : "btn-surface"}`}
                          onClick={() => void togglePresetChoice(cb, opt.id)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

/* ── 7. 방 세팅 프리셋 (저장 & 새 방 자동 불러오기!) ── */
function RoomSetupsSheet({ onClose }: { onClose: () => void }) {
  const { activeChat, roomSetups, refreshRoomSetups, openChat, toast } = useSpoonStore();
  const [name, setName] = useState("");
  const [makeDefault, setMakeDefault] = useState(true);

  if (!activeChat) return null;

  const sameModeSetups = roomSetups.filter((s) => s.mode === activeChat.mode);

  const handleSaveCurrent = async () => {
    const label = name.trim() || `${activeChat.mode === "talk" ? "톡" : "롤플"} 내 기본 세팅`;
    await api(`/api/room-setups/from-chat/${activeChat.id}`, {
      method: "POST",
      body: JSON.stringify({ name: label, isDefault: makeDefault }),
    });
    setName("");
    await refreshRoomSetups();
    toast(makeDefault ? `"${label}"을(를) 새 방 기본 세팅으로 저장했어요!` : `"${label}" 세팅을 저장했어요!`);
  };

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <SparklesIcon size={17} />
          <strong>방 세팅 프리셋 ({activeChat.mode === "talk" ? "톡" : "롤플"})</strong>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.infoBox}>
          <strong>현재 방의 모든 세팅 한 번에 저장하기</strong>
          <p>
            지금 방의 <strong>모델 · 페르소나 · 프롬프트 프리셋 · 켜둔 글로벌 유저노트 · 자동 기억 · 출력/선택지 설정</strong>을
            프리셋으로 묶어 저장해두면, 앞으로 새 방을 팔 때마다 그대로 자동 불러와집니다!
          </p>
          <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
            <input
              className="input"
              placeholder="세팅 이름 (예: 클로드 장문 기본 세팅)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="btn btn-primary" onClick={() => void handleSaveCurrent()}>
              저장
            </button>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, marginTop: 8 }}>
            <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
            <span>앞으로 새 {activeChat.mode === "talk" ? "톡" : "롤플"} 방을 만들 때 기본으로 자동 적용</span>
          </label>
        </div>

        <div>
          <div className={styles.label}>저장된 세팅 ({sameModeSetups.length})</div>
          {sameModeSetups.length === 0 ? (
            <div className={styles.emptyBox}>아직 저장된 방 세팅이 없어요. 위에서 현재 방 세팅을 저장해 보세요!</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {sameModeSetups.map((s) => (
                <div key={s.id} className={styles.noteRow}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>{s.name}</strong>
                      {s.isDefault && <span className="badge badge-accent">새 방 기본</span>}
                    </div>
                    <div className={styles.muted} style={{ marginTop: 3 }}>
                      노트 {s.enabledNoteIds.length}개 · 기억 {s.memoryEnabled ? "ON" : "OFF"} · 선택지{" "}
                      {s.choiceMode ? "ON" : "OFF"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 5 }}>
                    <button
                      className="btn btn-soft btn-sm"
                      onClick={async () => {
                        await api(`/api/chats/${activeChat.id}/apply-setup/${s.id}`, { method: "POST" });
                        await openChat(activeChat.id);
                        toast(`"${s.name}" 세팅을 이 방에 적용했어요!`);
                      }}
                    >
                      적용
                    </button>
                    {!s.isDefault && (
                      <button
                        className="btn btn-surface btn-sm"
                        onClick={async () => {
                          await api(`/api/room-setups/${s.id}`, { method: "PATCH", body: JSON.stringify({ isDefault: true }) });
                          await refreshRoomSetups();
                          toast(`"${s.name}"을(를) 새 방 기본값으로 지정했어요!`);
                        }}
                      >
                        기본
                      </button>
                    )}
                    <button
                      className="btn btn-ghost btn-icon"
                      style={{ width: 28, height: 28 }}
                      onClick={async () => {
                        await api(`/api/room-setups/${s.id}`, { method: "DELETE" });
                        await refreshRoomSetups();
                      }}
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/* ── 8. 북마크 모아보기 모달 ── */
function BookmarksSheet({
  onClose,
  onJumpToMessage,
}: {
  onClose: () => void;
  onJumpToMessage?: (msgId: string) => void;
}) {
  const { activeChat, messages, openChat, toast } = useSpoonStore();
  if (!activeChat) return null;

  const bookmarked = messages.filter((m) => m.bookmarked);

  const handleUnbookmark = async (msgId: string) => {
    await api(`/api/messages/${msgId}`, {
      method: "PATCH",
      body: JSON.stringify({ bookmarked: false }),
    });
    await openChat(activeChat.id);
    toast("북마크를 해제했어요");
  };

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <BookmarkIcon size={17} filled />
          <strong>북마크 모아보기</strong>
          <span className="badge badge-accent">{bookmarked.length}개</span>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        {bookmarked.length === 0 ? (
          <div className={styles.emptyBox}>
            아직 북마크한 대화가 없어요! 마음에 드는 장면이나 대사의 북마크 아이콘(책갈피)을 누르면 이곳에 차곡차곡 모여요.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {bookmarked.map((m) => {
              const preview = m.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
              return (
                <div key={m.id} className={styles.noteRow} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  <div className={styles.rowBetween}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className="badge badge-accent">{m.seq}턴</span>
                      <strong style={{ fontSize: 13 }}>{m.senderName}</strong>
                      <span className={styles.muted}>
                        {new Date(m.createdAt).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 5 }}>
                      {onJumpToMessage && (
                        <button
                          className="btn btn-soft btn-sm"
                          onClick={() => {
                            onClose();
                            onJumpToMessage(m.id);
                          }}
                        >
                          이 장면으로 이동
                        </button>
                      )}
                      <button
                        className="btn btn-ghost btn-icon"
                        style={{ width: 28, height: 28 }}
                        title="북마크 해제"
                        onClick={() => void handleUnbookmark(m.id)}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                  </div>
                  <p className={styles.memText} style={{ margin: 0 }}>
                    {preview.slice(0, 220)}
                    {preview.length > 220 ? "..." : ""}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

/* ── 9. 새 RP 방 생성 시 뉴비용 기본 상태창 안내 팝업 ── */
export function BasicStatusPromptModal() {
  const {
    activeChat,
    chatUiComponents,
    basicStatusPromptChatId,
    setBasicStatusPromptChatId,
    refreshChatUiComponents,
    toast,
  } = useSpoonStore();

  const [dontAskAgain, setDontAskAgain] = useState(false);
  const [enabling, setEnabling] = useState(false);

  if (!activeChat || basicStatusPromptChatId !== activeChat.id) return null;

  const basicComp = chatUiComponents.find((c) => c.id === "comp-basic-status-html");
  if (!basicComp) return null;

  const close = () => {
    if (dontAskAgain) {
      window.localStorage.setItem("spoon_skip_basic_status_prompt", "1");
    }
    setBasicStatusPromptChatId(null);
  };

  const handleEnable = async () => {
    setEnabling(true);
    try {
      await api(`/api/chats/${activeChat.id}/ui-components/${basicComp.id}`, {
        method: "PUT",
        body: JSON.stringify({ attached: true }),
      });
      await refreshChatUiComponents(activeChat.id);
      if (dontAskAgain) {
        window.localStorage.setItem("spoon_skip_basic_status_prompt", "1");
      }
      setBasicStatusPromptChatId(null);
      toast("기본 상태창을 켰어요! 방 설정에서 언제든지 끌 수 있어요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "기본 상태창 활성화 실패");
    } finally {
      setEnabling(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className={styles.modalCard} style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.titleRow}>
            <CodeIcon size={17} />
            <strong>기본 상태창을 함께 써볼까요?</strong>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={close} aria-label="닫기">
            <CloseIcon size={17} />
          </button>
        </div>

        <div className={styles.body} style={{ gap: 14 }}>
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--sp-text-muted)", marginBottom: 6 }}>
              출력 예시 (매 턴 답변 최상단)
            </div>
            <SandboxComponentFrame
              component={basicComp}
              props={{
                year: "2026",
                month: "10",
                day: "12",
                weekday: "월",
                weather: "맑음",
                location: "화롯불이 타오르는 산장",
              }}
              childrenText=""
            />
          </div>

          <div className={styles.infoBox} style={{ lineHeight: 1.65 }}>
            <p style={{ margin: 0 }}>
              <strong>년 · 월 · 일 · 요일 · 날씨 · 장소</strong>만 깔끔하게 보여주는 가벼운 기본 상태창이에요.
              매 턴 답변의 <strong>최상단</strong>에 출력되며, 대화 중에도{" "}
              <strong>방 설정 → 유저노트 · JSX · HTML 컴포넌트</strong>에서 언제든지 켜고 끌 수 있어요.
            </p>
            <p style={{ margin: "8px 0 0", color: "var(--sp-accent)", fontWeight: 600 }}>
              현재 복장이나 호감도·관계 등은 상태창에 따로 적지 않아도 장기기억(장면 보드)이 알아서 챙겨 적어줘요!
            </p>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--sp-text-muted)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={dontAskAgain}
              onChange={(e) => setDontAskAgain(e.target.checked)}
            />
            <span>다음 새 채팅방부터는 이 안내창을 다시 묻지 않기</span>
          </label>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 2 }}>
            <button className="btn btn-surface" onClick={close} disabled={enabling}>
              지금은 괜찮아요
            </button>
            <button className="btn btn-primary" onClick={() => void handleEnable()} disabled={enabling}>
              {enabling ? "적용 중..." : "기본 상태창 켜기"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── 보낸 내용 보기: 다음 답을 받을 때 AI에게 실제로 가는 글 ── */
interface PromptPeek {
  messages: Array<{ role: string; content: unknown }>;
  estimatedTokens: number;
  inputLimitTokens: number;
  droppedMessages: number;
}

const PROMPT_ROLE_LABEL: Record<string, string> = { system: "규칙 · 설정", user: "나", assistant: "AI" };

function PromptPeekSheet({ onClose }: { onClose: () => void }) {
  const { activeChat, toast } = useSpoonStore();
  const [peek, setPeek] = useState<PromptPeek | null>(null);
  const [error, setError] = useState("");
  const chatId = activeChat?.id;

  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    api<PromptPeek>(`/api/generation/preview/${chatId}`)
      .then((p) => !cancelled && setPeek(p))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "불러오지 못했어요"));
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  const textOf = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content, null, 2));
  const copyAll = async () => {
    if (!peek) return;
    const all = peek.messages.map((m) => `[${m.role}]\n${textOf(m.content)}`).join("\n\n");
    toast((await copyText(all)) ? "전체를 복사했어요" : "복사하지 못했어요");
  };

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <LayersIcon size={17} />
          <strong>보낸 내용 보기</strong>
          {peek && <span className="badge">약 {peek.estimatedTokens.toLocaleString()} 토큰</span>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="btn btn-soft btn-sm" onClick={() => void copyAll()} disabled={!peek}>
            <CopyIcon size={13} />
            전체 복사
          </button>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="닫기">
            <CloseIcon size={17} />
          </button>
        </div>
      </div>
      <div className={styles.body}>
        <div className={styles.infoBox}>
          <p style={{ margin: 0 }}>
            다음 답을 받을 때 AI에게 가는 글 그대로예요. 프리셋 · 캐릭터 · 로어북 · 기억이 어떻게 합쳐지는지 확인할 수 있어요.
            {peek && peek.droppedMessages > 0 && ` 자리가 모자라 오래된 메시지 ${peek.droppedMessages}개는 빠졌어요.`}
          </p>
        </div>
        {error && <div className={styles.emptyBox}>{error}</div>}
        {!peek && !error && <div className={styles.emptyBox}>불러오는 중...</div>}
        {peek?.messages.map((m, i) => (
          <div key={i} className={styles.peekBlock}>
            <div className={styles.peekRole} data-role={m.role}>
              {PROMPT_ROLE_LABEL[m.role] ?? m.role}
            </div>
            <pre className={styles.peekText}>{textOf(m.content)}</pre>
          </div>
        ))}
      </div>
    </>
  );
}

/* ── 휴지통: 지운 메시지를 30일 안에 되살리기 ── */
interface TrashBatchItem {
  id: string;
  kind: "messages" | "swipe";
  count: number;
  preview: string;
  deletedAt: string;
  expiresAt: string;
}

function TrashSheet({ onClose }: { onClose: () => void }) {
  const { activeChat, openChat, toast, askConfirm } = useSpoonStore();
  const [items, setItems] = useState<TrashBatchItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const chatId = activeChat?.id;

  const load = async () => {
    if (!chatId) return;
    try {
      setItems(await api<TrashBatchItem[]>(`/api/chats/${chatId}/trash`));
    } catch {
      setItems([]);
    }
  };
  useEffect(() => {
    void load();
  }, [chatId]);
  if (!chatId) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast(e instanceof Error ? e.message : "처리하지 못했어요");
    } finally {
      setBusy(false);
      await load();
    }
  };

  const restore = (it: TrashBatchItem) =>
    run(async () => {
      const res = await api<{ restored: number; appended: boolean }>(`/api/trash/${it.id}/restore`, { method: "POST" });
      await openChat(chatId);
      toast(
        it.kind === "swipe"
          ? "지웠던 답을 되살렸어요. 좌우로 넘겨서 볼 수 있어요."
          : res.appended
            ? `메시지 ${res.restored}개를 되살렸어요. 원래 자리에 새 메시지가 있어서 맨 끝에 붙였어요.`
            : `메시지 ${res.restored}개를 원래 자리로 되살렸어요`
      );
    });

  const purge = async (it: TrashBatchItem) => {
    const ok = await askConfirm({
      title: "완전히 지울까요?",
      message: `“${it.preview}”\n\n휴지통에서도 사라지고 되돌릴 수 없어요.`,
      confirmText: "완전히 지우기",
      danger: true,
    });
    if (ok) await run(() => api(`/api/trash/${it.id}`, { method: "DELETE" }));
  };

  const empty = async () => {
    const ok = await askConfirm({
      title: "휴지통 비우기",
      message: "이 대화의 휴지통을 모두 비울까요?\n되돌릴 수 없어요.",
      confirmText: "비우기",
      danger: true,
    });
    if (ok) await run(() => api(`/api/chats/${chatId}/trash`, { method: "DELETE" }));
  };

  const daysLeft = (iso: string) => Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

  return (
    <>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <TrashIcon size={17} />
          <strong>휴지통</strong>
          {items && <span className="badge">{items.length}건</span>}
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="닫기">
          <CloseIcon size={17} />
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.infoBox}>
          <p style={{ margin: 0 }}>이 대화에서 지운 메시지가 30일 동안 여기 남아요. 그 뒤에는 저절로 사라져요.</p>
        </div>
        {items === null ? (
          <div className={styles.emptyBox}>불러오는 중...</div>
        ) : items.length === 0 ? (
          <div className={styles.emptyBox}>휴지통이 비어 있어요.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {items.map((it) => (
              <div key={it.id} className={styles.noteRow} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                <div className={styles.rowBetween}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="badge badge-accent">{it.kind === "swipe" ? "답 1개" : `메시지 ${it.count}개`}</span>
                    <span className={styles.muted}>
                      {new Date(it.deletedAt).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      {" · "}
                      {daysLeft(it.expiresAt)}일 남음
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 5 }}>
                    <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => void restore(it)}>
                      되살리기
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void purge(it)} aria-label="완전히 지우기">
                      <TrashIcon size={13} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.55, color: "var(--sp-text-2)", overflowWrap: "anywhere" }}>{it.preview}</div>
              </div>
            ))}
            <button className="btn btn-surface btn-sm" style={{ alignSelf: "flex-end" }} disabled={busy} onClick={() => void empty()}>
              휴지통 비우기
            </button>
          </div>
        )}
      </div>
    </>
  );
}
