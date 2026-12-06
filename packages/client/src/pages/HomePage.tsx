import React, { useMemo, useRef, useState } from "react";
import type { Character } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { CharacterAvatar, CharacterCardArt } from "../components/CharacterAvatar";
import { CharacterDetailModal } from "../components/CharacterDetailModal";
import { ChatRoomMenu, useLongPress } from "../components/ChatRoomMenu";
import {
  BookOpenIcon,
  CompassIcon,
  EditIcon,
  GlobeIcon,
  KeyIcon,
  MenuIcon,
  MessageCircleIcon,
  PinIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
  UploadIcon,
} from "../components/Icons";
import styles from "./HomePage.module.css";

export function HomePage() {
  const {
    settings,
    characters,
    chats,
    openChat,
    setPage,
    setOnboardingOpen,
    setMobileMenuOpen,
    startChatWithCharacter,
    uploadImportFile,
    refreshCharacters,
    setEditingCharacterId,
    toast,
  } = useSpoonStore();

  const [query, setQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState("전체");
  const [dragOver, setDragOver] = useState(false);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [detailCharId, setDetailCharId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [menuChatId, setMenuChatId] = useState<string | null>(null);
  const menuChat = menuChatId ? chats.find((c) => c.id === menuChatId) ?? null : null;
  const longPress = useLongPress(setMenuChatId);

  const detailChar = useMemo(
    () => (detailCharId ? characters.find((c) => c.id === detailCharId) ?? null : null),
    [detailCharId, characters]
  );

  const allTags = useMemo(() => {
    const set = new Set<string>(["전체", "추천", "판타지", "현대", "로맨스", "일상", "톡추천"]);
    for (const c of characters) {
      for (const t of c.tags) set.add(t);
    }
    return Array.from(set).slice(0, 12);
  }, [characters]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return characters.filter((c) => {
      const displayName = (c.useTranslation && c.translatedName) || c.name;
      const displayTag = (c.useTranslation && c.translatedTagline) || c.tagline;
      const matchTag = selectedTag === "전체" || c.tags.includes(selectedTag);
      const matchQ =
        !q ||
        displayName.toLowerCase().includes(q) ||
        displayTag.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q));
      return matchTag && matchQ;
    });
  }, [characters, query, selectedTag]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        await uploadImportFile(file);
      } catch (err) {
        toast(err instanceof Error ? err.message : "파일 가져오기 실패");
      }
    }
  };

  const toggleFavorite = async (e: React.MouseEvent, c: Character) => {
    e.stopPropagation();
    await api(`/api/characters/${c.id}`, {
      method: "PATCH",
      body: JSON.stringify({ favorite: !c.favorite }),
    });
    await refreshCharacters();
  };

  const handleTranslate = async (e: React.MouseEvent, c: Character) => {
    e.stopPropagation();
    if (c.translatedDescription) {
      await api(`/api/characters/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ useTranslation: !c.useTranslation }),
      });
      await refreshCharacters();
      toast(c.useTranslation ? "원문으로 전환했어요" : "한국어 번역본으로 전환했어요");
      return;
    }
    setTranslatingId(c.id);
    try {
      await api(`/api/characters/${c.id}/translate`, { method: "POST" });
      await refreshCharacters();
      toast(`"${c.name}" 카드를 한국어로 번역했어요! (원문 보존)`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "번역 실패");
    } finally {
      setTranslatingId(null);
    }
  };

  return (
    <div
      className={styles.page}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void handleFiles(e.dataTransfer.files);
      }}
    >
      {/* Top Search & Action Bar */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <button
            className="btn btn-ghost btn-icon mobile-only"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="메뉴 열기"
          >
            <MenuIcon size={19} />
          </button>
          <div className={styles.searchWrap}>
            <SearchIcon size={15} className={styles.searchIcon} />
            <input
              className={styles.searchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="캐릭터 이름, 태그 검색..."
            />
          </div>
        </div>
        <div className={styles.headerRight}>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".png,.json,.jsonl,.charx,.zip"
            style={{ display: "none" }}
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <button className="btn btn-surface btn-pill btn-sm" onClick={() => fileRef.current?.click()} title="파일 불러오기">
            <UploadIcon size={14} />
            <span className={styles.headerBtnText}>파일 불러오기</span>
          </button>
          <button className="btn btn-primary btn-pill btn-sm" onClick={() => setOnboardingOpen(true)} title="API 연결">
            <KeyIcon size={14} />
            <span className={styles.headerBtnText}>API 연결</span>
          </button>
        </div>
      </header>

      <div className={styles.content}>
        <div className={styles.inner}>
          {/* Top Banner: Guide (default) | Custom Illustration (no link) | Hidden */}
          {settings.homeBannerMode === "guide" && (
            <div className={styles.bannerGrid}>
              <button className={`${styles.banner} ${styles.bannerBlue}`} onClick={() => setOnboardingOpen(true)}>
                <div className={styles.bannerSub}>프론트엔드가 처음이신가요?</div>
                <div className={styles.bannerTitle}>스푼 3분 시작 가이드</div>
                <div className={styles.bannerDesc}>API 키만 붙여넣으면 끝! 어려운 세팅 없이 바로 채팅해요.</div>
              </button>
              <button className={`${styles.banner} ${styles.bannerCoral}`} onClick={() => setPage("hub")}>
                <div className={styles.bannerSub}>어떤 캐릭터랑 놀지 막막하다면?</div>
                <div className={styles.bannerTitle}>봇카드 탐색 허브 구경하기</div>
                <div className={styles.bannerDesc}>인기 사이트 9곳 모음 + 영어 봇카드 원클릭 한국어 번역!</div>
                <span className={styles.bannerIcon}>
                  <CompassIcon size={58} />
                </span>
              </button>
            </div>
          )}

          {settings.homeBannerMode === "custom" && settings.homeBannerImageUrl && (
            <div
              className={`${styles.customBanner} ${
                settings.homeBannerHeight === "compact"
                  ? styles.customBannerCompact
                  : settings.homeBannerHeight === "tall"
                    ? styles.customBannerTall
                    : ""
              }`}
            >
              <img
                src={settings.homeBannerImageUrl}
                alt=""
                draggable={false}
                className={styles.customBannerImg}
                style={{ objectPosition: `center ${settings.homeBannerFocusY}%` }}
              />
              {settings.homeBannerCaption.trim() && (
                <div className={styles.customBannerCaption}>{settings.homeBannerCaption}</div>
              )}
            </div>
          )}

          {/* Mobile Recent Chats Quick Strip (Framed Home Mobile style) */}
          {chats.length > 0 && (
            <div className={styles.recentStripWrap}>
              <div className={styles.recentStripHead}>
                <span>최근 대화 이어하기</span>
                <button type="button" className={styles.recentAllBtn} onClick={() => setMobileMenuOpen(true)}>
                  전체보기
                </button>
              </div>
              <div className={styles.recentStrip}>
                {chats.slice(0, 8).map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    className={styles.recentChip}
                    {...longPress.bind(ch.id)}
                    onClick={() => {
                      if (longPress.consumed()) return;
                      void openChat(ch.id);
                    }}
                  >
                    <CharacterAvatar
                      name={ch.characterName || ch.title}
                      avatarUrl={ch.characterAvatar}
                      accentColor={ch.characterAccent}
                      size={32}
                    />
                    <div className={styles.recentChipMeta}>
                      <span className={styles.recentChipTitle}>
                        {ch.pinned && (
                          <span style={{ display: "inline-flex", marginRight: 3, verticalAlign: -1, color: "var(--sp-accent)" }}>
                            <PinIcon size={10} filled />
                          </span>
                        )}
                        {ch.characterName || ch.title}
                      </span>
                      <span className={styles.recentChipSub}>
                        {ch.mode === "talk" ? "톡" : "RP"} · {ch.messageCount}턴
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {menuChat && <ChatRoomMenu chat={menuChat} onClose={() => setMenuChatId(null)} />}

          {/* Tag Filter Pills */}
          <div className={styles.tagRow}>
            {allTags.map((t) => (
              <button
                key={t}
                onClick={() => setSelectedTag(t)}
                className={`${styles.tagPill} ${selectedTag === t ? styles.tagActive : ""}`}
              >
                {t}
              </button>
            ))}
          </div>

          {/* Character Card Grid */}
          <div className={styles.sectionHead}>
            <h2>내 보관함 ({filtered.length})</h2>
            <button
              className="btn btn-ghost btn-sm"
              style={{ color: "var(--sp-accent)" }}
              onClick={() => {
                setEditingCharacterId(null);
                setPage("studio");
              }}
            >
              <SparklesIcon size={14} />
              <span>새 캐릭터 만들기</span>
            </button>
          </div>

          <div className={styles.cardGrid}>
            {filtered.map((c) => {
              const name = (c.useTranslation && c.translatedName) || c.name;
              const tagline = (c.useTranslation && c.translatedTagline) || c.tagline || c.description.slice(0, 60);
              return (
                <div key={c.id} className={styles.charCard}>
                  <div className={styles.artBox} onClick={() => setDetailCharId(c.id)}>
                    <CharacterCardArt name={name} avatarUrl={c.avatarUrl} accentColor={c.accentColor} />

                    {/* Top badges & quick actions */}
                    <div className={styles.cardTopRow}>
                      <span className={styles.modeTag}>{c.defaultMode === "talk" ? "톡 추천" : "소설 RP"}</span>
                      <div className={styles.cardActions}>
                        <button
                          className={styles.circleBtn}
                          onClick={(e) => void handleTranslate(e, c)}
                          title={c.useTranslation ? "원문 보기" : "한국어 번역"}
                        >
                          <GlobeIcon size={13} />
                        </button>
                        <button
                          className={styles.circleBtn}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingCharacterId(c.id);
                            setPage("studio");
                          }}
                          title="카드 편집"
                        >
                          <EditIcon size={13} />
                        </button>
                        <button
                          className={`${styles.circleBtn} ${c.favorite ? styles.favOn : ""}`}
                          onClick={(e) => void toggleFavorite(e, c)}
                          title="즐겨찾기"
                        >
                          <StarIcon size={13} filled={c.favorite} />
                        </button>
                      </div>
                    </div>

                    {/* Hover Dual Mode Start Bar (RP / Talk) */}
                    <div className={styles.startOverlay}>
                      <button
                        className={styles.startBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          void startChatWithCharacter(c.id, "rp");
                        }}
                      >
                        <BookOpenIcon size={13} />
                        <span>롤플</span>
                      </button>
                      <button
                        className={`${styles.startBtn} ${styles.startBtnTalk}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void startChatWithCharacter(c.id, "talk");
                        }}
                      >
                        <MessageCircleIcon size={13} />
                        <span>톡하기</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.cardMeta} onClick={() => setDetailCharId(c.id)}>
                    <div className={styles.cardName}>
                      {name}
                      {translatingId === c.id && <span className="badge badge-accent">번역중</span>}
                    </div>
                    <div className={styles.cardTagline}>{tagline}</div>
                    <div className={styles.cardTags}>
                      {c.tags.slice(0, 3).map((t) => (
                        <span key={t} className={styles.miniTag}>
                          #{t}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Dropzone Hint */}
          <div
            className={`${styles.dropzone} ${dragOver ? styles.dropzoneActive : ""}`}
            onClick={() => fileRef.current?.click()}
          >
            <UploadIcon size={20} />
            <div>
              <strong>SillyTavern · 마리나라 · 루미버스 파일 바로 끌어다 놓기</strong>
              <p>캐릭터 카드(PNG / JSON / CHARX) · 채팅(JSONL) · 로어북 · 프리셋을 자동 판별해 불러옵니다.</p>
            </div>
          </div>
        </div>
      </div>

      {detailChar && <CharacterDetailModal character={detailChar} onClose={() => setDetailCharId(null)} />}
    </div>
  );
}
