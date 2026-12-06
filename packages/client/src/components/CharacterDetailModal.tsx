import React, { useEffect, useMemo, useState } from "react";
import { estimateTokens, stripHtmlComments, type Character, type ChatMode } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { CharacterCardArt } from "./CharacterAvatar";
import { SandboxHtmlFrame } from "./SandboxComponentFrame";
import { MessageRenderer } from "./MessageRenderer";
import {
  BookOpenIcon,
  ChevronRightIcon,
  CloseIcon,
  CodeIcon,
  DownloadIcon,
  EditIcon,
  GlobeIcon,
  MessageCircleIcon,
  StarIcon,
} from "./Icons";
import styles from "./CharacterDetailModal.module.css";

function looksLikeHtml(text: string): boolean {
  return /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>/i.test(text);
}

export function CharacterDetailModal({
  character,
  onClose,
}: {
  character: Character;
  onClose: () => void;
}) {
  const {
    chats,
    openChat,
    startChatWithCharacter,
    refreshCharacters,
    setEditingCharacterId,
    setPage,
    toast,
  } = useSpoonStore();

  const [selectedGreetingIdx, setSelectedGreetingIdx] = useState(0);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    setSelectedGreetingIdx(0);
  }, [character.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const displayName = (character.useTranslation && character.translatedName) || character.name;
  const displayTagline = (character.useTranslation && character.translatedTagline) || character.tagline;
  const displayDescription = (character.useTranslation && character.translatedDescription) || character.description;
  const primaryGreeting = (character.useTranslation && character.translatedFirstMessage) || character.firstMessage;

  const greetings = useMemo(() => {
    const list = [primaryGreeting, ...(character.alternateGreetings || [])].filter((g) => g && g.trim());
    return list;
  }, [primaryGreeting, character.alternateGreetings]);

  const existingChats = useMemo(
    () => chats.filter((ch) => ch.characterId === character.id),
    [chats, character.id]
  );

  const cardTokens = useMemo(
    () =>
      estimateTokens(
        `${character.name}\n${character.description}\n${character.personality}\n${character.scenario}\n${character.firstMessage}`
      ),
    [character]
  );

  const creatorNotes = (character.creatorNotes || "").trim();
  const introIsHtml = looksLikeHtml(creatorNotes);

  const handleStart = async (mode: ChatMode) => {
    setStarting(true);
    try {
      await startChatWithCharacter(character.id, mode, selectedGreetingIdx);
      onClose();
    } finally {
      setStarting(false);
    }
  };

  const toggleFavorite = async () => {
    await api(`/api/characters/${character.id}`, {
      method: "PATCH",
      body: JSON.stringify({ favorite: !character.favorite }),
    });
    await refreshCharacters();
  };

  const toggleTranslation = async () => {
    if (!character.translatedDescription) return;
    await api(`/api/characters/${character.id}`, {
      method: "PATCH",
      body: JSON.stringify({ useTranslation: !character.useTranslation }),
    });
    await refreshCharacters();
    toast(character.useTranslation ? "원문으로 전환했어요" : "한국어 번역본으로 전환했어요");
  };

  const openEditor = () => {
    setEditingCharacterId(character.id);
    setPage("studio");
    onClose();
  };

  const primaryMode: ChatMode = character.defaultMode === "talk" ? "talk" : "rp";
  const secondaryMode: ChatMode = primaryMode === "talk" ? "rp" : "talk";

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={displayName}>
        <div className={styles.scrollArea}>
          {/* Hero Header */}
          <div className={styles.hero}>
            {character.avatarUrl && (
              <div className={styles.heroBgBlur} style={{ backgroundImage: `url(${character.avatarUrl})` }} />
            )}
            <div className={styles.heroGradient} />

            <button className={styles.closeBtn} onClick={onClose} aria-label="닫기">
              <CloseIcon size={18} />
            </button>

            <div className={styles.heroInner}>
              <div className={styles.posterWrap}>
                <CharacterCardArt
                  name={displayName}
                  avatarUrl={character.avatarUrl}
                  accentColor={character.accentColor}
                />
              </div>

              <div className={styles.heroInfo}>
                <div className={styles.titleRow}>
                  <h2 className={styles.charName}>{displayName}</h2>
                  <span className={styles.modeBadge}>
                    {character.defaultMode === "talk" ? "메신저 톡 추천" : "소설 RP"}
                  </span>
                  {character.translatedDescription && (
                    <button
                      type="button"
                      className={styles.modeBadge}
                      onClick={() => void toggleTranslation()}
                      style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      <GlobeIcon size={11} />
                      <span>{character.useTranslation ? "번역본" : "원문"}</span>
                    </button>
                  )}
                </div>

                {displayTagline && <p className={styles.tagline}>{displayTagline}</p>}

                {character.tags.length > 0 && (
                  <div className={styles.tagRow}>
                    {character.tags.map((t) => (
                      <span key={t} className={styles.tagChip}>
                        #{t}
                      </span>
                    ))}
                  </div>
                )}

                <div className={styles.actionRow}>
                  <button
                    className={styles.primaryStartBtn}
                    disabled={starting}
                    onClick={() => void handleStart(primaryMode)}
                  >
                    {primaryMode === "talk" ? <MessageCircleIcon size={15} /> : <BookOpenIcon size={15} />}
                    <span>{primaryMode === "talk" ? "톡 대화하기" : "대화하기"}</span>
                    <ChevronRightIcon size={15} />
                  </button>

                  <button
                    className={styles.secondaryStartBtn}
                    disabled={starting}
                    onClick={() => void handleStart(secondaryMode)}
                  >
                    {secondaryMode === "talk" ? <MessageCircleIcon size={14} /> : <BookOpenIcon size={14} />}
                    <span>{secondaryMode === "talk" ? "톡방 열기" : "소설 RP"}</span>
                  </button>

                  <button
                    className={`${styles.iconActionBtn} ${character.favorite ? styles.favActive : ""}`}
                    onClick={() => void toggleFavorite()}
                    title="즐겨찾기"
                  >
                    <StarIcon size={16} filled={character.favorite} />
                  </button>

                  <button className={styles.iconActionBtn} onClick={openEditor} title="캐릭터 카드 · HTML 소개문 편집">
                    <EditIcon size={16} />
                  </button>

                  <a
                    className={styles.iconActionBtn}
                    href={`/api/transfer/character/${character.id}/png`}
                    download
                    title="PNG 카드로 내보내기"
                  >
                    <DownloadIcon size={16} />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Single Info Tab Bar (no 댓글 / 소식) */}
          <div className={styles.tabBar}>
            <div className={styles.tabActive}>정보</div>
            <div className={styles.tabMeta}>
              {existingChats.length > 0 ? `진행 중인 채팅방 ${existingChats.length}개` : `약 ${cardTokens.toLocaleString()} 토큰`}
            </div>
          </div>

          {/* Body Content */}
          <div className={styles.bodyGrid}>
            {/* Left: HTML / Text Introduction + Greeting Selector */}
            <div className={styles.mainCol}>
              <div>
                <div className={styles.sectionLabel}>
                  <span>소개</span>
                  {introIsHtml && (
                    <span className="badge badge-accent" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <CodeIcon size={11} />
                      HTML 소개문
                    </span>
                  )}
                </div>

                {creatorNotes ? (
                  introIsHtml ? (
                    <div className={styles.htmlFrameWrap}>
                      <SandboxHtmlFrame html={creatorNotes} minHeight={120} maxHeight={2600} />
                    </div>
                  ) : (
                    <div className={styles.introBox}>
                      <MessageRenderer content={creatorNotes} highlightDialogue={false} />
                    </div>
                  )
                ) : (
                  <div className={styles.introBox}>
                    {character.scenario && (
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sp-text-muted)", marginBottom: 4 }}>
                          배경 · 시나리오
                        </div>
                        <MessageRenderer content={character.scenario} highlightDialogue={false} />
                      </div>
                    )}
                    {displayDescription ? (
                      <MessageRenderer
                        content={displayDescription.length > 600 ? `${displayDescription.slice(0, 600)}…` : displayDescription}
                        highlightDialogue={false}
                      />
                    ) : null}
                    <div className={styles.emptyIntroCard} style={{ marginTop: 12 }}>
                      <span>등록된 전용 소개문(HTML/텍스트)이 아직 없어요.</span>
                      <div>
                        <button type="button" className="btn btn-soft btn-sm" onClick={openEditor}>
                          <EditIcon size={13} />
                          <span>HTML 소개문 작성하기</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Greeting Selector */}
              {greetings.length > 0 && (
                <div>
                  <div className={styles.sectionLabel}>
                    <span>도입부 미리보기 {greetings.length > 1 ? `(${greetings.length}종 중 선택)` : ""}</span>
                  </div>
                  <div className={styles.greetingCard}>
                    {greetings.length > 1 && (
                      <div className={styles.greetingTabs}>
                        {greetings.map((_g, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={`${styles.greetingPill} ${selectedGreetingIdx === idx ? styles.greetingPillActive : ""}`}
                            onClick={() => setSelectedGreetingIdx(idx)}
                          >
                            {idx === 0 ? "기본 도입부 #1" : `도입부 #${idx + 1}`}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className={styles.greetingPreview}>
                      {greetings[selectedGreetingIdx] ?? greetings[0]}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right: Existing Chats + Card Summary */}
            <div className={styles.sideCol}>
              {existingChats.length > 0 && (
                <div className={styles.sideCard}>
                  <div className={styles.sectionLabel} style={{ marginBottom: 2 }}>
                    <span>이어할 채팅방 ({existingChats.length})</span>
                  </div>
                  {existingChats.slice(0, 6).map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      className={styles.chatItem}
                      onClick={() => {
                        void openChat(ch.id);
                        onClose();
                      }}
                    >
                      <div className={styles.chatItemTop}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ch.title}
                        </span>
                        <span className="badge" style={{ flexShrink: 0 }}>
                          {ch.mode === "talk" ? "톡" : "RP"} · {ch.messageCount}
                        </span>
                      </div>
                      {ch.lastMessagePreview && (
                        <div className={styles.chatItemPreview}>{stripHtmlComments(ch.lastMessagePreview)}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              <div className={styles.sideCard}>
                <div className={styles.sectionLabel} style={{ marginBottom: 2 }}>
                  <span>카드 요약</span>
                </div>
                <div className={styles.metaRow}>
                  <span>기본 모드</span>
                  <strong>{character.defaultMode === "talk" ? "메신저 톡" : "소설 RP"}</strong>
                </div>
                <div className={styles.metaRow}>
                  <span>도입부</span>
                  <strong>{greetings.length}개</strong>
                </div>
                <div className={styles.metaRow}>
                  <span>예상 카드 토큰</span>
                  <strong style={{ fontFamily: "monospace" }}>~{cardTokens.toLocaleString()} tok</strong>
                </div>
                <button type="button" className="btn btn-surface btn-sm" style={{ marginTop: 4 }} onClick={openEditor}>
                  <EditIcon size={13} />
                  <span>스튜디오에서 편집 · 소개문 수정</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
