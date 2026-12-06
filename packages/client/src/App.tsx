import React, { useEffect } from "react";
import { AuthScreen } from "./components/AuthScreen";
import { ConfirmModal } from "./components/ConfirmModal";
import { MobileBottomNav } from "./components/MobileBottomNav";
import { OnboardingModal } from "./components/OnboardingModal";
import { PageErrorBoundary } from "./components/PageErrorBoundary";
import { ReceiptModal } from "./components/ReceiptModal";
import { Sidebar } from "./components/Sidebar";
import { ChatPage } from "./pages/ChatPage";
import { HomePage } from "./pages/HomePage";
import { HubPage } from "./pages/HubPage";
import { LibraryPage } from "./pages/LibraryPage";
import { GuidePage } from "./pages/GuidePage";
import { MigratePage } from "./pages/MigratePage";
import { SettingsPage } from "./pages/SettingsPage";
import { StudioPage } from "./pages/StudioPage";
import { useSpoonStore } from "./store/useSpoonStore";
import { hideBootSplash, showBootError } from "./lib/bootSplash";

export function App() {
  const { authChecked, authenticated, page, toasts, checkAuth, refreshChats, toast, setPage } = useSpoonStore();

  useEffect(() => {
    checkAuth()
      .then(hideBootSplash)
      .catch((e: unknown) =>
        showBootError(
          e instanceof TypeError
            ? "PC에서 start-spoon.bat 창이 켜져 있는지 확인해 주세요. 휴대폰에 설치했다면 Termux에서 spoon 을 입력해 켜고, PC에 접속하는 중이라면 같은 와이파이인지도 봐 주세요."
            : e instanceof Error
              ? e.message
              : undefined
        )
      );
  }, []);

  // Subscribe to realtime server events (proactive talk, auto-memory cards, replies that finished
  // while the user was elsewhere, auto illustrations)
  useEffect(() => {
    if (!authenticated) return;
    const es = new EventSource("/api/events");
    const isViewing = (chatId: string) => {
      const st = useSpoonStore.getState();
      return st.page === "chat" && st.activeChatId === chatId;
    };
    const on = <T,>(type: string, fn: (data: T) => void) =>
      es.addEventListener(type, (ev) => {
        try {
          fn(JSON.parse((ev as MessageEvent).data) as T);
        } catch {
          // ignore
        }
      });
    type Ev = { chatId: string; characterName?: string; preview?: string; title?: string; error?: string };
    const st = () => useSpoonStore.getState();

    on<Ev>("proactive_message", (data) => {
      toast(`새 선톡 · ${data.characterName || "캐릭터"}: ${(data.preview || "").slice(0, 40)}`);
      void refreshChats();
      void st().reloadChat(data.chatId);
    });
    on<Ev>("memory_created", (data) => {
      toast(`기억 카드 자동 저장: ${data.title || "새 장면"}`);
      void st().reloadChat(data.chatId);
    });
    // The chat page shows these itself when it is open; elsewhere, a toast says the reply is in.
    on<Ev>("reply_ready", (data) => {
      if (!isViewing(data.chatId)) {
        toast(`${data.characterName || "캐릭터"}의 답장이 도착했어요: ${(data.preview || "").slice(0, 40)}`);
      }
      void st().reloadChat(data.chatId);
    });
    on<Ev>("reply_failed", (data) => {
      if (!isViewing(data.chatId)) {
        const title = st().chats.find((c) => c.id === data.chatId)?.title;
        toast(`답장을 받지 못했어요${title ? ` (${title})` : ""}: ${data.error || "알 수 없는 오류"}`);
      }
      void refreshChats();
    });
    on<Ev>("illustration_done", (data) => {
      st().setIllustrating(data.chatId, false);
      if (!isViewing(data.chatId)) {
        const title = st().chats.find((c) => c.id === data.chatId)?.title;
        toast(`삽화를 다 그렸어요${title ? ` · ${title}` : ""}`);
      }
      void st().reloadChat(data.chatId);
    });
    on<Ev>("illustration_failed", (data) => {
      st().setIllustrating(data.chatId, false);
      toast(data.error || "자동 삽화를 그리지 못했어요.");
    });
    return () => es.close();
  }, [authenticated]);

  // Until then the launch screen from index.html stays on top.
  if (!authChecked) return null;

  if (!authenticated) {
    return <AuthScreen />;
  }

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <PageErrorBoundary key={page} onHome={() => setPage("home")}>
        {page === "home" && <HomePage />}
        {page === "chat" && <ChatPage />}
        {page === "hub" && <HubPage />}
        {page === "studio" && <StudioPage />}
        {page === "library" && <LibraryPage />}
        {page === "guide" && <GuidePage />}
        {page === "migrate" && <MigratePage />}
        {page === "settings" && <SettingsPage />}
        </PageErrorBoundary>
      </main>

      <OnboardingModal />
      <ReceiptModal />
      <ConfirmModal />
      <MobileBottomNav />

      {toasts.length > 0 && (
        <div className="toast-stack">
          {toasts.map((t) => (
            <div key={t.id} className="toast-item">
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
