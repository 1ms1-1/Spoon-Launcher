import React, { useEffect, useRef, useState } from "react";
import { inferIconProvider } from "@spoon/shared";
import { api } from "../store/api";
import { copyText } from "../lib/clipboard";
import { connectionDetail } from "../store/connectionNames";
import { useSpoonStore } from "../store/useSpoonStore";
import { ImageGenSettingsPanel } from "../components/ImageGenSettingsPanel";
import { UsageHistory } from "../components/UsageHistory";
import { StagePanel } from "../components/StagePanel";
import { UnlockRow } from "../components/UnlockRow";
import {
  CameraIcon,
  CopyIcon,
  EditIcon,
  FlagIcon,
  ImageIcon,
  KeyIcon,
  ReceiptIcon,
  MenuIcon,
  PaletteIcon,
  ProviderIcon,
  RefreshIcon,
  SettingsIcon,
  TrashIcon,
  UploadIcon,
} from "../components/Icons";
import styles from "./SubPage.module.css";
import libStyles from "./LibraryPage.module.css";

type SettingsTab = "theme" | "text_api" | "image_api" | "usage" | "unlock" | "server";
const SETTINGS_TABS: SettingsTab[] = ["theme", "text_api", "image_api", "usage", "unlock", "server"];

interface ServerLogEntry {
  id: number;
  time: string;
  level: "info" | "warn" | "error";
  source: string;
  message: string;
  details?: string;
}

interface LogsResponse {
  logs: ServerLogEntry[];
  serverInfo: {
    nodeVersion: string;
    platform: string;
    uptimeSec: number;
    port: number;
  };
}

interface SecurityStatusResponse {
  masterKeyMode: "env" | "dpapi" | "file";
  encryptionAlgorithm: string;
  encryptedChatKeysCount: number;
  encryptedImageKeysCount: number;
  authEnabled: boolean;
  activeSessionCount: number;
  bindHost: string;
  isLocalOnly: boolean;
  lanAccessActive?: boolean;
  secretScrubbing: boolean;
  hostOriginGuard: boolean;
  baseUrlKeyReset: boolean;
  sessionTokenHashed: boolean;
}

interface LanStatusResponse {
  enabled: boolean;
  active: boolean;
  available: boolean;
  bindHost: string;
  port: number;
  authEnabled: boolean;
  addresses: Array<{ ip: string; url: string; listening: boolean }>;
  errors: string[];
}

export function SettingsPage() {
  const {
    settings,
    updateSettings,
    characters,
    connections,
    models,
    refreshModels,
    setOnboardingOpen,
    authEnabled,
    checkAuth,
    setMobileMenuOpen,
    toast,
    askConfirm,
    regexRules,
    settingsTab,
  } = useSpoonStore();

  const [tab, setTab] = useState<SettingsTab>(() =>
    SETTINGS_TABS.includes(settingsTab as SettingsTab) ? (settingsTab as SettingsTab) : "theme"
  );
  // Another page asked for a tab ("설정 › 사용 내역" links): open it, then forget the request.
  useEffect(() => {
    if (!settingsTab) return;
    if (SETTINGS_TABS.includes(settingsTab as SettingsTab)) setTab(settingsTab as SettingsTab);
    useSpoonStore.setState({ settingsTab: null });
  }, [settingsTab]);
  const activeRegexCount = regexRules.filter((r) => r.enabled).length;
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const bannerFileRef = useRef<HTMLInputElement>(null);
  const [loginOn, setLoginOn] = useState(authEnabled);
  const [loginUser, setLoginUser] = useState("admin");
  const [loginPass, setLoginPass] = useState("");

  // Server Logs & Security status state
  const [logData, setLogData] = useState<LogsResponse | null>(null);
  const [secStatus, setSecStatus] = useState<SecurityStatusResponse | null>(null);
  const [lanStatus, setLanStatus] = useState<LanStatusResponse | null>(null);
  const [lanSaving, setLanSaving] = useState(false);
  const [renamingConnId, setRenamingConnId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const saveConnectionName = async (connId: string) => {
    const name = renameDraft.trim();
    if (!name) {
      toast("이름을 한 글자 이상 적어 주세요.");
      return;
    }
    try {
      await api(`/api/connections/${connId}`, { method: "PATCH", body: JSON.stringify({ name }) });
      await refreshModels();
      setRenamingConnId(null);
      toast("연결 이름을 바꿨어요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "이름을 바꾸지 못했어요");
    }
  };
  const [logFilter, setLogFilter] = useState<"all" | "warn" | "error">("all");
  const [loadingLogs, setLoadingLogs] = useState(false);

  const toggleLanAccess = async (enabled: boolean) => {
    setLanSaving(true);
    try {
      const next = await api<LanStatusResponse>("/api/network/lan", {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      });
      setLanStatus(next);
      if (enabled && next.active) toast("같은 와이파이 접속을 열었어요! 휴대폰에서 아래 주소를 열어 보세요.");
      else if (!enabled) toast("같은 와이파이 접속을 닫았어요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "같은 와이파이 접속 설정 실패");
    } finally {
      setLanSaving(false);
    }
  };

  const loadLogs = async () => {
    setLoadingLogs(true);
    try {
      const [logsRes, secRes, lanRes] = await Promise.all([
        api<LogsResponse>("/api/logs"),
        api<SecurityStatusResponse>("/api/security/status"),
        api<LanStatusResponse>("/api/network/lan"),
      ]);
      setLogData(logsRes);
      setSecStatus(secRes);
      setLanStatus(lanRes);
    } catch (e) {
      toast(e instanceof Error ? e.message : "서버 정보 불러오기 실패");
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    if (tab === "server") void loadLogs();
  }, [tab]);

  const filteredLogs = (logData?.logs ?? []).filter((entry) => {
    if (logFilter === "error") return entry.level === "error";
    if (logFilter === "warn") return entry.level === "error" || entry.level === "warn";
    return true;
  });

  const copyLogsText = async (onlyErrors: boolean) => {
    const items = (logData?.logs ?? []).filter((e) => (onlyErrors ? e.level === "error" || e.level === "warn" : true));
    const info = logData?.serverInfo;
    const header = `[Spoon Launcher 서버 로그] Node ${info?.nodeVersion ?? "-"} · ${info?.platform ?? "-"} · port ${info?.port ?? 4910} · uptime ${info?.uptimeSec ?? 0}s`;
    const body =
      items.length === 0
        ? "(기록된 로그 없음)"
        : items
            .map(
              (l) =>
                `[${new Date(l.time).toLocaleTimeString("ko-KR")}] [${l.level.toUpperCase()}] [${l.source}] ${l.message}${l.details ? `\n  ${l.details}` : ""}`
            )
            .join("\n");
    if (!(await copyText(`${header}\n\n${body}`))) {
      toast("복사하지 못했어요");
      return;
    }
    toast(onlyErrors ? "오류·경고 로그를 클립보드에 복사했어요!" : "전체 서버 로그를 클립보드에 복사했어요!");
  };

  return (
    <div className={libStyles.page}>
      <div className={libStyles.topWrap}>
        <header className={libStyles.header}>
          <div className={libStyles.headerLeft}>
            <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)}>
              <MenuIcon size={18} />
            </button>
            <SettingsIcon size={18} />
            <h1>설정</h1>
          </div>
        </header>

        <nav className={libStyles.tabBar}>
          <button
            className={`${libStyles.tabBtn} ${tab === "theme" ? libStyles.tabActive : ""}`}
            onClick={() => setTab("theme")}
          >
            <PaletteIcon size={14} />
            <span>화면 · 테마</span>
          </button>
          <button
            className={`${libStyles.tabBtn} ${tab === "text_api" ? libStyles.tabActive : ""}`}
            onClick={() => setTab("text_api")}
          >
            <KeyIcon size={14} />
            <span>텍스트 API</span>
            <span className={libStyles.tabCount}>{connections.length}</span>
          </button>
          <button
            className={`${libStyles.tabBtn} ${tab === "image_api" ? libStyles.tabActive : ""}`}
            onClick={() => setTab("image_api")}
          >
            <CameraIcon size={14} />
            <span>이미지 생성</span>
          </button>
          <button
            className={`${libStyles.tabBtn} ${tab === "usage" ? libStyles.tabActive : ""}`}
            onClick={() => setTab("usage")}
          >
            <ReceiptIcon size={14} />
            <span>사용 내역</span>
          </button>
          <button
            className={`${libStyles.tabBtn} ${tab === "unlock" ? libStyles.tabActive : ""}`}
            onClick={() => setTab("unlock")}
          >
            <FlagIcon size={14} />
            <span>단계</span>
          </button>
          <button
            className={`${libStyles.tabBtn} ${tab === "server" ? libStyles.tabActive : ""}`}
            onClick={() => setTab("server")}
          >
            <SettingsIcon size={14} />
            <span>서버 · 보안</span>
          </button>
        </nav>
      </div>

      <div className={styles.scroll}>
        <div className={styles.inner} style={{ maxWidth: 960 }}>
          {/* TAB 1: 화면 · 테마 */}
          {tab === "theme" && (
            <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <div className={styles.label}>기본 테마</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {(["white", "paper", "dark"] as const).map((t) => (
                    <button
                      key={t}
                      className={`btn btn-sm ${settings.theme === t ? "btn-primary" : "btn-surface"}`}
                      onClick={() => void updateSettings({ theme: t })}
                    >
                      {t === "white" ? "퓨어 화이트" : t === "paper" ? "웜 페이퍼" : "소프트 다크"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className={styles.label}>포인트 컬러</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {([
                    ["coral", "코랄", "#f0567d"],
                    ["blue", "블루", "#2f7cf6"],
                    ["mint", "민트", "#10b981"],
                    ["mono", "흑백", "linear-gradient(135deg, #222226 50%, #e6e6ea 50%)"],
                  ] as const).map(([id, label, color]) => (
                    <button
                      key={id}
                      className={`btn btn-sm ${settings.accent === id ? "btn-soft" : "btn-surface"}`}
                      onClick={() => void updateSettings({ accent: id })}
                    >
                      <span style={{ width: 10, height: 10, borderRadius: 99, background: color, display: "inline-block" }} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.twoCol}>
                <div>
                  <div className={styles.label}>기본 글자 크기</div>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "5px 8px",
                      borderRadius: 11,
                      background: "var(--sp-surface)",
                      border: "1px solid var(--sp-border)",
                    }}
                  >
                    <button
                      className="btn btn-surface btn-sm"
                      style={{ width: 28, height: 28, padding: 0 }}
                      onClick={() => void updateSettings({ fontSize: Math.max(13, settings.fontSize - 1) })}
                    >
                      −
                    </button>
                    <strong style={{ minWidth: 46, textAlign: "center", fontSize: 13 }}>{settings.fontSize} px</strong>
                    <button
                      className="btn btn-surface btn-sm"
                      style={{ width: 28, height: 28, padding: 0 }}
                      onClick={() => void updateSettings({ fontSize: Math.min(20, settings.fontSize + 1) })}
                    >
                      +
                    </button>
                  </div>
                </div>
                <div>
                  <label className={styles.label}>원화 환율 (1 USD = ₩{settings.exchangeRateKrw})</label>
                  <input
                    className="input"
                    type="number"
                    value={settings.exchangeRateKrw}
                    onChange={(e) => void updateSettings({ exchangeRateKrw: Number(e.target.value) || 1400 })}
                  />
                </div>
              </div>

              {/* Home Banner Customization */}
              <div style={{ borderTop: "1px solid var(--sp-border)", paddingTop: 18, display: "flex", flexDirection: "column", gap: 14 }}>
                <div>
                  <div className={styles.label} style={{ marginBottom: 4 }}>홈 화면 상단 배너</div>
                  <p className={styles.mutedText} style={{ fontSize: 12, margin: "0 0 10px" }}>
                    초기 세팅이 끝났다면 안내 배너 대신 좋아하는 캐릭터 삽화를 걸어두거나 배너를 숨길 수 있어요. (삽화 배너는 링크 이동 없이 감상용으로 표시됩니다)
                  </p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {([
                      ["guide", "안내 배너 (기본)"],
                      ["custom", "캐릭터 삽화 걸기"],
                      ["hidden", "배너 숨기기"],
                    ] as const).map(([modeId, label]) => (
                      <button
                        key={modeId}
                        className={`btn btn-sm ${settings.homeBannerMode === modeId ? "btn-primary" : "btn-surface"}`}
                        onClick={() => void updateSettings({ homeBannerMode: modeId })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {settings.homeBannerMode === "custom" && (
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 14,
                      background: "var(--sp-surface)",
                      border: "1px solid var(--sp-border)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 14,
                    }}
                  >
                    {/* Live Preview */}
                    <div>
                      <div className={styles.rowBetween} style={{ marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--sp-text-2)" }}>미리보기</span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <input
                            ref={bannerFileRef}
                            type="file"
                            accept="image/*"
                            style={{ display: "none" }}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              setUploadingBanner(true);
                              try {
                                const fd = new FormData();
                                fd.append("file", file);
                                const res = await api<{ url: string }>("/api/assets", { method: "POST", body: fd });
                                await updateSettings({ homeBannerImageUrl: res.url, homeBannerMode: "custom" });
                                toast("홈 배너 삽화를 적용했어요!");
                              } catch (err) {
                                toast(err instanceof Error ? err.message : "이미지 업로드 실패");
                              } finally {
                                setUploadingBanner(false);
                              }
                            }}
                          />
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={uploadingBanner}
                            onClick={() => bannerFileRef.current?.click()}
                          >
                            <UploadIcon size={13} />
                            <span>{uploadingBanner ? "업로드 중..." : "삽화 이미지 올리기"}</span>
                          </button>
                          {settings.homeBannerImageUrl && (
                            <button
                              className="btn btn-surface btn-sm"
                              onClick={() => void updateSettings({ homeBannerImageUrl: null })}
                            >
                              <TrashIcon size={13} />
                              <span>이미지 비우기</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {settings.homeBannerImageUrl ? (
                        <div
                          style={{
                            position: "relative",
                            width: "100%",
                            height:
                              settings.homeBannerHeight === "compact"
                                ? 140
                                : settings.homeBannerHeight === "tall"
                                  ? 250
                                  : 195,
                            borderRadius: 16,
                            overflow: "hidden",
                            border: "1px solid var(--sp-border)",
                            background: "var(--sp-bg)",
                          }}
                        >
                          <img
                            src={settings.homeBannerImageUrl}
                            alt="홈 배너 미리보기"
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                              objectPosition: `center ${settings.homeBannerFocusY}%`,
                              display: "block",
                            }}
                          />
                          {settings.homeBannerCaption.trim() && (
                            <div
                              style={{
                                position: "absolute",
                                inset: "auto 0 0 0",
                                padding: "26px 18px 14px",
                                background: "linear-gradient(to top, rgba(0,0,0,0.62), transparent)",
                                color: "#ffffff",
                                fontSize: 15,
                                fontWeight: 700,
                                letterSpacing: "-0.01em",
                                textShadow: "0 1px 8px rgba(0,0,0,0.35)",
                              }}
                            >
                              {settings.homeBannerCaption}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div
                          onClick={() => bannerFileRef.current?.click()}
                          style={{
                            height: 130,
                            borderRadius: 14,
                            border: "2px dashed var(--sp-border-strong)",
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            padding: "14px 20px",
                            textAlign: "center",
                            lineHeight: 1.5,
                            wordBreak: "keep-all",
                            cursor: "pointer",
                            color: "var(--sp-text-muted)",
                            fontSize: 12.5,
                            background: "var(--sp-bg)",
                          }}
                        >
                          <UploadIcon size={20} />
                          <span>클릭해서 캐릭터 삽화(PNG · JPG · WEBP)를 올려주세요</span>
                        </div>
                      )}
                    </div>

                    {/* Quick Pick from existing characters */}
                    {characters.some((c) => Boolean(c.avatarUrl)) && (
                      <div>
                        <div className={styles.label} style={{ fontSize: 12, marginBottom: 6 }}>
                          보관함 캐릭터 이미지에서 바로 고르기
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {characters
                            .filter((c) => Boolean(c.avatarUrl))
                            .slice(0, 12)
                            .map((c) => {
                              const active = settings.homeBannerImageUrl === c.avatarUrl;
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => void updateSettings({ homeBannerImageUrl: c.avatarUrl })}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 7,
                                    padding: "4px 10px 4px 4px",
                                    borderRadius: 999,
                                    background: active ? "var(--sp-accent-soft)" : "var(--sp-bg)",
                                    border: `1px solid ${active ? "var(--sp-accent)" : "var(--sp-border)"}`,
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: "var(--sp-text)",
                                  }}
                                >
                                  <img
                                    src={c.avatarUrl!}
                                    alt={c.name}
                                    style={{ width: 24, height: 24, borderRadius: 999, objectFit: "cover" }}
                                  />
                                  <span>{c.name}</span>
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}

                    {/* Height & Focus controls */}
                    <div className={styles.twoCol}>
                      <div>
                        <div className={styles.label} style={{ fontSize: 12 }}>배너 높이</div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {([
                            ["compact", "컴팩트"],
                            ["normal", "기본"],
                            ["tall", "와이드"],
                          ] as const).map(([hId, hLabel]) => (
                            <button
                              key={hId}
                              className={`btn btn-sm ${settings.homeBannerHeight === hId ? "btn-soft" : "btn-surface"}`}
                              onClick={() => void updateSettings({ homeBannerHeight: hId })}
                            >
                              {hLabel}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className={styles.rowBetween} style={{ marginBottom: 4 }}>
                          <span className={styles.label} style={{ fontSize: 12, marginBottom: 0 }}>
                            세로 초점 위치 (얼굴 맞추기)
                          </span>
                          <span style={{ fontSize: 11.5, color: "var(--sp-accent)", fontWeight: 700 }}>
                            {settings.homeBannerFocusY}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={settings.homeBannerFocusY}
                          onChange={(e) => void updateSettings({ homeBannerFocusY: Number(e.target.value) })}
                          style={{ width: "100%" }}
                        />
                        <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                          {([
                            [20, "상단(얼굴)"],
                            [50, "중앙"],
                            [80, "하단"],
                          ] as const).map(([pos, label]) => (
                            <button
                              key={pos}
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: "2px 7px", fontSize: 11 }}
                              onClick={() => void updateSettings({ homeBannerFocusY: pos })}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className={styles.label} style={{ fontSize: 12 }}>
                        배너 한 줄 문구 (선택 · 비워두면 순수 삽화만 표시)
                      </label>
                      <input
                        className="input"
                        value={settings.homeBannerCaption}
                        maxLength={120}
                        onChange={(e) => void updateSettings({ homeBannerCaption: e.target.value })}
                        placeholder="예: 오늘도 좋은 이야기 한 스푼"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: 텍스트 API */}
          {tab === "text_api" && (
            <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
              <div className={styles.rowBetween}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <KeyIcon size={17} />
                  <strong style={{ fontSize: 15 }}>연결된 채팅 · 기억 API ({connections.length})</strong>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => setOnboardingOpen(true)}>
                  + 새 API 연결
                </button>
              </div>

              {connections.map((conn) => {
                const firstModel = models.find((m) => m.connectionId === conn.id);
                const iconProvider = firstModel ? inferIconProvider(firstModel.modelId, conn.provider) : conn.provider;
                return (
                  <div
                    key={conn.id}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: "var(--sp-surface)",
                      border: "1px solid var(--sp-border)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 10,
                    }}
                  >
                    {/* On narrow screens the buttons drop to their own line instead of squeezing the name. */}
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: "1 1 180px" }}>
                      <ProviderIcon provider={iconProvider} size={22} />
                      {renamingConnId === conn.id ? (
                        <form
                          style={{ display: "flex", gap: 6, alignItems: "center", flex: 1, minWidth: 0 }}
                          onSubmit={(e) => {
                            e.preventDefault();
                            void saveConnectionName(conn.id);
                          }}
                        >
                          <input
                            className="input"
                            style={{ padding: "6px 9px", fontSize: 13, minWidth: 0, flex: 1 }}
                            value={renameDraft}
                            maxLength={100}
                            autoFocus
                            aria-label="연결 이름"
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setRenamingConnId(null);
                            }}
                          />
                          <button type="submit" className="btn btn-primary btn-sm">
                            저장
                          </button>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRenamingConnId(null)}>
                            취소
                          </button>
                        </form>
                      ) : (
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ fontSize: 13.5, overflowWrap: "anywhere" }}>{conn.name}</strong>
                          <div className={styles.mutedText} style={{ overflowWrap: "anywhere" }}>
                            {connectionDetail(conn)}
                          </div>
                        </div>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0, marginLeft: "auto" }}>
                      {conn.provider !== "demo" && renamingConnId !== conn.id && (
                        <>
                          <button
                            className="btn btn-surface btn-icon"
                            title="연결 이름 바꾸기"
                            aria-label={`${conn.name} 이름 바꾸기`}
                            onClick={() => {
                              setRenamingConnId(conn.id);
                              setRenameDraft(conn.name);
                            }}
                          >
                            <EditIcon size={14} />
                          </button>
                          <button
                            className="btn btn-surface btn-sm"
                            onClick={async () => {
                              const r = await api<{ added: number }>(`/api/connections/${conn.id}/sync-models`, {
                                method: "POST",
                              });
                              await refreshModels();
                              toast(`새 모델 ${r.added}개를 불러왔어요!`);
                            }}
                          >
                            <RefreshIcon size={13} />
                            <span>모델 동기화</span>
                          </button>
                          <button
                            className="btn btn-danger btn-icon"
                            onClick={async () => {
                              const ok = await askConfirm({
                                title: "API 연결 삭제",
                                message: `"${conn.name}" API 연결을 삭제할까요?`,
                                confirmText: "삭제",
                                danger: true,
                              });
                              if (!ok) return;
                              await api(`/api/connections/${conn.id}`, { method: "DELETE" });
                              await refreshModels();
                              toast("연결을 삭제했어요.");
                            }}
                          >
                            <TrashIcon size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              <div className={styles.mutedText}>
                등록된 텍스트 모델 총 {models.length}개 · 채팅 입력창 하단 모델 버튼에서 언제든 바꿀 수 있어요.
              </div>
            </div>
          )}

          {/* TAB 3: 이미지 생성 (PixAI · NovelAI · NanoGPT) */}
          {tab === "image_api" && (
            <>
              <div className="card" style={{ padding: 16 }}>
                <UnlockRow
                  icon={<ImageIcon size={18} />}
                  title="자동 삽화"
                  description="롤플 방에서 AI 답장이 올 때마다 그 장면을 자동으로 그려서 답장 바로 아래에 붙여요. 따로 '장면 그리기'를 누를 필요가 없어요."
                  note="그릴 때마다 아래에서 고른 이미지 API 사용료가 들어요. 그리다 실패하면 화면에 이유를 알려 드려요. 톡방에서는 그리지 않아요."
                  checked={settings.autoIllustration}
                  onChange={(on) => {
                    void updateSettings({ autoIllustration: on });
                    toast(on ? "자동 삽화를 켰어요. 롤플 방의 다음 답장부터 그려요!" : "자동 삽화를 껐어요.");
                  }}
                />
              </div>
              <ImageGenSettingsPanel />
            </>
          )}

          {/* TAB: 사용 내역 — recent AI calls only, no running totals */}
          {tab === "usage" && <UsageHistory />}

          {/* TAB: 단계 — 1 정량제처럼 · 2 종량제처럼 · 3 프론트엔드 맛보기 */}
          {tab === "unlock" && <StagePanel activeRegexCount={activeRegexCount} />}

          {/* TAB 4: 서버 · 보안 */}
          {tab === "server" && (
            <>
              <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
                <div className={styles.rowBetween} style={{ flexWrap: "wrap" }}>
                  <div>
                    <strong style={{ fontSize: 15 }}>서버 로그 · 오류 진단</strong>
                    <div className={styles.mutedText} style={{ marginTop: 2 }}>
                      오류가 생겼을 때 원인을 바로 확인하고, 복사해서 AI에게 그대로 붙여넣어 물어볼 수 있어요.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="btn btn-surface btn-sm" disabled={loadingLogs} onClick={() => void loadLogs()}>
                      <RefreshIcon size={13} />
                      <span>새로고침</span>
                    </button>
                    <button className="btn btn-soft btn-sm" onClick={() => copyLogsText(true)}>
                      <CopyIcon size={13} />
                      <span>오류만 복사</span>
                    </button>
                    <button className="btn btn-surface btn-sm" onClick={() => copyLogsText(false)}>
                      <CopyIcon size={13} />
                      <span>전체 복사</span>
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={async () => {
                        await api("/api/logs", { method: "DELETE" });
                        await loadLogs();
                        toast("서버 로그를 비웠어요.");
                      }}
                    >
                      비우기
                    </button>
                  </div>
                </div>

                <div className={styles.rowBetween} style={{ flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 6 }}>
                    {([
                      ["all", `전체 (${logData?.logs.length ?? 0})`],
                      ["warn", `경고·오류 (${(logData?.logs ?? []).filter((l) => l.level !== "info").length})`],
                      ["error", `오류만 (${(logData?.logs ?? []).filter((l) => l.level === "error").length})`],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        className={`btn btn-sm ${logFilter === id ? "btn-primary" : "btn-surface"}`}
                        onClick={() => setLogFilter(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {logData?.serverInfo && (
                    <span className="badge" style={{ fontFamily: "monospace" }}>
                      Node {logData.serverInfo.nodeVersion} · :{logData.serverInfo.port} · 가동{" "}
                      {Math.floor(logData.serverInfo.uptimeSec / 60)}분
                    </span>
                  )}
                </div>

                <div
                  style={{
                    maxHeight: 320,
                    overflowY: "auto",
                    padding: 12,
                    borderRadius: 12,
                    background: "var(--sp-surface)",
                    border: "1px solid var(--sp-border)",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                    fontSize: 11.5,
                    lineHeight: 1.55,
                    display: "flex",
                    flexDirection: "column",
                    gap: 7,
                  }}
                >
                  {filteredLogs.length === 0 ? (
                    <div style={{ color: "var(--sp-text-muted)", textAlign: "center", padding: "18px 8px" }}>
                      표시할 로그가 없어요. (현재 정상 작동 중!)
                    </div>
                  ) : (
                    filteredLogs.map((entry) => {
                      const badgeStyle =
                        entry.level === "error"
                          ? { background: "rgba(239,68,68,0.14)", color: "#ef4444" }
                          : entry.level === "warn"
                            ? { background: "rgba(245,158,11,0.15)", color: "#d97706" }
                            : { background: "var(--sp-accent-soft)", color: "var(--sp-accent)" };
                      return (
                        <div key={entry.id} style={{ paddingBottom: 6, borderBottom: "1px solid var(--sp-border)" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span style={{ color: "var(--sp-text-muted)" }}>
                              {new Date(entry.time).toLocaleTimeString("ko-KR")}
                            </span>
                            <span
                              style={{
                                ...badgeStyle,
                                padding: "1px 6px",
                                borderRadius: 5,
                                fontSize: 10,
                                fontWeight: 700,
                                textTransform: "uppercase",
                              }}
                            >
                              {entry.level}
                            </span>
                            <span style={{ color: "var(--sp-text-muted)" }}>[{entry.source}]</span>
                            <span style={{ color: "var(--sp-text)", fontWeight: 600 }}>{entry.message}</span>
                          </div>
                          {entry.details && (
                            <pre
                              style={{
                                margin: "4px 0 0",
                                padding: "6px 8px",
                                borderRadius: 7,
                                background: "var(--sp-card)",
                                color: "var(--sp-text-2)",
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                                fontSize: 11,
                              }}
                            >
                              {entry.details}
                            </pre>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
                <div className={styles.rowBetween}>
                  <div>
                    <strong style={{ fontSize: 15 }}>API 키 보안 상태 점검</strong>
                    <p className={styles.mutedText} style={{ marginTop: 3 }}>
                      등록된 모든 API 키는 서버 전용 금고에 암호화 저장되며 브라우저로 원본이 절대 전송되지 않습니다.
                    </p>
                  </div>
                  <span className="badge badge-accent">
                    암호화 키 {secStatus ? secStatus.encryptedChatKeysCount + secStatus.encryptedImageKeysCount : 0}개 보호 중
                  </span>
                </div>

                {secStatus && (
                  <div className={styles.twoCol} style={{ gap: 10 }}>
                    {[
                      {
                        label: "마스터 키 보호",
                        val:
                          secStatus.masterKeyMode === "dpapi"
                            ? "Windows DPAPI (현재 PC·계정 전용)"
                            : secStatus.masterKeyMode === "env"
                              ? "환경변수 분리 (SPOON_MASTER_KEY)"
                              : "로컬 키 파일 (0600 권한)",
                        ok: true,
                      },
                      {
                        label: "DB 암호화 & 세션 해시",
                        val: `${secStatus.encryptionAlgorithm} · 세션 SHA-256`,
                        ok: secStatus.sessionTokenHashed,
                      },
                      {
                        label: "네트워크 바인딩",
                        val: !secStatus.isLocalOnly
                          ? `외부 허용 (${secStatus.bindHost})`
                          : secStatus.lanAccessActive
                            ? "내 PC + 같은 와이파이 (로그인 필수)"
                            : `내 PC 전용 (${secStatus.bindHost})`,
                        ok: secStatus.isLocalOnly || secStatus.authEnabled,
                      },
                      {
                        label: "공격 방어 & 로그 검열",
                        val: "Host/CSRF/터널 차단 · Base URL 키 초기화 · 로그 마스킹",
                        ok: secStatus.hostOriginGuard && secStatus.secretScrubbing,
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        style={{
                          padding: "10px 12px",
                          borderRadius: 12,
                          background: "var(--sp-surface)",
                          border: "1px solid var(--sp-border)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                        }}
                      >
                        <div className={styles.rowBetween}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--sp-text-muted)" }}>
                            {row.label}
                          </span>
                          <span
                            className="badge"
                            style={
                              row.ok
                                ? { background: "rgba(16,185,129,0.14)", color: "#10b981" }
                                : { background: "rgba(245,158,11,0.16)", color: "#d97706" }
                            }
                          >
                            {row.ok ? "안전" : "잠금 권장"}
                          </span>
                        </div>
                        <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--sp-text)" }}>{row.val}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
                  <button
                    className="btn btn-surface btn-sm"
                    onClick={async () => {
                      const ok = await askConfirm({
                        title: "모든 기기 로그아웃",
                        message: "저장된 모든 로그인 세션을 즉시 만료할까요?",
                        confirmText: "전체 로그아웃",
                      });
                      if (!ok) return;
                      await api("/api/auth/logout-all", { method: "POST" });
                      await Promise.all([checkAuth(), loadLogs()]);
                      toast("모든 기기에서 로그아웃했어요.");
                    }}
                  >
                    모든 기기 로그아웃
                  </button>
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={async () => {
                      const ok = await askConfirm({
                        title: "모든 API 키 즉시 폐기",
                        message:
                          "저장된 모든 채팅·이미지 API 키를 DB에서 즉시 영구 삭제할까요?\n(캐릭터·채팅방·기억 데이터는 그대로 남고, API 키만 비워집니다.)",
                        confirmText: "모든 키 즉시 폐기",
                        danger: true,
                      });
                      if (!ok) return;
                      const res = await api<{ chatCleared: number; imageCleared: number }>("/api/security/wipe-keys", {
                        method: "POST",
                      });
                      await Promise.all([refreshModels(), loadLogs()]);
                      toast(`API 키 폐기 완료 (채팅 ${res.chatCleared}개 · 이미지 ${res.imageCleared}개)`);
                    }}
                  >
                    <TrashIcon size={13} />
                    <span>모든 API 키 즉시 폐기</span>
                  </button>
                </div>
              </div>

              <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
                <strong style={{ fontSize: 15 }}>간단 로그인 잠금 (외부/서버 공개 시 필수 권장)</strong>
                <p className={styles.mutedText}>
                  내 PC에서만 쓸 때는 꺼두고 바로 입장하세요. 휴대폰·다른 PC·터널·서버처럼 이 PC 밖에서 접속하려면 잠금을 먼저 켜야 해요. 잠금이 꺼져 있으면 외부 접속은 자동으로 막힙니다.
                </p>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <input type="checkbox" checked={loginOn} onChange={(e) => setLoginOn(e.target.checked)} />
                  <span>로그인 잠금 사용</span>
                </label>
                {loginOn && (
                  <div className={styles.twoCol}>
                    <input className="input" placeholder="아이디" value={loginUser} onChange={(e) => setLoginUser(e.target.value)} />
                    <input
                      className="input"
                      type="password"
                      placeholder="비밀번호 (8자 이상)"
                      value={loginPass}
                      onChange={(e) => setLoginPass(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <button
                    className="btn btn-surface btn-sm"
                    onClick={async () => {
                      try {
                        await api("/api/auth/config", {
                          method: "PUT",
                          body: JSON.stringify({ enabled: loginOn, username: loginUser, password: loginPass }),
                        });
                        setLoginPass("");
                        await checkAuth();
                        await loadLogs();
                        toast(loginOn ? "로그인 잠금을 켰어요!" : "로그인 잠금을 껐어요!");
                      } catch (e) {
                        toast(e instanceof Error ? e.message : "설정 저장 실패");
                      }
                    }}
                  >
                    잠금 설정 저장
                  </button>
                </div>
              </div>

              <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
                <div className={styles.rowBetween}>
                  <strong style={{ fontSize: 15 }}>같은 와이파이에서 접속 (휴대폰 · 태블릿)</strong>
                  {lanStatus?.active && <span className="badge badge-accent">열림</span>}
                </div>
                <p className={styles.mutedText}>
                  켜면 같은 와이파이에 연결된 휴대폰·태블릿·다른 PC의 브라우저에서 스푼 런처를 열 수 있어요. 이 PC가 켜져 있고 스푼 런처가 실행 중일 때만 접속돼요.
                </p>

                {lanStatus && !lanStatus.available ? (
                  <p className={styles.mutedText}>
                    지금은 서버가 {lanStatus.bindHost}로 열려 있어서 이 설정이 필요 없어요.
                  </p>
                ) : (
                  <>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 13,
                        cursor: authEnabled ? "pointer" : "not-allowed",
                        opacity: authEnabled ? 1 : 0.55,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(lanStatus?.enabled)}
                        disabled={!authEnabled || lanSaving || !lanStatus}
                        onChange={(e) => void toggleLanAccess(e.target.checked)}
                      />
                      <span>같은 와이파이에서 접속 허용</span>
                    </label>
                    {!authEnabled && (
                      <p className={styles.mutedText} style={{ color: "var(--sp-accent)" }}>
                        먼저 위의 '간단 로그인 잠금'을 켜 주세요. 비밀번호 없이 와이파이에 열어 두면 같은 와이파이의 누구나 API 키를 쓸 수 있어요.
                      </p>
                    )}

                    {lanStatus?.active && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700 }}>휴대폰 브라우저 주소창에 이 주소를 입력하세요</span>
                        {lanStatus.addresses
                          .filter((a) => a.listening)
                          .map((a) => (
                            <div
                              key={a.ip}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                                padding: "10px 12px",
                                borderRadius: 12,
                                background: "var(--sp-surface)",
                                border: "1px solid var(--sp-border)",
                              }}
                            >
                              <code style={{ fontSize: 15, fontWeight: 700 }}>{a.url}</code>
                              <button
                                className="btn btn-surface btn-sm"
                                onClick={async () => {
                                  toast((await copyText(a.url)) ? "주소를 복사했어요" : "복사하지 못했어요");
                                }}
                              >
                                <CopyIcon size={12} />
                                <span>복사</span>
                              </button>
                            </div>
                          ))}
                        {lanStatus.addresses.filter((a) => a.listening).length > 1 && (
                          <p className={styles.mutedText}>
                            주소가 여러 개면 보통 192.168.로 시작하는 주소가 집 와이파이예요. 안 열리면 다른 주소를 시도해 보세요.
                          </p>
                        )}
                      </div>
                    )}

                    {lanStatus && lanStatus.errors.length > 0 && (
                      <div style={{ fontSize: 12.5, color: "#ef4444", display: "flex", flexDirection: "column", gap: 4 }}>
                        {lanStatus.errors.map((err) => (
                          <span key={err}>{err}</span>
                        ))}
                      </div>
                    )}

                    <ul className={styles.mutedText} style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
                      <li>처음 켤 때 Windows 방화벽 창이 뜨면 <strong>개인 네트워크</strong>만 허용해 주세요.</li>
                      <li>카페·학교·회사 같은 공용 와이파이에서는 꺼 두세요.</li>
                      <li>휴대폰에서 열면 로그인 화면이 나와요. 위에서 정한 아이디·비밀번호로 들어가면 돼요.</li>
                    </ul>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
