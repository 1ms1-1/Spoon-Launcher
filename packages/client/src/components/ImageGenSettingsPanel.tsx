import React, { useEffect, useState } from "react";
import { imageGenConfigSchema, type ImageGenPublicConfig, type ImageProviderKind, type NaiStyle, type PixaiLora } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import {
  CameraIcon,
  CheckIcon,
  CloseIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  TrashIcon,
} from "./Icons";
import styles from "../pages/SubPage.module.css";

interface PixaiMarketItem {
  id: string;
  modelVersionId: string;
  title: string;
  type: string;
  thumbnailUrl: string | null;
}

function extractPixaiId(raw: string): string {
  const m = raw.trim().match(/pixai\.art\/model\/[^/\s]+\/(\d{10,})/i);
  if (m) return m[1];
  const digits = raw.trim().match(/(\d{10,})/);
  return digits ? digits[1] : raw.trim();
}

const PIXAI_RATIOS = [
  ["2:3", "세로 2:3"],
  ["3:4", "세로 3:4"],
  ["1:1", "정사각 1:1"],
  ["9:16", "긴 세로 9:16"],
  ["3:2", "가로 3:2"],
  ["16:9", "와이드 16:9"],
] as const;

const NAI_PRESETS = [
  { label: "세로 (832×1216)", w: 832, h: 1216 },
  { label: "정사각 (1024×1024)", w: 1024, h: 1024 },
  { label: "가로 (1216×832)", w: 1216, h: 832 },
];

const NANOGPT_MODELS = ["flux-pro", "chroma", "hidream", "openai/gpt-image-1", "recraft-v3"];

type NovelaiConfig = ImageGenPublicConfig["novelai"];

/**
 * Fills in anything an older server or older saved settings left out (for example the NovelAI art style list),
 * so the panel never breaks on a missing field.
 */
function withDefaults(res: ImageGenPublicConfig): ImageGenPublicConfig {
  const parsed = imageGenConfigSchema.safeParse(res ?? {});
  const base = parsed.success ? parsed.data : res;
  return {
    ...base,
    novelai: {
      ...base.novelai,
      styles: Array.isArray(base.novelai?.styles) ? base.novelai.styles : [],
      activeStyleId: base.novelai?.activeStyleId ?? null,
    },
    keys: res?.keys ?? {
      pixai: { hasKey: false, preview: "" },
      novelai: { hasKey: false, preview: "" },
      nanogpt: { hasKey: false, preview: "" },
    },
  };
}

/** Saved NovelAI art styles: each keeps a main prompt + negative prompt you can switch between. */
function NaiStylePicker({
  novelai,
  onPersist,
}: {
  novelai: NovelaiConfig;
  onPersist: (next: NovelaiConfig, message: string) => Promise<void>;
}) {
  const { askConfirm } = useSpoonStore();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const active = novelai.styles.find((st) => st.id === novelai.activeStyleId) ?? null;
  const changed =
    active !== null && (active.prompt !== novelai.qualityPrefix || active.negativePrompt !== novelai.negativePrompt);

  const run = async (next: NovelaiConfig, message: string) => {
    setBusy(true);
    try {
      await onPersist(next, message);
    } finally {
      setBusy(false);
    }
  };

  const apply = (st: NaiStyle) =>
    run(
      { ...novelai, qualityPrefix: st.prompt, negativePrompt: st.negativePrompt, activeStyleId: st.id },
      `그림체 "${st.name}"(으)로 바꿨어요.`
    );

  const saveNew = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const st: NaiStyle = {
      id: `nai-style-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed.slice(0, 40),
      prompt: novelai.qualityPrefix,
      negativePrompt: novelai.negativePrompt,
    };
    await run({ ...novelai, styles: [...novelai.styles, st], activeStyleId: st.id }, `그림체 "${st.name}"을(를) 저장했어요.`);
    setNaming(false);
    setName("");
  };

  const overwrite = () => {
    if (!active) return;
    void run(
      {
        ...novelai,
        styles: novelai.styles.map((st) =>
          st.id === active.id ? { ...st, prompt: novelai.qualityPrefix, negativePrompt: novelai.negativePrompt } : st
        ),
      },
      `그림체 "${active.name}"에 지금 프롬프트를 덮어썼어요.`
    );
  };

  const remove = async (st: NaiStyle) => {
    const ok = await askConfirm({
      title: "그림체 삭제",
      message: `그림체 "${st.name}"을(를) 삭제할까요?\n지금 입력된 프롬프트는 그대로 남아요.`,
      confirmText: "삭제",
      danger: true,
    });
    if (!ok) return;
    await run(
      {
        ...novelai,
        styles: novelai.styles.filter((x) => x.id !== st.id),
        activeStyleId: novelai.activeStyleId === st.id ? null : novelai.activeStyleId,
      },
      `그림체 "${st.name}"을(를) 삭제했어요.`
    );
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 14,
        borderRadius: 14,
        border: "1px solid var(--sp-border)",
        background: "var(--sp-bg)",
      }}
    >
      <div className={styles.rowBetween} style={{ gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: 13.5 }}>그림체</strong>
          <div className={styles.mutedText} style={{ fontSize: 11.5, marginTop: 2 }}>
            메인 프롬프트와 네거티브를 그림체로 저장해 두고, 눌러서 바로 바꿔 쓸 수 있어요.
          </div>
        </div>
        {!naming && (
          <button className="btn btn-surface btn-sm" disabled={busy} onClick={() => setNaming(true)}>
            <PlusIcon size={13} />
            <span>지금 프롬프트를 그림체로 저장</span>
          </button>
        )}
      </div>

      {naming && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            autoFocus
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void saveNew();
              if (e.key === "Escape") setNaming(false);
            }}
            placeholder="그림체 이름 (예: 수채화 동화풍)"
          />
          <button className="btn btn-primary btn-sm" disabled={busy || !name.trim()} onClick={() => void saveNew()}>
            저장
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setNaming(false)}>
            취소
          </button>
        </div>
      )}

      {novelai.styles.length === 0 ? (
        <div className={styles.mutedText} style={{ fontSize: 12 }}>
          아직 저장한 그림체가 없어요. 아래 메인 프롬프트를 원하는 화풍으로 적은 뒤 저장해 보세요.
        </div>
      ) : (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {novelai.styles.map((st) => {
            const isActive = st.id === novelai.activeStyleId;
            return (
              <span
                key={st.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  borderRadius: 999,
                  border: `1px solid ${isActive ? "var(--sp-accent)" : "var(--sp-border)"}`,
                  background: isActive ? "var(--sp-accent-soft)" : "var(--sp-surface)",
                  overflow: "hidden",
                }}
              >
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void apply(st)}
                  title={st.prompt || "(빈 메인 프롬프트)"}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    padding: "6px 4px 6px 12px",
                    fontSize: 12.5,
                    fontWeight: isActive ? 700 : 600,
                    color: isActive ? "var(--sp-accent)" : "var(--sp-text)",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                  }}
                >
                  {isActive && <CheckIcon size={12} />}
                  {st.name}
                </button>
                <button
                  type="button"
                  aria-label={`${st.name} 삭제`}
                  disabled={busy}
                  onClick={() => void remove(st)}
                  style={{
                    display: "inline-flex",
                    padding: "6px 9px 6px 5px",
                    background: "transparent",
                    border: "none",
                    color: "var(--sp-text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <CloseIcon size={11} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {changed && active && (
        <div
          className={styles.rowBetween}
          style={{ gap: 8, flexWrap: "wrap", fontSize: 12, color: "var(--sp-text-2)" }}
        >
          <span>
            그림체 <b>{active.name}</b>과(와) 지금 프롬프트가 달라요.
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-surface btn-sm" disabled={busy} onClick={overwrite}>
              이 그림체에 덮어쓰기
            </button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void apply(active)}>
              되돌리기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ImageGenSettingsPanel() {
  const { toast } = useSpoonStore();
  const [cfg, setCfg] = useState<ImageGenPublicConfig | null>(null);
  const [viewProvider, setViewProvider] = useState<ImageProviderKind>("pixai");
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<ImageProviderKind, string>>({
    pixai: "",
    novelai: "",
    nanogpt: "",
  });
  const [saving, setSaving] = useState(false);

  // PixAI market search
  const [searchQ, setSearchQ] = useState("");
  const [searchKind, setSearchKind] = useState<"model" | "lora">("model");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<PixaiMarketItem[]>([]);

  // New LoRA manual input
  const [newLoraName, setNewLoraName] = useState("");
  const [newLoraId, setNewLoraId] = useState("");

  // Test generate
  const [testPrompt, setTestPrompt] = useState("1girl, silver hair, moonlit library, warm lantern glow");
  const [generating, setGenerating] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPromptUsed, setPreviewPromptUsed] = useState("");

  const loadConfig = async () => {
    const res = withDefaults(await api<ImageGenPublicConfig>("/api/image-gen/config"));
    setCfg(res);
    setViewProvider(res.activeProvider);
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  if (!cfg) {
    return (
      <div className="card" style={{ padding: 24, textAlign: "center", fontSize: 13, color: "var(--sp-text-muted)" }}>
        이미지 생성 설정을 불러오는 중...
      </div>
    );
  }

  const handleSave = async (overrideActive?: ImageProviderKind, clearKeyFor?: ImageProviderKind) => {
    setSaving(true);
    try {
      const apiKeys: Partial<Record<ImageProviderKind, string>> = {};
      if (clearKeyFor) {
        apiKeys[clearKeyFor] = "";
      } else {
        for (const p of ["pixai", "novelai", "nanogpt"] as const) {
          if (apiKeyDrafts[p].trim()) apiKeys[p] = apiKeyDrafts[p].trim();
        }
      }
      const nextCfg = {
        activeProvider: overrideActive ?? cfg.activeProvider,
        autoTranslatePrompt: cfg.autoTranslatePrompt,
        pixai: {
          ...cfg.pixai,
          modelVersionId: extractPixaiId(cfg.pixai.modelVersionId),
          loras: cfg.pixai.loras.map((l) => ({ ...l, modelVersionId: extractPixaiId(l.modelVersionId) })),
        },
        novelai: cfg.novelai,
        nanogpt: cfg.nanogpt,
      };
      const updated = await api<ImageGenPublicConfig>("/api/image-gen/config", {
        method: "PUT",
        body: JSON.stringify({ config: nextCfg, apiKeys }),
      });
      setCfg(withDefaults(updated));
      setApiKeyDrafts({ pixai: "", novelai: "", nanogpt: "" });
      toast(clearKeyFor ? "저장된 API 키를 삭제했어요." : "이미지 생성 설정을 저장했어요!");
    } catch (e) {
      toast(e instanceof Error ? e.message : "설정 저장 실패");
    } finally {
      setSaving(false);
    }
  };

  /** Saves just the NovelAI block right away (art style picks shouldn't wait for the save button). */
  const persistNovelai = async (next: NovelaiConfig, message: string) => {
    try {
      const updated = await api<ImageGenPublicConfig>("/api/image-gen/config", {
        method: "PUT",
        body: JSON.stringify({ config: { novelai: next } }),
      });
      const safe = withDefaults(updated);
      setCfg((prev) => (prev ? { ...prev, novelai: safe.novelai } : safe));
      toast(message);
    } catch (e) {
      toast(e instanceof Error ? e.message : "그림체 저장 실패");
    }
  };

  const handlePixaiSearch = async () => {
    setSearching(true);
    try {
      const res = await api<PixaiMarketItem[]>(
        `/api/image-gen/pixai/search?q=${encodeURIComponent(searchQ)}&type=${searchKind}`
      );
      setSearchResults(res);
      if (res.length === 0) toast("검색 결과가 없어요. 다른 키워드로 찾아보세요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "PixAI 모델 검색 실패");
    } finally {
      setSearching(false);
    }
  };

  const addPixaiLora = (name: string, rawId: string) => {
    const vid = extractPixaiId(rawId);
    if (!vid) return;
    const item: PixaiLora = {
      id: `lora-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || `LoRA ${vid.slice(-6)}`,
      modelVersionId: vid,
      weight: 0.8,
      enabled: true,
    };
    setCfg((prev) =>
      prev ? { ...prev, pixai: { ...prev.pixai, loras: [...prev.pixai.loras, item] } } : prev
    );
    setNewLoraName("");
    setNewLoraId("");
    toast(`LoRA "${item.name}"을(를) 추가했어요! (상단 저장하기를 눌러 확정하세요)`);
  };

  const handleTestGenerate = async () => {
    if (!testPrompt.trim()) return;
    setGenerating(true);
    try {
      const res = await api<{ url: string; promptUsed: string; provider: string }>("/api/image-gen/generate", {
        method: "POST",
        body: JSON.stringify({ prompt: testPrompt, provider: viewProvider }),
      });
      setPreviewUrl(res.url);
      setPreviewPromptUsed(res.promptUsed);
      toast(`${viewProvider.toUpperCase()} 테스트 삽화를 생성했어요!`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "테스트 생성 실패");
    } finally {
      setGenerating(false);
    }
  };

  const providersMeta: Array<{ id: ImageProviderKind; name: string; sub: string }> = [
    { id: "pixai", name: "PixAI", sub: "체크포인트 · 멀티 LoRA · 마켓 검색" },
    { id: "novelai", name: "NovelAI", sub: "NAI Diffusion V5 / V4.5 / V4 · 그림체 저장" },
    { id: "nanogpt", name: "NanoGPT", sub: "Flux · Chroma · HiDream · GPT-Image" },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Provider Selector Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
        {providersMeta.map((p) => {
          const isViewing = viewProvider === p.id;
          const isActive = cfg.activeProvider === p.id;
          const hasKey = cfg.keys[p.id].hasKey;
          return (
            <button
              key={p.id}
              onClick={() => setViewProvider(p.id)}
              className="card"
              style={{
                padding: "14px 16px",
                textAlign: "left",
                borderColor: isViewing ? "var(--sp-accent)" : undefined,
                background: isViewing ? "var(--sp-accent-soft)" : undefined,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div className={styles.rowBetween}>
                <strong style={{ fontSize: 14.5, color: isViewing ? "var(--sp-accent)" : "var(--sp-text)" }}>
                  {p.name}
                </strong>
                <div style={{ display: "flex", gap: 4 }}>
                  {isActive && <span className="badge badge-accent">기본</span>}
                  <span
                    className="badge"
                    style={hasKey ? { color: "#10b981", background: "rgba(16,185,129,0.14)" } : undefined}
                  >
                    {hasKey ? "연결됨" : "미연결"}
                  </span>
                </div>
              </div>
              <span className={styles.mutedText} style={{ fontSize: 11.5 }}>
                {p.sub}
              </span>
            </button>
          );
        })}
      </div>

      {/* Main Provider Config Card */}
      <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
        <div className={styles.rowBetween} style={{ flexWrap: "wrap", paddingBottom: 12, borderBottom: "1px solid var(--sp-border)" }}>
          <div>
            <strong style={{ fontSize: 15.5 }}>
              {viewProvider === "pixai" ? "PixAI" : viewProvider === "novelai" ? "NovelAI" : "NanoGPT"} 연결 설정
            </strong>
            <div className={styles.mutedText} style={{ marginTop: 2 }}>
              API 키는 로컬 DB에 AES-256-GCM 암호화되어 안전하게 보관됩니다.
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {cfg.activeProvider !== viewProvider && (
              <button className="btn btn-soft btn-sm" disabled={saving} onClick={() => void handleSave(viewProvider)}>
                이 엔진을 기본으로 사용
              </button>
            )}
            <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleSave()}>
              {saving ? "저장 중..." : "설정 저장"}
            </button>
          </div>
        </div>

        {/* API Key Input */}
        <div>
          <div className={styles.rowBetween} style={{ marginBottom: 6 }}>
            <label className={styles.label} style={{ margin: 0 }}>
              {viewProvider === "novelai" ? "NovelAI Persistent API 토큰" : `${viewProvider.toUpperCase()} API 키`}
            </label>
            {cfg.keys[viewProvider].hasKey && (
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span className="badge" style={{ fontFamily: "monospace" }}>
                  저장됨: {cfg.keys[viewProvider].preview}
                </span>
                <button
                  className="btn btn-ghost btn-sm"
                  style={{ color: "#ef4444", padding: "2px 6px", fontSize: 11 }}
                  onClick={() => void handleSave(undefined, viewProvider)}
                >
                  키 삭제
                </button>
              </div>
            )}
          </div>
          <input
            className="input"
            type="password"
            value={apiKeyDrafts[viewProvider]}
            onChange={(e) => setApiKeyDrafts((prev) => ({ ...prev, [viewProvider]: e.target.value }))}
            placeholder={
              cfg.keys[viewProvider].hasKey
                ? "새 키로 교체할 때만 입력하세요 (비워두면 기존 키 유지)"
                : viewProvider === "pixai"
                  ? "PixAI API 키 입력 (pixai.art 개발자/API 설정에서 발급)"
                  : viewProvider === "novelai"
                    ? "pst-... 형식의 NovelAI Persistent API Token 입력"
                    : "NanoGPT API 키 입력 (nano-gpt.com)"
            }
          />
        </div>

        {/* ── PIXAI FULL FEATURES ── */}
        {viewProvider === "pixai" && (
          <>
            <div className={styles.twoCol}>
              <div>
                <label className={styles.label}>체크포인트 모델 버전 ID (또는 PixAI 모델 URL 붙여넣기)</label>
                <input
                  className="input"
                  value={cfg.pixai.modelVersionId}
                  onChange={(e) => {
                    const extracted = extractPixaiId(e.target.value);
                    setCfg({ ...cfg, pixai: { ...cfg.pixai, modelVersionId: extracted } });
                  }}
                  placeholder="예: 2024383379556065549 또는 https://pixai.art/model/..."
                />
                <div className={styles.mutedText} style={{ fontSize: 11, marginTop: 4 }}>
                  PixAI 모델 페이지 주소를 그대로 붙여넣으면 버전 ID만 자동 추출돼요.
                </div>
              </div>
              <div>
                <label className={styles.label}>모델 표시 이름 (메모용)</label>
                <input
                  className="input"
                  value={cfg.pixai.modelName}
                  onChange={(e) => setCfg({ ...cfg, pixai: { ...cfg.pixai, modelName: e.target.value } })}
                  placeholder="예: Tsubaki.3 / Haruka v2"
                />
              </div>
            </div>

            {/* PixAI Market Search */}
            <div
              style={{
                padding: 14,
                borderRadius: 13,
                background: "var(--sp-surface)",
                border: "1px solid var(--sp-border)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div className={styles.rowBetween} style={{ flexWrap: "wrap" }}>
                <strong style={{ fontSize: 13 }}>PixAI 모델 · LoRA 마켓 검색</strong>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    className={`btn btn-sm ${searchKind === "model" ? "btn-soft" : "btn-surface"}`}
                    onClick={() => setSearchKind("model")}
                  >
                    체크포인트
                  </button>
                  <button
                    className={`btn btn-sm ${searchKind === "lora" ? "btn-soft" : "btn-surface"}`}
                    onClick={() => setSearchKind("lora")}
                  >
                    LoRA
                  </button>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void handlePixaiSearch()}
                  placeholder={searchKind === "lora" ? "LoRA 이름 검색 (예: watercolor, anime style)" : "모델 이름 검색 (예: Tsubaki, Haruka, Illustrious)"}
                />
                <button className="btn btn-soft" disabled={searching} onClick={() => void handlePixaiSearch()}>
                  <SearchIcon size={14} />
                  <span>{searching ? "검색 중..." : "검색"}</span>
                </button>
              </div>
              {searchResults.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 8 }}>
                  {searchResults.map((item) => (
                    <div
                      key={item.modelVersionId}
                      style={{
                        padding: 9,
                        borderRadius: 10,
                        background: "var(--sp-card)",
                        border: "1px solid var(--sp-border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      {item.thumbnailUrl && (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          style={{ width: "100%", height: 92, objectFit: "cover", borderRadius: 7 }}
                        />
                      )}
                      <div style={{ fontSize: 12, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {item.title}
                      </div>
                      <button
                        className="btn btn-soft btn-sm"
                        onClick={() => {
                          if (searchKind === "lora") {
                            addPixaiLora(item.title, item.modelVersionId);
                          } else {
                            setCfg({
                              ...cfg,
                              pixai: { ...cfg.pixai, modelVersionId: item.modelVersionId, modelName: item.title },
                            });
                            toast(`체크포인트 "${item.title}"을(를) 선택했어요! (설정 저장을 눌러 확정하세요)`);
                          }
                        }}
                      >
                        {searchKind === "lora" ? "+ LoRA 추가" : "이 모델 선택"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* PixAI LoRA Stack */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className={styles.rowBetween}>
                <label className={styles.label} style={{ margin: 0 }}>
                  적용할 LoRA 목록 ({cfg.pixai.loras.filter((l) => l.enabled).length}개 켜짐)
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr auto", gap: 6 }}>
                <input
                  className="input"
                  style={{ fontSize: 12.5 }}
                  value={newLoraName}
                  onChange={(e) => setNewLoraName(e.target.value)}
                  placeholder="LoRA 별명 (선택)"
                />
                <input
                  className="input"
                  style={{ fontSize: 12.5 }}
                  value={newLoraId}
                  onChange={(e) => setNewLoraId(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addPixaiLora(newLoraName, newLoraId)}
                  placeholder="LoRA 버전 ID 또는 PixAI URL 붙여넣기"
                />
                <button className="btn btn-soft btn-sm" onClick={() => addPixaiLora(newLoraName, newLoraId)}>
                  <PlusIcon size={13} /> 추가
                </button>
              </div>

              {cfg.pixai.loras.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {cfg.pixai.loras.map((lora) => (
                    <div
                      key={lora.id}
                      style={{
                        padding: "9px 12px",
                        borderRadius: 11,
                        background: "var(--sp-surface)",
                        border: "1px solid var(--sp-border)",
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        flexWrap: "wrap",
                        opacity: lora.enabled ? 1 : 0.55,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={lora.enabled}
                        onChange={(e) =>
                          setCfg({
                            ...cfg,
                            pixai: {
                              ...cfg.pixai,
                              loras: cfg.pixai.loras.map((x) =>
                                x.id === lora.id ? { ...x, enabled: e.target.checked } : x
                              ),
                            },
                          })
                        }
                      />
                      <div style={{ flex: 1, minWidth: 140 }}>
                        <strong style={{ fontSize: 12.5 }}>{lora.name}</strong>
                        <div className={styles.mutedText} style={{ fontSize: 10.5, fontFamily: "monospace" }}>
                          {lora.modelVersionId}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 155 }}>
                        <span style={{ fontSize: 11.5, color: "var(--sp-text-muted)" }}>가중치</span>
                        <input
                          type="range"
                          min={0.1}
                          max={1.5}
                          step={0.05}
                          value={lora.weight}
                          onChange={(e) =>
                            setCfg({
                              ...cfg,
                              pixai: {
                                ...cfg.pixai,
                                loras: cfg.pixai.loras.map((x) =>
                                  x.id === lora.id ? { ...x, weight: Number(e.target.value) } : x
                                ),
                              },
                            })
                          }
                          style={{ width: 78 }}
                        />
                        <strong style={{ fontSize: 12, fontFamily: "monospace", minWidth: 30 }}>
                          {lora.weight.toFixed(2)}
                        </strong>
                      </div>
                      <button
                        className="btn btn-ghost btn-icon"
                        style={{ width: 26, height: 26 }}
                        onClick={() =>
                          setCfg({
                            ...cfg,
                            pixai: { ...cfg.pixai, loras: cfg.pixai.loras.filter((x) => x.id !== lora.id) },
                          })
                        }
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* PixAI Aspect Ratio */}
            <div>
              <label className={styles.label}>이미지 비율</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {PIXAI_RATIOS.map(([val, label]) => (
                  <button
                    key={val}
                    className={`btn btn-sm ${cfg.pixai.aspectRatio === val ? "btn-primary" : "btn-surface"}`}
                    onClick={() => setCfg({ ...cfg, pixai: { ...cfg.pixai, aspectRatio: val } })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional SDXL/DiT advanced params */}
            <details
              style={{
                padding: "10px 13px",
                borderRadius: 11,
                background: "var(--sp-surface)",
                border: "1px solid var(--sp-border)",
                fontSize: 12.5,
              }}
            >
              <summary style={{ cursor: "pointer", fontWeight: 700 }}>
                고급 샘플링 설정 (Tsubaki 등 DiT 모델은 0 / 자동 유지 권장)
              </summary>
              <div className={styles.twoCol} style={{ marginTop: 10 }}>
                <div>
                  <label className={styles.label}>Steps (0 = 모델 자동)</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={50}
                    value={cfg.pixai.samplingSteps}
                    onChange={(e) => setCfg({ ...cfg, pixai: { ...cfg.pixai, samplingSteps: Number(e.target.value) || 0 } })}
                  />
                </div>
                <div>
                  <label className={styles.label}>CFG Scale (0 = 모델 자동)</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={20}
                    step={0.5}
                    value={cfg.pixai.cfgScale}
                    onChange={(e) => setCfg({ ...cfg, pixai: { ...cfg.pixai, cfgScale: Number(e.target.value) || 0 } })}
                  />
                </div>
                <div>
                  <label className={styles.label}>샘플러 (Sampler)</label>
                  <select
                    className="select"
                    value={cfg.pixai.samplingMethod}
                    onChange={(e) => setCfg({ ...cfg, pixai: { ...cfg.pixai, samplingMethod: e.target.value } })}
                  >
                    <option value="auto">모델 자동 (권장)</option>
                    <option value="Euler a">Euler a</option>
                    <option value="DPM++ 2M Karras">DPM++ 2M Karras</option>
                    <option value="DPM++ SDE Karras">DPM++ SDE Karras</option>
                    <option value="DDIM">DDIM</option>
                  </select>
                </div>
              </div>
            </details>

            <div>
              <label className={styles.label}>기본 품질 태그 (Quality Prefix)</label>
              <input
                className="input"
                value={cfg.pixai.qualityPrefix}
                onChange={(e) => setCfg({ ...cfg, pixai: { ...cfg.pixai, qualityPrefix: e.target.value } })}
              />
            </div>
            <div>
              <label className={styles.label}>네거티브 프롬프트 (제외 태그)</label>
              <textarea
                className="textarea"
                rows={2}
                value={cfg.pixai.negativePrompt}
                onChange={(e) => setCfg({ ...cfg, pixai: { ...cfg.pixai, negativePrompt: e.target.value } })}
              />
            </div>
          </>
        )}

        {/* ── NOVELAI ── */}
        {viewProvider === "novelai" && (
          <>
            <div className={styles.twoCol}>
              <div>
                <label className={styles.label}>NovelAI 모델</label>
                <select
                  className="select"
                  value={cfg.novelai.model}
                  onChange={(e) => setCfg({ ...cfg, novelai: { ...cfg.novelai, model: e.target.value } })}
                >
                  <option value="nai-diffusion-5-full">NAI Diffusion V5 Full</option>
                  <option value="nai-diffusion-5-curated">NAI Diffusion V5 Curated</option>
                  <option value="nai-diffusion-4-5-full">NAI Diffusion V4.5 Full</option>
                  <option value="nai-diffusion-4-5-curated">NAI Diffusion V4.5 Curated</option>
                  <option value="nai-diffusion-4-full">NAI Diffusion V4 Full</option>
                  <option value="nai-diffusion-3">NAI Diffusion V3</option>
                </select>
              </div>
              <div>
                <label className={styles.label}>샘플러</label>
                <select
                  className="select"
                  value={cfg.novelai.sampler}
                  onChange={(e) => setCfg({ ...cfg, novelai: { ...cfg.novelai, sampler: e.target.value } })}
                >
                  <option value="k_euler_ancestral">Euler Ancestral (권장)</option>
                  <option value="k_euler">Euler</option>
                  <option value="k_dpmpp_2s_ancestral">DPM++ 2S Ancestral</option>
                  <option value="k_dpmpp_2m">DPM++ 2M</option>
                </select>
              </div>
            </div>

            <div>
              <label className={styles.label}>해상도 ({cfg.novelai.width} × {cfg.novelai.height})</label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {NAI_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    className={`btn btn-sm ${cfg.novelai.width === p.w && cfg.novelai.height === p.h ? "btn-primary" : "btn-surface"}`}
                    onClick={() => setCfg({ ...cfg, novelai: { ...cfg.novelai, width: p.w, height: p.h } })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.twoCol}>
              <div>
                <label className={styles.label}>Steps ({cfg.novelai.steps})</label>
                <input
                  type="range"
                  min={14}
                  max={40}
                  value={cfg.novelai.steps}
                  onChange={(e) => setCfg({ ...cfg, novelai: { ...cfg.novelai, steps: Number(e.target.value) } })}
                  style={{ width: "100%" }}
                />
              </div>
              <div>
                <label className={styles.label}>Prompt Guidance / Scale ({cfg.novelai.scale})</label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={0.5}
                  value={cfg.novelai.scale}
                  onChange={(e) => setCfg({ ...cfg, novelai: { ...cfg.novelai, scale: Number(e.target.value) } })}
                  style={{ width: "100%" }}
                />
              </div>
            </div>

            <NaiStylePicker novelai={cfg.novelai} onPersist={persistNovelai} />

            <div>
              <label className={styles.label}>메인 프롬프트</label>
              <textarea
                className="textarea"
                rows={3}
                value={cfg.novelai.qualityPrefix}
                onChange={(e) => setCfg({ ...cfg, novelai: { ...cfg.novelai, qualityPrefix: e.target.value } })}
                placeholder="예: artist:..., watercolor, soft lighting, very aesthetic, masterpiece, no text"
              />
              <div className={styles.mutedText} style={{ fontSize: 11.5, marginTop: 4 }}>
                작가 태그 · 화풍 · 품질 태그처럼 모든 삽화 맨 앞에 붙는 부분이에요. 장면 묘사는 대화에서 자동으로 만들어 뒤에 이어 붙여요.
              </div>
            </div>
            <div>
              <label className={styles.label}>네거티브 프롬프트 (Undesired Content)</label>
              <textarea
                className="textarea"
                rows={2}
                value={cfg.novelai.negativePrompt}
                onChange={(e) => setCfg({ ...cfg, novelai: { ...cfg.novelai, negativePrompt: e.target.value } })}
              />
            </div>
          </>
        )}

        {/* ── NANOGPT ── */}
        {viewProvider === "nanogpt" && (
          <>
            <div>
              <label className={styles.label}>NanoGPT 이미지 모델</label>
              <input
                className="input"
                value={cfg.nanogpt.model}
                onChange={(e) => setCfg({ ...cfg, nanogpt: { ...cfg.nanogpt, model: e.target.value } })}
                placeholder="예: flux-pro, chroma, hidream, openai/gpt-image-1"
              />
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 7 }}>
                {NANOGPT_MODELS.map((m) => (
                  <button
                    key={m}
                    className={`btn btn-sm ${cfg.nanogpt.model === m ? "btn-soft" : "btn-surface"}`}
                    style={{ fontSize: 11.5 }}
                    onClick={() => setCfg({ ...cfg, nanogpt: { ...cfg.nanogpt, model: m } })}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={styles.label}>해상도 / 크기</label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {["1024x1024", "1024x1536", "1536x1024", "1k", "2k"].map((sz) => (
                  <button
                    key={sz}
                    className={`btn btn-sm ${cfg.nanogpt.size === sz ? "btn-primary" : "btn-surface"}`}
                    onClick={() => setCfg({ ...cfg, nanogpt: { ...cfg.nanogpt, size: sz } })}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={styles.label}>기본 스타일/품질 접두사</label>
              <input
                className="input"
                value={cfg.nanogpt.qualityPrefix}
                onChange={(e) => setCfg({ ...cfg, nanogpt: { ...cfg.nanogpt, qualityPrefix: e.target.value } })}
              />
            </div>
            <div>
              <label className={styles.label}>네거티브 프롬프트 (선택)</label>
              <textarea
                className="textarea"
                rows={2}
                value={cfg.nanogpt.negativePrompt}
                onChange={(e) => setCfg({ ...cfg, nanogpt: { ...cfg.nanogpt, negativePrompt: e.target.value } })}
              />
            </div>
          </>
        )}

        {/* Common Prompt Translation Option */}
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
            fontWeight: 600,
            paddingTop: 10,
            borderTop: "1px solid var(--sp-border)",
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={cfg.autoTranslatePrompt}
            onChange={(e) => setCfg({ ...cfg, autoTranslatePrompt: e.target.checked })}
          />
          <span>한글 장면·요청을 기억 전용 모델로 영문 일러스트 태그로 자동 변환 후 그리기</span>
        </label>
      </div>

      {/* Live Test Generation Box */}
      <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <CameraIcon size={16} />
          <strong style={{ fontSize: 14.5 }}>연결 테스트 (삽화 1장 그려보기)</strong>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            value={testPrompt}
            onChange={(e) => setTestPrompt(e.target.value)}
            placeholder="테스트 프롬프트 (한글 또는 영문 태그)"
          />
          <button className="btn btn-primary" disabled={generating} onClick={() => void handleTestGenerate()}>
            <SparklesIcon size={14} />
            <span>{generating ? "생성 중..." : `${viewProvider.toUpperCase()} 테스트 생성`}</span>
          </button>
        </div>
        {previewUrl && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
            <img
              src={previewUrl}
              alt="테스트 생성 이미지"
              style={{ maxWidth: 320, maxHeight: 420, borderRadius: 14, border: "1px solid var(--sp-border)" }}
            />
            {previewPromptUsed && (
              <div className={styles.mutedText} style={{ fontSize: 11.5 }}>
                적용 프롬프트: {previewPromptUsed}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
