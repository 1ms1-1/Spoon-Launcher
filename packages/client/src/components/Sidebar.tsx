import React from "react";
import { stripHtmlComments } from "@spoon/shared";
import { useSpoonStore, type PageId } from "../store/useSpoonStore";
import { CharacterAvatar } from "./CharacterAvatar";
import { ChatRoomMenu, useLongPress } from "./ChatRoomMenu";
import {
  BookOpenIcon,
  CloseIcon,
  CompassIcon,
  HelpCircleIcon,
  HomeIcon,
  LayersIcon,
  MessageCircleIcon,
  PackageIcon,
  PinIcon,
  ProviderIcon,
  SettingsIcon,
  SparklesIcon,
  SpoonLogoIcon,
} from "./Icons";
import styles from "./Sidebar.module.css";

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function Sidebar() {
  const [chatFilter, setChatFilter] = React.useState<"all" | "rp" | "talk">("all");
  const {
    page,
    setPage,
    chats,
    activeChatId,
    openChat,
    models,
    settings,
    setOnboardingOpen,
    mobileMenuOpen,
    setMobileMenuOpen,
    setEditingCharacterId,
  } = useSpoonStore();

  const filteredChats = chatFilter === "all" ? chats : chats.filter((c) => c.mode === chatFilter);
  const [menuChatId, setMenuChatId] = React.useState<string | null>(null);
  const menuChat = menuChatId ? chats.find((c) => c.id === menuChatId) ?? null : null;
  const longPress = useLongPress(setMenuChatId);

  const defaultModel = models.find((m) => m.isDefaultChat) ?? models[0];

  const navItems: Array<{ id: PageId; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: "home", label: "홈", icon: <HomeIcon size={17} /> },
    { id: "hub", label: "봇카드 탐색 허브", icon: <CompassIcon size={17} />, badge: "9곳" },
    { id: "studio", label: "캐릭터 만들기", icon: <SparklesIcon size={17} /> },
    { id: "library", label: settings.unlockRegex ? "보관함 · 정규식" : "보관함", icon: <LayersIcon size={17} /> },
    { id: "migrate", label: "이사 센터", icon: <PackageIcon size={17} /> },
    { id: "guide", label: "도움말", icon: <HelpCircleIcon size={17} /> },
    { id: "settings", label: "설정", icon: <SettingsIcon size={17} /> },
  ];

  const handleNav = (id: PageId) => {
    if (id === "studio") setEditingCharacterId(null);
    setPage(id);
  };

  return (
    <>
      {mobileMenuOpen && <div className={styles.backdrop} onClick={() => setMobileMenuOpen(false)} />}
      <aside className={`${styles.sidebar} ${mobileMenuOpen ? styles.mobileOpen : ""}`}>
        {/* Brand Header */}
        <div className={styles.brandRow}>
          <button className={styles.brandBtn} onClick={() => setPage("home")}>
            <span className={styles.logoMark}>
              <SpoonLogoIcon size={16} />
            </span>
            <span className={styles.brandText}>SPOON</span>
            <span className="badge badge-accent">BETA</span>
          </button>
          <div style={{ display: "flex", gap: 4 }}>
            <button className="btn btn-surface btn-sm" onClick={() => setOnboardingOpen(true)}>
              가이드
            </button>
            <button
              className="btn btn-ghost btn-icon mobile-only"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="메뉴 닫기"
            >
              <CloseIcon size={17} />
            </button>
          </div>
        </div>

        {/* Navigation */}
        <nav className={styles.navList}>
          {navItems.map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNav(item.id)}
                className={`${styles.navItem} ${active ? styles.navActive : ""}`}
              >
                <span className={styles.navIcon}>{item.icon}</span>
                <span className={styles.navLabel}>{item.label}</span>
                {item.badge && (
                  <span className={`${styles.navBadge} ${active ? styles.navBadgeActive : ""}`}>{item.badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className={styles.divider} />

        {/* Recent Chats with Session Mode Filter */}
        <div className={styles.sectionHeader}>
          <span>최근 대화</span>
          <div className={styles.filterTabs}>
            <button className={chatFilter === "all" ? styles.filterActive : ""} onClick={() => setChatFilter("all")}>
              전체
            </button>
            <button className={chatFilter === "rp" ? styles.filterActive : ""} onClick={() => setChatFilter("rp")}>
              롤플
            </button>
            <button className={chatFilter === "talk" ? styles.filterActive : ""} onClick={() => setChatFilter("talk")}>
              톡
            </button>
          </div>
        </div>
        <div className={styles.chatList}>
          {filteredChats.length === 0 ? (
            <div className={styles.emptyHint}>아직 대화가 없어요. 홈에서 캐릭터를 눌러 시작해 보세요!</div>
          ) : (
            filteredChats.map((ch) => {
              const active = page === "chat" && activeChatId === ch.id;
              return (
                <button
                  key={ch.id}
                  {...longPress.bind(ch.id)}
                  onClick={() => {
                    if (longPress.consumed()) return;
                    void openChat(ch.id);
                  }}
                  title="꾹 누르면 제목 수정 · 상단 고정 · 삭제"
                  className={`${styles.chatItem} ${active ? styles.chatActive : ""}`}
                >
                  <div className={styles.avatarWrap}>
                    <CharacterAvatar
                      name={ch.characterName}
                      avatarUrl={ch.characterAvatar}
                      accentColor={ch.characterAccent}
                      size={36}
                    />
                    <span className={styles.modeDot} title={ch.mode === "talk" ? "톡 방" : "롤플 방"}>
                      {ch.mode === "talk" ? <MessageCircleIcon size={10} /> : <BookOpenIcon size={10} />}
                    </span>
                  </div>
                  <div className={styles.chatMeta}>
                    <div className={styles.chatTop}>
                      <span className={styles.chatName}>
                        {ch.pinned && (
                          <span className={styles.pinMark} aria-label="상단 고정">
                            <PinIcon size={11} filled />
                          </span>
                        )}
                        {ch.title}
                      </span>
                      <span className={styles.chatTime}>{formatRelative(ch.lastMessageAt)}</span>
                    </div>
                    <div className={styles.chatBottom}>
                      <span className={styles.chatPreview}>{stripHtmlComments(ch.lastMessagePreview).trim() || "대화를 시작해 보세요"}</span>
                      {ch.unreadCount > 0 && <span className={styles.unreadBadge}>{ch.unreadCount}</span>}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {menuChat && <ChatRoomMenu chat={menuChat} onClose={() => setMenuChatId(null)} />}

        {/* Bottom Connection Pill */}
        <div className={styles.footer}>
          <button className={styles.connCard} onClick={() => setOnboardingOpen(true)}>
            <ProviderIcon provider={defaultModel?.provider ?? "demo"} size={20} />
            <div className={styles.connText}>
              <div className={styles.connTitle}>{defaultModel?.displayName ?? "스푼 연습 엔진"}</div>
              <div className={styles.connSub}>
                {defaultModel?.provider === "demo" ? "무료 연습 모드 · API 연결하기" : "연결됨 · 모델 변경"}
              </div>
            </div>
            <SettingsIcon size={15} />
          </button>
        </div>
      </aside>
    </>
  );
}
