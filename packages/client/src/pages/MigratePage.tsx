import React, { useRef } from "react";
import { useSpoonStore } from "../store/useSpoonStore";
import { DownloadIcon, MenuIcon, PackageIcon, UploadIcon } from "../components/Icons";
import styles from "./SubPage.module.css";

export function MigratePage() {
  const { characters, chats, lorebooks, personas, uploadImportFile, setMobileMenuOpen, toast } = useSpoonStore();
  const restoreRef = useRef<HTMLInputElement>(null);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)}>
            <MenuIcon size={18} />
          </button>
          <PackageIcon size={18} />
          <h1>이사 센터 (졸업 내보내기 & 백업)</h1>
        </div>
      </header>

      <div className={styles.scroll}>
        <div className={styles.inner}>
          <div className="card" style={{ padding: 18 }}>
            <div style={{ fontSize: 14, fontWeight: 800 }}>현재 내 스푼 보관함</div>
            <p className={styles.mutedText} style={{ marginTop: 4 }}>
              캐릭터 {characters.length}명 · 채팅방 {chats.length}개 · 페르소나 {personas.length}개 · 로어북{" "}
              {lorebooks.length}개
            </p>
            <p className={styles.mutedText} style={{ marginTop: 6 }}>
              스푼 런처로 프론트엔드에 충분히 익숙해지셨다면, 아래 버튼 하나로 마리나라 · 루미버스 · SillyTavern 규격에
              딱 맞춘 이사 패키지를 내려받아 손실 없이 넘어가실 수 있어요!
            </p>
          </div>

          <div className={styles.twoCol}>
            <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
              <div className={styles.rowBetween}>
                <strong style={{ fontSize: 15.5 }}>마리나라 (Marinara)로 이사</strong>
                <span className="badge badge-accent">전용 포맷 포함</span>
              </div>
              <p className={styles.mutedText}>
                캐릭터 PNG(V2/V3) · 마리나라 JSON · 채팅 JSONL(스와이프/화자 보존) · 마리나라 페르소나 · 로어북 ·
                프리셋을 한 번에 ZIP으로 묶어드려요.
              </p>
              <a className="btn btn-primary" href="/api/transfer/export/marinara" download>
                <DownloadIcon size={15} />
                <span>마리나라 이사 패키지 받기 (ZIP)</span>
              </a>
            </div>

            <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
              <div className={styles.rowBetween}>
                <strong style={{ fontSize: 15.5 }}>루미버스 · SillyTavern 이사</strong>
                <span className="badge">표준 규격</span>
              </div>
              <p className={styles.mutedText}>
                CharCard V2/V3 PNG & JSON · ST 채팅 JSONL · ST WorldInfo 로어북 · ST Chat Completion 프리셋 표준 규격으로
                깔끔하게 내보냅니다.
              </p>
              <a className="btn btn-surface" href="/api/transfer/export/standard" download>
                <DownloadIcon size={15} />
                <span>루미버스 · ST 표준 패키지 받기 (ZIP)</span>
              </a>
            </div>
          </div>

          <div className="card" style={{ padding: 20, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div>
              <strong style={{ fontSize: 14.5 }}>스푼 런처 전체 백업 & 복원</strong>
              <p className={styles.mutedText} style={{ marginTop: 4 }}>
                복잡한 복구 키 입력 없이, 백업 ZIP 파일 하나로 모든 대화·기억·이미지를 통째로 백업하고 복원할 수 있어요.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <a className="btn btn-surface" href="/api/transfer/export/backup" download>
                <DownloadIcon size={14} />
                <span>전체 백업 저장</span>
              </a>
              <input
                ref={restoreRef}
                type="file"
                accept=".zip"
                style={{ display: "none" }}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    await uploadImportFile(f);
                  } catch (err) {
                    toast(err instanceof Error ? err.message : "복원 실패");
                  }
                  e.target.value = "";
                }}
              />
              <button className="btn btn-soft" onClick={() => restoreRef.current?.click()}>
                <UploadIcon size={14} />
                <span>백업 파일 복원</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
