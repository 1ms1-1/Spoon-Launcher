import React, { useMemo, useRef, useState } from "react";
import { toBlob, toPng } from "html-to-image";
import { splitTalkBubbles, stripHtmlComments, type Message } from "@spoon/shared";
import { resolveFontCss, useSpoonStore } from "../store/useSpoonStore";
import { displayRulesForRoom, roomPresetId } from "../store/regexForRoom";
import { MessageRenderer } from "./MessageRenderer";
import { CameraIcon, CloseIcon, CopyIcon, DownloadIcon } from "./Icons";
import styles from "./CaptureModal.module.css";

type CaptureTemplate = "basic" | "novel" | "bubble";
type PageShape = "auto" | "3:4" | "1:1" | "a5" | "16:9";
type CapturePalette = "white" | "paper" | "dark" | "midnight";
type PaddingScale = "none" | "normal" | "wide";

interface PaletteTokens {
  label: string;
  outerBg: string;
  cardBg: string;
  text: string;
  textMuted: string;
  border: string;
  accent: string;
  dialogue: string;
  bubbleAiBg: string;
  bubbleAiText: string;
  bubbleUserBg: string;
  bubbleUserText: string;
  talkCanvasBg: string;
  swatch: string;
}

const PALETTES: Record<CapturePalette, PaletteTokens> = {
  white: {
    label: "화이트",
    outerBg: "#eef1f6",
    cardBg: "#ffffff",
    text: "#1d222b",
    textMuted: "#6c7587",
    border: "#e3e7ef",
    accent: "#e24e76",
    dialogue: "#c73560",
    bubbleAiBg: "#ffffff",
    bubbleAiText: "#1d222b",
    bubbleUserBg: "#2f7cf6",
    bubbleUserText: "#ffffff",
    talkCanvasBg: "#edf1f7",
    swatch: "#ffffff",
  },
  paper: {
    label: "페이퍼",
    outerBg: "#e9e2d4",
    cardBg: "#f9f5ec",
    text: "#29231c",
    textMuted: "#7d7263",
    border: "#e2d8c5",
    accent: "#b8553b",
    dialogue: "#9d4129",
    bubbleAiBg: "#fffdf8",
    bubbleAiText: "#29231c",
    bubbleUserBg: "#5d4c3e",
    bubbleUserText: "#fffaf2",
    talkCanvasBg: "#f1eadc",
    swatch: "#f5efe2",
  },
  dark: {
    label: "다크",
    outerBg: "#0f1218",
    cardBg: "#181c24",
    text: "#e6eaf2",
    textMuted: "#8d97aa",
    border: "#2a3140",
    accent: "#f0688d",
    dialogue: "#ff88a8",
    bubbleAiBg: "#232936",
    bubbleAiText: "#e8ecf4",
    bubbleUserBg: "#3b82f6",
    bubbleUserText: "#ffffff",
    talkCanvasBg: "#131720",
    swatch: "#1b202b",
  },
  midnight: {
    label: "잉크",
    outerBg: "#090d16",
    cardBg: "#101726",
    text: "#e2e8f5",
    textMuted: "#7e8ca8",
    border: "#22304a",
    accent: "#7aa7ff",
    dialogue: "#9dc0ff",
    bubbleAiBg: "#192338",
    bubbleAiText: "#e4eaf7",
    bubbleUserBg: "#4c6ef5",
    bubbleUserText: "#ffffff",
    talkCanvasBg: "#0c1220",
    swatch: "#101726",
  },
};

const PAGE_SHAPES: Record<PageShape, { label: string; width: number; minHeight?: number }> = {
  auto: { label: "자동 높이", width: 560 },
  "3:4": { label: "세로 3:4", width: 540, minHeight: 720 },
  "1:1": { label: "정사각 1:1", width: 560, minHeight: 560 },
  a5: { label: "소설 A5", width: 520, minHeight: 735 },
  "16:9": { label: "가로 16:9", width: 680, minHeight: 382 },
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceNameInText(text: string, from: string, to: string): string {
  const f = from.trim();
  const t = to.trim();
  if (!f || !t || f === t) return text;
  return text.replace(new RegExp(escapeRegExp(f), "g"), t);
}

function CaptureAvatar({
  name,
  avatarUrl,
  accentColor,
  size,
  rounded = "full",
}: {
  name: string;
  avatarUrl: string | null;
  accentColor: string;
  size: number;
  rounded?: "full" | "md";
}) {
  const radius = rounded === "full" ? "50%" : "10px";
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        crossOrigin="anonymous"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          objectFit: "cover",
          flexShrink: 0,
          display: "block",
        }}
      />
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: accentColor || "#355070",
        color: "#fff",
        fontWeight: 800,
        fontSize: Math.round(size * 0.42),
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      {(name || "?").slice(0, 1)}
    </div>
  );
}

export function CaptureModal({
  targetMessageId,
  onClose,
}: {
  targetMessageId: string | null;
  onClose: () => void;
}) {
  const { activeChat, messages, personas, settings, regexRules, toast } = useSpoonStore();
  const presets = useSpoonStore((s) => s.presets);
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

  const initialIdx = useMemo(() => {
    if (!targetMessageId) return -1;
    return messages.findIndex((m) => m.id === targetMessageId);
  }, [messages, targetMessageId]);

  const currentPersona =
    personas.find((p) => p.id === activeChat?.personaId) ?? personas.find((p) => p.isDefault) ?? personas[0];

  const [template, setTemplate] = useState<CaptureTemplate>(() => (activeChat?.mode === "talk" ? "bubble" : "basic"));
  const [pageShape, setPageShape] = useState<PageShape>("auto");
  const [paletteKey, setPaletteKey] = useState<CapturePalette>(() =>
    settings.theme === "dark" ? "dark" : settings.theme === "paper" ? "paper" : "white"
  );
  const [paddingScale, setPaddingScale] = useState<PaddingScale>("normal");
  const [fontSize, setFontSize] = useState<number>(15);

  const [startIdx, setStartIdx] = useState<number>(initialIdx >= 0 ? initialIdx : 0);
  const [endIdx, setEndIdx] = useState<number>(initialIdx >= 0 ? initialIdx : 0);

  // Display toggles
  const [showHeader, setShowHeader] = useState(true);
  const [showNames, setShowNames] = useState(true);
  const [showAvatar, setShowAvatar] = useState(true);
  const [showTime, setShowTime] = useState(true);
  const [highlightDialogue, setHighlightDialogue] = useState(settings.highlightDialogue);
  const [indentParagraph, setIndentParagraph] = useState(settings.paragraphIndent);
  const [applyRegex, setApplyRegex] = useState(settings.regexDisplayEnabled);

  // Name replacement
  const [customCharName, setCustomCharName] = useState("");
  const [customUserName, setCustomUserName] = useState("");
  const [customTitle, setCustomTitle] = useState("");

  // 내용 수정: text changed for this picture only, by message id. The chat itself is not touched.
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [editOpen, setEditOpen] = useState(false);

  const [exporting, setExporting] = useState(false);
  const captureRef = useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (initialIdx >= 0) {
      setStartIdx(initialIdx);
      setEndIdx(initialIdx);
      setTemplate(activeChat?.mode === "talk" ? "bubble" : "basic");
      setEdits({});
    }
  }, [initialIdx, activeChat?.mode]);

  if (!targetMessageId || !activeChat || initialIdx < 0) return null;

  const pal = PALETTES[paletteKey];
  const shapeSpec = PAGE_SHAPES[pageShape];
  const outerPad = paddingScale === "none" ? 0 : paddingScale === "wide" ? 36 : 20;

  const origCharName = activeChat.characterName;
  const origUserName = currentPersona?.name ?? "유저";
  const displayCharName = customCharName.trim() || origCharName;
  const displayUserName = customUserName.trim() || origUserName;
  const headerTitle = customTitle.trim() || activeChat.title || displayCharName;

  const selectedMessages: Message[] = messages.slice(
    Math.max(0, Math.min(startIdx, endIdx)),
    Math.min(messages.length, Math.max(startIdx, endIdx) + 1)
  );

  /** A message's text in the picture: the edited text if there is one. Emptied messages are left out. */
  const textOf = (msg: Message): string => edits[msg.id] ?? msg.content;
  const shownMessages = selectedMessages.filter((m) => textOf(m).trim() !== "");
  const editedCount = selectedMessages.filter((m) => m.id in edits && edits[m.id] !== m.content).length;

  const transformContent = (raw: string): string => {
    let out = raw;
    if (customCharName.trim()) out = replaceNameInText(out, origCharName, customCharName.trim());
    if (customUserName.trim()) out = replaceNameInText(out, origUserName, customUserName.trim());
    return out;
  };

  const getSenderLabel = (msg: Message): string => {
    if (msg.role === "user") return displayUserName;
    return displayCharName;
  };

  const handleDownloadPng = async () => {
    if (!captureRef.current) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(captureRef.current, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: pal.outerBg,
      });
      const link = document.createElement("a");
      const seqRange =
        selectedMessages.length === 1
          ? `${selectedMessages[0].seq}턴`
          : `${selectedMessages[0].seq}-${selectedMessages[selectedMessages.length - 1].seq}턴`;
      link.download = `spoon-${displayCharName}-${seqRange}.png`;
      link.href = dataUrl;
      link.click();
      toast("캡쳐 이미지를 PNG로 저장했어요!");
    } catch (e) {
      toast(e instanceof Error ? `캡쳐 저장 실패: ${e.message}` : "캡쳐 저장 실패");
    } finally {
      setExporting(false);
    }
  };

  const handleCopyPng = async () => {
    if (!captureRef.current) return;
    setExporting(true);
    try {
      const blob = await toBlob(captureRef.current, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: pal.outerBg,
      });
      if (!blob) throw new Error("이미지 생성 실패");
      if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("캡쳐 이미지를 클립보드에 복사했어요! 바로 붙여넣기 할 수 있어요.");
      } else {
        toast("이 브라우저에서는 클립보드 이미지 복사를 지원하지 않아 PNG 저장을 이용해 주세요.");
      }
    } catch (e) {
      toast(e instanceof Error ? `복사 실패: ${e.message}` : "클립보드 복사 실패");
    } finally {
      setExporting(false);
    }
  };

  const bodyFontFamily =
    template === "novel"
      ? settings.fontFamily === "gyeonggi"
        ? "var(--sp-font-gyeonggi)"
        : "var(--sp-font-serif)"
      : template === "bubble"
        ? settings.fontFamily === "paperlogy"
          ? "var(--sp-font-paperlogy)"
          : "var(--sp-font-sans)"
        : resolveFontCss(settings.fontFamily);

  const captureCssVars = {
    "--sp-text": pal.text,
    "--sp-text-2": pal.text,
    "--sp-text-muted": pal.textMuted,
    "--sp-border": pal.border,
    "--sp-accent": pal.accent,
    "--sp-dialogue": pal.dialogue,
    "--sp-p-indent": indentParagraph && template !== "bubble" ? "1em" : "0px",
    "--sp-p-gap": template === "novel" ? "14px" : "10px",
    "--sp-text-align": template === "novel" ? "justify" : "left",
  } as React.CSSProperties;

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.shell} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.titleRow}>
            <CameraIcon size={17} />
            <strong>장면 캡쳐</strong>
            <span className="badge badge-accent">
              {selectedMessages.length === 1
                ? `${selectedMessages[0].seq}턴`
                : `${selectedMessages[0].seq}~${selectedMessages[selectedMessages.length - 1].seq}턴 (${selectedMessages.length}개)`}
            </span>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose}>
            <CloseIcon size={17} />
          </button>
        </div>

        <div className={styles.main}>
          {/* Live WYSIWYG Preview Stage */}
          <div className={styles.previewStage}>
            <div
              ref={captureRef}
              className={styles.captureFrame}
              style={{
                ...captureCssVars,
                width: `${shapeSpec.width}px`,
                minHeight: shapeSpec.minHeight ? `${shapeSpec.minHeight}px` : undefined,
                padding: `${outerPad}px`,
                background: outerPad === 0 ? (template === "bubble" ? pal.talkCanvasBg : pal.cardBg) : pal.outerBg,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                borderRadius: outerPad === 0 ? 0 : 14,
                boxSizing: "border-box",
              }}
            >
              {/* ===== 1. 기본 (발췌 카드) ===== */}
              {template === "basic" && (
                <div
                  style={{
                    flex: shapeSpec.minHeight ? 1 : undefined,
                    background: pal.cardBg,
                    color: pal.text,
                    border: `1px solid ${pal.border}`,
                    borderRadius: outerPad === 0 ? 0 : 18,
                    padding: "26px 28px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 18,
                    fontFamily: bodyFontFamily,
                  }}
                >
                  {showHeader && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        paddingBottom: 14,
                        borderBottom: `1px solid ${pal.border}`,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                        {showAvatar && (
                          <CaptureAvatar
                            name={displayCharName}
                            avatarUrl={activeChat.characterAvatar}
                            accentColor={activeChat.characterAccent}
                            size={38}
                            rounded="md"
                          />
                        )}
                        <div style={{ minWidth: 0 }}>
                          {showNames && (
                            <div style={{ fontSize: 14.5, fontWeight: 800, color: pal.text }}>{displayCharName}</div>
                          )}
                          <div style={{ fontSize: 11.5, color: pal.textMuted, marginTop: 1 }}>{headerTitle}</div>
                        </div>
                      </div>
                      {showTime && selectedMessages[0] && (
                        <span style={{ fontSize: 11, color: pal.textMuted, flexShrink: 0 }}>
                          {new Date(selectedMessages[0].createdAt).toLocaleDateString("ko-KR", {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                      )}
                    </div>
                  )}

                  <div style={{ display: "flex", flexDirection: "column", gap: 16, flex: 1, justifyContent: "center" }}>
                    {shownMessages.map((msg) => (
                      <div
                        key={msg.id}
                        style={
                          msg.role === "user"
                            ? {
                                padding: "12px 15px",
                                borderRadius: 12,
                                background: paletteKey === "dark" || paletteKey === "midnight" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)",
                                borderLeft: `3px solid ${pal.accent}`,
                              }
                            : undefined
                        }
                      >
                        {(showNames || showTime) && (shownMessages.length > 1 || msg.role === "user") && (
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              marginBottom: 6,
                              fontSize: 12,
                            }}
                          >
                            {showNames ? (
                              <strong style={{ color: msg.role === "user" ? pal.accent : pal.text }}>
                                {getSenderLabel(msg)}
                              </strong>
                            ) : (
                              <span />
                            )}
                            {showTime && (
                              <span style={{ fontSize: 11, color: pal.textMuted }}>{formatTime(msg.createdAt)}</span>
                            )}
                          </div>
                        )}
                        <MessageRenderer
                          content={transformContent(textOf(msg))}
                          highlightDialogue={highlightDialogue}
                          singleNewlineMode={settings.singleNewlineMode}
                          regexRules={rulesFor(msg)}
                          regexEnabled={applyRegex}
                          componentNotices={false}
                          style={{
                            fontFamily: bodyFontFamily,
                            fontSize: `${fontSize}px`,
                            lineHeight: 1.82,
                            color: pal.text,
                          }}
                        />
                      </div>
                    ))}
                  </div>

                  {showTime && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingTop: 10,
                        borderTop: `1px solid ${pal.border}`,
                        fontSize: 11,
                        color: pal.textMuted,
                      }}
                    >
                      <span>{showNames ? `${displayCharName} · ${displayUserName}` : headerTitle}</span>
                      <span>{formatTime(selectedMessages[selectedMessages.length - 1].createdAt)}</span>
                    </div>
                  )}
                </div>
              )}

              {/* ===== 2. 소설 (책 내지 스타일) ===== */}
              {template === "novel" && (
                <div
                  style={{
                    flex: shapeSpec.minHeight ? 1 : undefined,
                    background: pal.cardBg,
                    color: pal.text,
                    border: `1px solid ${pal.border}`,
                    borderRadius: outerPad === 0 ? 0 : 6,
                    padding: "36px 38px 30px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 20,
                    fontFamily: bodyFontFamily,
                  }}
                >
                  {showHeader && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingBottom: 12,
                        borderBottom: `1px solid ${pal.border}`,
                        fontSize: 11.5,
                        color: pal.textMuted,
                        letterSpacing: "0.04em",
                      }}
                    >
                      <span>{headerTitle}</span>
                      {showNames && <span>{displayCharName}</span>}
                    </div>
                  )}

                  <div style={{ display: "flex", flexDirection: "column", gap: 18, flex: 1, justifyContent: "center" }}>
                    {shownMessages.map((msg) => (
                      <div key={msg.id}>
                        {showNames && shownMessages.length > 1 && (
                          <div
                            style={{
                              fontSize: 11.5,
                              fontWeight: 700,
                              color: pal.textMuted,
                              marginBottom: 6,
                              letterSpacing: "0.03em",
                            }}
                          >
                            {getSenderLabel(msg)}
                          </div>
                        )}
                        <MessageRenderer
                          content={transformContent(textOf(msg))}
                          highlightDialogue={highlightDialogue}
                          singleNewlineMode={settings.singleNewlineMode}
                          regexRules={rulesFor(msg)}
                          regexEnabled={applyRegex}
                          componentNotices={false}
                          style={{
                            fontFamily: bodyFontFamily,
                            fontSize: `${fontSize}px`,
                            lineHeight: 1.95,
                            letterSpacing: "0.01em",
                            color: pal.text,
                          }}
                        />
                      </div>
                    ))}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 10,
                      paddingTop: 14,
                      borderTop: `1px solid ${pal.border}`,
                      fontSize: 11,
                      color: pal.textMuted,
                      letterSpacing: "0.08em",
                    }}
                  >
                    <span>— {selectedMessages[0].seq} —</span>
                    {showTime && <span>· {formatTime(selectedMessages[selectedMessages.length - 1].createdAt)}</span>}
                  </div>
                </div>
              )}

              {/* ===== 3. 말풍선 (메신저 톡 스타일) ===== */}
              {template === "bubble" && (
                <div
                  style={{
                    flex: shapeSpec.minHeight ? 1 : undefined,
                    background: pal.talkCanvasBg,
                    color: pal.text,
                    border: `1px solid ${pal.border}`,
                    borderRadius: outerPad === 0 ? 0 : 18,
                    overflow: "hidden",
                    display: "flex",
                    flexDirection: "column",
                    fontFamily: bodyFontFamily,
                  }}
                >
                  {showHeader && (
                    <div
                      style={{
                        padding: "13px 18px",
                        background: pal.cardBg,
                        borderBottom: `1px solid ${pal.border}`,
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      {showAvatar && (
                        <CaptureAvatar
                          name={displayCharName}
                          avatarUrl={activeChat.characterAvatar}
                          accentColor={activeChat.characterAccent}
                          size={32}
                        />
                      )}
                      <div>
                        <div style={{ fontSize: 13.5, fontWeight: 800, color: pal.text }}>
                          {showNames ? displayCharName : headerTitle}
                        </div>
                        {showTime && selectedMessages[0] && (
                          <div style={{ fontSize: 10.5, color: pal.textMuted }}>
                            {new Date(selectedMessages[0].createdAt).toLocaleDateString("ko-KR", {
                              month: "long",
                              day: "numeric",
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div
                    style={{
                      padding: "20px 18px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 14,
                      flex: 1,
                      justifyContent: "center",
                    }}
                  >
                    {shownMessages.map((msg) => {
                      const isUser = msg.role === "user";
                      const bubbles = splitTalkBubbles(stripHtmlComments(transformContent(textOf(msg))));
                      return (
                        <div
                          key={msg.id}
                          style={{
                            display: "flex",
                            flexDirection: isUser ? "row-reverse" : "row",
                            alignItems: "flex-start",
                            gap: 9,
                          }}
                        >
                          {!isUser && showAvatar && (
                            <CaptureAvatar
                              name={displayCharName}
                              avatarUrl={activeChat.characterAvatar}
                              accentColor={activeChat.characterAccent}
                              size={34}
                            />
                          )}
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              alignItems: isUser ? "flex-end" : "flex-start",
                              gap: 5,
                              maxWidth: "78%",
                            }}
                          >
                            {showNames && !isUser && (
                              <span style={{ fontSize: 11.5, fontWeight: 700, color: pal.textMuted, paddingLeft: 2 }}>
                                {displayCharName}
                              </span>
                            )}
                            {showNames && isUser && (
                              <span style={{ fontSize: 11.5, fontWeight: 700, color: pal.textMuted, paddingRight: 2 }}>
                                {displayUserName}
                              </span>
                            )}
                            {bubbles.map((b, bi) => (
                              <div
                                key={bi}
                                style={{
                                  display: "flex",
                                  flexDirection: isUser ? "row-reverse" : "row",
                                  alignItems: "flex-end",
                                  gap: 6,
                                }}
                              >
                                <div
                                  style={{
                                    padding: "10px 14px",
                                    borderRadius: isUser ? "16px 4px 16px 16px" : "4px 16px 16px 16px",
                                    background: isUser ? pal.bubbleUserBg : pal.bubbleAiBg,
                                    color: isUser ? pal.bubbleUserText : pal.bubbleAiText,
                                    border: isUser ? "none" : `1px solid ${pal.border}`,
                                    fontSize: `${fontSize - 1}px`,
                                    lineHeight: 1.6,
                                  }}
                                >
                                  <MessageRenderer
                                    content={b}
                                    highlightDialogue={false}
                                    regexRules={rulesFor(msg)}
                                    regexEnabled={applyRegex}
                                    componentNotices={false}
                                    style={{
                                      fontSize: `${fontSize - 1}px`,
                                      lineHeight: 1.6,
                                      color: isUser ? pal.bubbleUserText : pal.bubbleAiText,
                                    }}
                                  />
                                </div>
                                {showTime && bi === bubbles.length - 1 && (
                                  <span style={{ fontSize: 10, color: pal.textMuted, flexShrink: 0, paddingBottom: 2 }}>
                                    {formatTime(msg.createdAt)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Control Panel */}
          <aside className={styles.controls}>
            <div className={styles.controlScroll}>
              {/* 1. Template */}
              <div className={styles.section}>
                <div className={styles.label}>디자인</div>
                <div className={styles.seg3}>
                  {([
                    ["basic", "기본"],
                    ["novel", "소설"],
                    ["bubble", "말풍선"],
                  ] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      className={`${styles.segBtn} ${template === k ? styles.segActive : ""}`}
                      onClick={() => setTemplate(k)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Turn range */}
              <div className={styles.section}>
                <div className={styles.rowBetween}>
                  <span className={styles.label}>캡쳐 범위</span>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--sp-accent)" }}>
                    {selectedMessages.length}개 메시지
                  </span>
                </div>
                <div className={styles.chipWrap}>
                  <button
                    className={styles.chip}
                    disabled={startIdx <= 0}
                    onClick={() => setStartIdx((i) => Math.max(0, i - 1))}
                  >
                    + 이전 턴
                  </button>
                  <button
                    className={styles.chip}
                    disabled={endIdx >= messages.length - 1}
                    onClick={() => setEndIdx((i) => Math.min(messages.length - 1, i + 1))}
                  >
                    + 다음 턴
                  </button>
                  <button
                    className={styles.chip}
                    disabled={startIdx === initialIdx && endIdx === initialIdx}
                    onClick={() => {
                      setStartIdx(initialIdx);
                      setEndIdx(initialIdx);
                    }}
                  >
                    이 메시지만
                  </button>
                </div>
              </div>

              {/* 2-1. 내용 수정 (발췌) */}
              <div className={styles.section}>
                <button
                  type="button"
                  className={styles.rowBetween}
                  style={{ width: "100%", background: "none", border: 0, padding: 0, cursor: "pointer", color: "inherit" }}
                  onClick={() => setEditOpen((v) => !v)}
                  aria-expanded={editOpen}
                >
                  <span className={styles.label}>내용 수정 (원하는 부분만 발췌)</span>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--sp-accent)" }}>
                    {editedCount > 0 ? `${editedCount}개 수정함 · ` : ""}
                    {editOpen ? "접기" : "열기"}
                  </span>
                </button>
                {editOpen && (
                  <>
                    <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.55, color: "var(--sp-text-muted)" }}>
                      필요 없는 부분을 지우면 남긴 부분만 캡쳐돼요. 다 지운 메시지는 빠져요. 이 캡쳐에만 쓰이고 대화 내용은 바뀌지 않아요.
                    </p>
                    {selectedMessages.map((msg) => {
                      const changed = msg.id in edits && edits[msg.id] !== msg.content;
                      return (
                        <div key={msg.id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          <div className={styles.rowBetween}>
                            <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--sp-text-2)" }}>
                              {msg.seq}턴 · {getSenderLabel(msg)}
                              {textOf(msg).trim() === "" ? " (빠짐)" : ""}
                            </span>
                            {changed && (
                              <button
                                type="button"
                                className={styles.chip}
                                onClick={() =>
                                  setEdits((prev) => {
                                    const next = { ...prev };
                                    delete next[msg.id];
                                    return next;
                                  })
                                }
                              >
                                원래대로
                              </button>
                            )}
                          </div>
                          <textarea
                            className="textarea"
                            rows={5}
                            style={{ fontSize: 12, lineHeight: 1.6 }}
                            value={textOf(msg)}
                            onChange={(e) => setEdits((prev) => ({ ...prev, [msg.id]: e.target.value }))}
                          />
                        </div>
                      );
                    })}
                    {editedCount > 0 && (
                      <button type="button" className={styles.chip} style={{ alignSelf: "flex-start" }} onClick={() => setEdits({})}>
                        수정 모두 되돌리기
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* 3. 쪽모양 & 여백 */}
              <div className={styles.section}>
                <div className={styles.label}>쪽모양</div>
                <div className={styles.chipWrap}>
                  {(Object.keys(PAGE_SHAPES) as PageShape[]).map((k) => (
                    <button
                      key={k}
                      className={`${styles.chip} ${pageShape === k ? styles.chipActive : ""}`}
                      onClick={() => setPageShape(k)}
                    >
                      {PAGE_SHAPES[k].label}
                    </button>
                  ))}
                </div>

                <div className={styles.rowBetween} style={{ marginTop: 4 }}>
                  <span style={{ fontSize: 12, color: "var(--sp-text-2)" }}>바깥 여백</span>
                  <div className={styles.chipWrap}>
                    {([
                      ["none", "없음"],
                      ["normal", "보통"],
                      ["wide", "넓게"],
                    ] as const).map(([v, l]) => (
                      <button
                        key={v}
                        className={`${styles.chip} ${paddingScale === v ? styles.chipActive : ""}`}
                        onClick={() => setPaddingScale(v)}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.rowBetween}>
                  <span style={{ fontSize: 12, color: "var(--sp-text-2)" }}>글자 크기</span>
                  <div className={styles.stepper}>
                    <button onClick={() => setFontSize((v) => Math.max(12, v - 1))}>−</button>
                    <strong>{fontSize}px</strong>
                    <button onClick={() => setFontSize((v) => Math.min(20, v + 1))}>+</button>
                  </div>
                </div>
              </div>

              {/* 4. 컬러 테마 */}
              <div className={styles.section}>
                <div className={styles.label}>배경 테마</div>
                <div className={styles.swatchRow}>
                  {(Object.keys(PALETTES) as CapturePalette[]).map((k) => (
                    <button
                      key={k}
                      className={`${styles.swatch} ${paletteKey === k ? styles.swatchActive : ""}`}
                      onClick={() => setPaletteKey(k)}
                    >
                      <span className={styles.swatchDot} style={{ background: PALETTES[k].swatch }} />
                      <span>{PALETTES[k].label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 5. 표시 항목 + 정규식 */}
              <div className={styles.section}>
                <div className={styles.label}>표시 항목 & 변환</div>
                <div className={styles.toggleGrid}>
                  <label className={styles.toggleRow}>
                    <span>상단 헤더 (제목)</span>
                    <input type="checkbox" checked={showHeader} onChange={(e) => setShowHeader(e.target.checked)} />
                  </label>
                  <label className={styles.toggleRow}>
                    <span>이름 표시</span>
                    <input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} />
                  </label>
                  {template !== "novel" && (
                    <label className={styles.toggleRow}>
                      <span>프로필 사진</span>
                      <input type="checkbox" checked={showAvatar} onChange={(e) => setShowAvatar(e.target.checked)} />
                    </label>
                  )}
                  <label className={styles.toggleRow}>
                    <span>시간 / 날짜 표시</span>
                    <input type="checkbox" checked={showTime} onChange={(e) => setShowTime(e.target.checked)} />
                  </label>
                  {template !== "bubble" && (
                    <>
                      <label className={styles.toggleRow}>
                        <span>대사("...") 색 강조</span>
                        <input
                          type="checkbox"
                          checked={highlightDialogue}
                          onChange={(e) => setHighlightDialogue(e.target.checked)}
                        />
                      </label>
                      <label className={styles.toggleRow}>
                        <span>문단 첫 줄 들여쓰기</span>
                        <input
                          type="checkbox"
                          checked={indentParagraph}
                          onChange={(e) => setIndentParagraph(e.target.checked)}
                        />
                      </label>
                    </>
                  )}
                  {settings.unlockRegex && (
                    <label className={styles.toggleRow}>
                      <span>정규식 변환 적용 ({regexRules.filter((r) => r.enabled).length}개)</span>
                      <input type="checkbox" checked={applyRegex} onChange={(e) => setApplyRegex(e.target.checked)} />
                    </label>
                  )}
                </div>
              </div>

              {/* 6. 이름 바꾸기 */}
              <div className={styles.section}>
                <div className={styles.label}>이름 바꾸기 (본문 포함 치환)</div>
                <input
                  className="input"
                  style={{ padding: "7px 10px", fontSize: 12 }}
                  value={customCharName}
                  onChange={(e) => setCustomCharName(e.target.value)}
                  placeholder={`캐릭터 이름 (현재: ${origCharName})`}
                />
                <input
                  className="input"
                  style={{ padding: "7px 10px", fontSize: 12 }}
                  value={customUserName}
                  onChange={(e) => setCustomUserName(e.target.value)}
                  placeholder={`내 이름 가리기 (현재: ${origUserName})`}
                />
                <input
                  className="input"
                  style={{ padding: "7px 10px", fontSize: 12 }}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder={`상단 제목 (현재: ${activeChat.title || origCharName})`}
                />
              </div>
            </div>

            <div className={styles.footer}>
              <button className="btn btn-surface btn-sm" disabled={exporting} onClick={() => void handleCopyPng()}>
                <CopyIcon size={14} />
                <span>복사</span>
              </button>
              <button className="btn btn-primary btn-sm" disabled={exporting} onClick={() => void handleDownloadPng()}>
                <DownloadIcon size={14} />
                <span>{exporting ? "생성 중..." : "PNG 저장"}</span>
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
