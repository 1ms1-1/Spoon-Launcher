import React from "react";
import { useSpoonStore } from "../store/useSpoonStore";
import {
  HomeIcon,
  LayersIcon,
  MessageCircleIcon,
  SettingsIcon,
  SparklesIcon,
} from "./Icons";
import styles from "./MobileBottomNav.module.css";

export function MobileBottomNav() {
  const { page, chats, setPage, setMobileMenuOpen, setEditingCharacterId } = useSpoonStore();

  // Hide inside active chat rooms so composer gets full viewport space
  if (page === "chat") return null;

  const totalUnread = chats.reduce((acc, ch) => acc + (ch.unreadCount || 0), 0);

  return (
    <nav className={styles.bar} aria-label="모바일 하단 메뉴">
      <button
        type="button"
        className={`${styles.item} ${page === "home" ? styles.itemActive : ""}`}
        onClick={() => setPage("home")}
      >
        <span className={styles.iconWrap}>
          <HomeIcon size={19} />
        </span>
        <span>홈</span>
      </button>

      <button
        type="button"
        className={styles.item}
        onClick={() => setMobileMenuOpen(true)}
      >
        <span className={styles.iconWrap}>
          <MessageCircleIcon size={19} />
          {totalUnread > 0 && <span className={styles.badgeDot}>{totalUnread > 9 ? "9+" : totalUnread}</span>}
        </span>
        <span>대화</span>
      </button>

      <button
        type="button"
        className={`${styles.item} ${page === "library" ? styles.itemActive : ""}`}
        onClick={() => setPage("library")}
      >
        <span className={styles.iconWrap}>
          <LayersIcon size={19} />
        </span>
        <span>보관함</span>
      </button>

      <button
        type="button"
        className={`${styles.item} ${page === "studio" ? styles.itemActive : ""}`}
        onClick={() => {
          setEditingCharacterId(null);
          setPage("studio");
        }}
      >
        <span className={styles.iconWrap}>
          <SparklesIcon size={19} />
        </span>
        <span>제작</span>
      </button>

      <button
        type="button"
        className={`${styles.item} ${page === "settings" ? styles.itemActive : ""}`}
        onClick={() => setPage("settings")}
      >
        <span className={styles.iconWrap}>
          <SettingsIcon size={19} />
        </span>
        <span>설정</span>
      </button>
    </nav>
  );
}
