import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Chat } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { CharacterAvatar } from "./CharacterAvatar";
import { CloseIcon, EditIcon, PinIcon, TrashIcon } from "./Icons";

const HOLD_MS = 480;
const MOVE_TOLERANCE = 10;

/**
 * Long press (touch) or right click (mouse) on a list row.
 * `bind(id)` goes on each row; call `consumed()` at the top of the row's onClick so the
 * tap that ends a long press doesn't also open the room.
 */
export function useLongPress(onLongPress: (id: string) => void) {
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);

  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    origin.current = null;
  };

  useEffect(() => clear, []);

  const bind = (id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      // Every new press starts fresh, right clicks included.
      fired.current = false;
      clear();
      if (e.pointerType === "mouse" && e.button !== 0) return;
      origin.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => {
        timer.current = null;
        fired.current = true;
        navigator.vibrate?.(12);
        onLongPress(id);
      }, HOLD_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const o = origin.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > MOVE_TOLERANCE) clear();
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      if (fired.current) return; // the touch timer already opened it
      clear();
      fired.current = true;
      onLongPress(id);
    },
  });

  const consumed = useCallback(() => {
    if (!fired.current) return false;
    fired.current = false;
    return true;
  }, []);

  return { bind, consumed };
}

/** Popup for one room in the recent-chat list: rename, pin to top, delete. */
export function ChatRoomMenu({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const { refreshChats, toast, askConfirm, setPage } = useSpoonStore();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(chat.title);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** Keep the open room's header in step without reloading its messages. */
  const patchActive = (patch: Partial<Chat>) => {
    const { activeChat } = useSpoonStore.getState();
    if (activeChat?.id === chat.id) useSpoonStore.setState({ activeChat: { ...activeChat, ...patch } });
  };

  const saveTitle = async () => {
    const next = title.replace(/\s+/g, " ").trim();
    if (!next) {
      toast("방 제목을 입력해 주세요.");
      return;
    }
    if (next === chat.title) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await api(`/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: next }) });
      patchActive({ title: next });
      await refreshChats();
      toast("방 제목을 바꿨어요.");
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "방 제목을 바꾸지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const togglePin = async () => {
    setBusy(true);
    try {
      await api(`/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ pinned: !chat.pinned }) });
      patchActive({ pinned: !chat.pinned });
      await refreshChats();
      toast(chat.pinned ? "상단 고정을 풀었어요." : "최근 대화 맨 위에 고정했어요.");
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "고정하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    onClose();
    const ok = await askConfirm({
      title: "채팅방 삭제",
      message: `"${chat.title}" 방을 삭제할까요?\n삭제된 대화와 기억은 되돌릴 수 없어요.`,
      confirmText: "삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/chats/${chat.id}`, { method: "DELETE" });
      const { page, activeChatId } = useSpoonStore.getState();
      await refreshChats();
      if (page === "chat" && activeChatId === chat.id) setPage("home");
      toast("채팅방을 삭제했습니다.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "채팅방을 삭제하지 못했어요.");
    }
  };

  const row: React.CSSProperties = {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "13px 18px",
    fontSize: 14,
    fontWeight: 600,
    color: "var(--sp-text)",
    background: "transparent",
    border: "none",
    borderTop: "1px solid var(--sp-border)",
    textAlign: "left",
    cursor: "pointer",
  };

  return createPortal(
    <div className="modal-backdrop" style={{ zIndex: 80 }} onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 360 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="채팅방 메뉴">
        <div style={{ padding: "14px 14px 12px 18px", display: "flex", alignItems: "center", gap: 11 }}>
          <CharacterAvatar
            name={chat.characterName || chat.title}
            avatarUrl={chat.characterAvatar}
            accentColor={chat.characterAccent}
            size={36}
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 14.5,
                fontWeight: 700,
                color: "var(--sp-text)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {chat.title}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--sp-text-muted)", marginTop: 1 }}>
              {chat.characterName} · {chat.mode === "talk" ? "톡" : "롤플"} · {chat.messageCount}턴
            </div>
          </div>
          <button className="btn btn-ghost btn-icon" style={{ width: 30, height: 30 }} onClick={onClose} aria-label="닫기">
            <CloseIcon size={16} />
          </button>
        </div>

        {editing ? (
          <div style={{ padding: "12px 18px 16px", borderTop: "1px solid var(--sp-border)", display: "flex", flexDirection: "column", gap: 8 }}>
            <label style={{ fontSize: 12.5, fontWeight: 700, color: "var(--sp-text-2)" }}>방 제목</label>
            <input
              className="input"
              autoFocus
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void saveTitle();
              }}
              placeholder="예: 토오루 · 2회차 학원 루트"
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
              <button className="btn btn-surface btn-sm" disabled={busy} onClick={() => setEditing(false)}>
                취소
              </button>
              <button className="btn btn-primary btn-sm" disabled={busy || !title.trim()} onClick={() => void saveTitle()}>
                저장
              </button>
            </div>
          </div>
        ) : (
          <div>
            <button type="button" style={row} disabled={busy} onClick={() => setEditing(true)}>
              <EditIcon size={17} />
              <span>방 제목 수정</span>
            </button>
            <button type="button" style={row} disabled={busy} onClick={() => void togglePin()}>
              <PinIcon size={17} filled={chat.pinned} />
              <span>{chat.pinned ? "상단 고정 해제" : "상단 고정"}</span>
            </button>
            <button type="button" style={{ ...row, color: "#ef4444" }} disabled={busy} onClick={() => void remove()}>
              <TrashIcon size={17} />
              <span>삭제</span>
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
