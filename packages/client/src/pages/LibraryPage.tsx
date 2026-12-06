import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  applyRegexRules,
  choicePickIds,
  estimateTokens,
  type Lorebook,
  type LorebookEntry,
  type Persona,
  type Preset,
  type PresetChoiceBlock,
  type PromptBlock,
  type RegexRule,
  type UiComponent,
  type UserNote,
} from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { MessageRenderer } from "../components/MessageRenderer";
import { AppearanceField } from "../components/AppearanceField";
import {
  BookOpenIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  InfoIcon,
  LayersIcon,
  MenuIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from "../components/Icons";
import styles from "./LibraryPage.module.css";

type LibTab = "personas" | "lorebooks" | "presets" | "notes" | "components" | "regex";
const LIB_TABS: readonly LibTab[] = ["personas", "lorebooks", "presets", "notes", "components", "regex"];
function isLibTab(v: unknown): v is LibTab {
  return typeof v === "string" && (LIB_TABS as readonly string[]).includes(v);
}

function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      style={{ position: "relative", display: "inline-flex", alignItems: "center", marginLeft: 4 }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          setOpen((v) => !v);
        }}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: open ? "var(--sp-accent)" : "var(--sp-text-muted)",
          padding: 1,
        }}
        aria-label="설명 보기"
      >
        <InfoIcon size={13} />
      </button>
      {open && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% + 7px)",
            left: "50%",
            transform: "translateX(-50%)",
            width: 245,
            padding: "9px 11px",
            borderRadius: 10,
            background: "var(--sp-card)",
            border: "1px solid var(--sp-border-strong)",
            boxShadow: "var(--sp-shadow-lg)",
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.5,
            color: "var(--sp-text)",
            zIndex: 40,
            pointerEvents: "none",
            whiteSpace: "normal",
          }}
        >
          {text}
        </div>
      )}
    </span>
  );
}

export function LibraryPage() {
  const {
    characters,
    personas,
    lorebooks,
    presets,
    userNotes,
    uiComponents,
    regexRules,
    refreshLibrary,
    uploadImportFile,
    setMobileMenuOpen,
    settings,
    toast,
    libraryFocus,
  } = useSpoonStore();

  const [pickedTab, setTab] = useState<LibTab>(() => (libraryFocus && isLibTab(libraryFocus.tab) ? libraryFocus.tab : "lorebooks"));
  const [focusLorebookId, setFocusLorebookId] = useState<string | null>(() => libraryFocus?.id ?? null);
  // Opened from somewhere else ("이 대화용 로어북 만들기"): jump to that tab and lorebook once.
  useEffect(() => {
    if (!libraryFocus) return;
    if (isLibTab(libraryFocus.tab)) setTab(libraryFocus.tab);
    if (libraryFocus.id) setFocusLorebookId(libraryFocus.id);
    useSpoonStore.setState({ libraryFocus: null });
  }, [libraryFocus]);
  // The regex tab shows only at stage 3 with "정규식 탭 열기" on (Settings > 단계).
  const tab: LibTab = pickedTab === "regex" && !settings.unlockRegex ? "lorebooks" : pickedTab;
  const importRef = useRef<HTMLInputElement>(null);

  return (
    <div className={styles.page}>
      <div className={styles.topWrap}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)}>
              <MenuIcon size={18} />
            </button>
            <LayersIcon size={18} />
            <h1>보관함</h1>
          </div>

          <div>
            <input
              ref={importRef}
              type="file"
              accept=".json,.marinara.json"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadImportFile(f);
                e.target.value = "";
              }}
            />
            <button className="btn btn-surface btn-sm" onClick={() => importRef.current?.click()}>
              <UploadIcon size={14} />
              <span>JSON 가져오기</span>
            </button>
          </div>
        </header>

        <nav className={styles.tabBar}>
          {([
            ["personas", "페르소나", personas.length],
            ["lorebooks", "로어북", lorebooks.length],
            ["presets", "프리셋", presets.length],
            ["notes", "유저노트", userNotes.length],
            ["components", "UI 컴포넌트", uiComponents.length],
            ["regex", "정규식", regexRules.length],
          ] as const)
            .filter(([id]) => id !== "regex" || settings.unlockRegex)
            .map(([id, label, count]) => (
            <button
              key={id}
              className={`${styles.tabBtn} ${tab === id ? styles.tabActive : ""}`}
              onClick={() => setTab(id)}
            >
              <span>{label}</span>
              <span className={styles.tabCount}>{count}</span>
            </button>
            ))}
        </nav>
      </div>

      <div className={styles.scroll}>
        <div className={styles.inner}>
          {tab === "personas" && <PersonasEditor personas={personas} onRefresh={refreshLibrary} toast={toast} />}
          {tab === "lorebooks" && (
            <LorebooksEditor
              lorebooks={lorebooks}
              characters={characters}
              onRefresh={refreshLibrary}
              toast={toast}
              focusId={focusLorebookId}
            />
          )}
          {tab === "presets" && <PresetsEditor presets={presets} onRefresh={refreshLibrary} toast={toast} />}
          {tab === "notes" && <NotesEditor notes={userNotes} onRefresh={refreshLibrary} toast={toast} />}
          {tab === "components" && <UiComponentsEditor components={uiComponents} onRefresh={refreshLibrary} toast={toast} />}
          {tab === "regex" && <RegexEditor rules={regexRules} onRefresh={refreshLibrary} toast={toast} />}
        </div>
      </div>
    </div>
  );
}

/* ── 1. 페르소나 편집기 ── */
function PersonasEditor({
  personas,
  onRefresh,
  toast,
}: {
  personas: Persona[];
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(personas[0]?.id ?? null);
  const selected = personas.find((p) => p.id === selectedId) ?? null;
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [appearance, setAppearance] = useState("");
  const [view, setView] = useState<"info" | "looks">("info");

  useEffect(() => {
    setName(selected?.name ?? "");
    setDesc(selected?.description ?? "");
    setAppearance(selected?.appearance ?? "");
  }, [selected?.id, selected?.updatedAt]);

  const handleSave = async () => {
    if (!name.trim()) {
      toast("페르소나 이름을 입력해 주세요.");
      return;
    }
    if (selected) {
      await api(`/api/personas/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim(), description: desc, appearance }),
      });
      toast("페르소나를 저장했어요!");
    } else {
      const created = await api<{ id: string }>("/api/personas", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), description: desc, appearance }),
      });
      setSelectedId(created.id);
      toast("새 페르소나를 만들었어요!");
    }
    await onRefresh();
  };

  return (
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <button className="btn btn-soft btn-sm" onClick={() => setSelectedId(null)}>
          <PlusIcon size={13} /> 새 페르소나
        </button>
        {personas.map((p) => (
          <button
            key={p.id}
            onClick={() => setSelectedId(p.id)}
            className={`${styles.railItem} ${selectedId === p.id ? styles.railItemActive : ""}`}
          >
            <div className={styles.railTitleRow}>
              <span>{p.name}</span>
              {p.isDefault && <span className="badge badge-accent">기본</span>}
            </div>
            <div className={styles.railSub}>{p.description || "설정 없음"}</div>
          </button>
        ))}
      </aside>

      <section className={styles.editorCard}>
        <div className={styles.editorHeader}>
          <div>
            <h3 className={styles.editorTitle}>{selected ? selected.name : "새 페르소나 만들기"}</h3>
            <div className={styles.helper} style={{ marginTop: 2 }}>
              예상 토큰 ~{estimateTokens(`${name} ${desc}`).toLocaleString()} tok
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {selected && (
              <>
                {!selected.isDefault && (
                  <button
                    className="btn btn-surface btn-sm"
                    onClick={async () => {
                      await api(`/api/personas/${selected.id}`, { method: "PATCH", body: JSON.stringify({ isDefault: true }) });
                      await onRefresh();
                      toast("기본 페르소나로 지정했어요!");
                    }}
                  >
                    기본 지정
                  </button>
                )}
                <a className="btn btn-surface btn-sm" href={`/api/transfer/persona/${selected.id}/json`} download>
                  <DownloadIcon size={13} /> 내보내기
                </a>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const ok = await useSpoonStore.getState().askConfirm({
                      title: "페르소나 삭제",
                      message: `"${selected.name}" 페르소나를 삭제할까요?`,
                      confirmText: "삭제",
                      danger: true,
                    });
                    if (!ok) return;
                    await api(`/api/personas/${selected.id}`, { method: "DELETE" });
                    setSelectedId(null);
                    await onRefresh();
                    toast("페르소나를 삭제했어요.");
                  }}
                >
                  <TrashIcon size={13} />
                </button>
              </>
            )}
            <button className="btn btn-primary btn-sm" onClick={() => void handleSave()}>
              저장하기
            </button>
          </div>
        </div>

        <div style={{ display: "flex", gap: 6 }}>
          <button className={`btn btn-sm btn-pill ${view === "info" ? "btn-primary" : "btn-surface"}`} onClick={() => setView("info")}>
            설정
          </button>
          <button className={`btn btn-sm btn-pill ${view === "looks" ? "btn-primary" : "btn-surface"}`} onClick={() => setView("looks")}>
            외형 (삽화용){appearance.trim() ? " ✓" : ""}
          </button>
        </div>
        {view === "info" ? (
          <>
            <div>
              <label className={styles.label}>
                <span>이름</span>
                <span className={styles.helper} style={{ margin: 0 }}>{name.length}/80</span>
              </label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 유르소" />
            </div>
            <div>
              <label className={styles.label}>
                <span>외모 · 성격 · 배경 설정</span>
                <span className={styles.helper} style={{ margin: 0 }}>~{estimateTokens(desc).toLocaleString()} tok</span>
              </label>
              <textarea
                className="textarea"
                rows={8}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="캐릭터에게 알려줄 나의 설정을 적어주세요."
              />
            </div>
          </>
        ) : (
          <AppearanceField
            who="persona"
            value={appearance}
            onChange={setAppearance}
            labelClassName={styles.label}
            helperClassName={styles.helper}
          />
        )}
      </section>
    </div>
  );
}

/* ── 2. 로어북 아코디언 편집기 (이미지 2·3 스타일 리뉴얼!) ── */
function LorebooksEditor({
  lorebooks,
  characters,
  onRefresh,
  toast,
  focusId,
}: {
  lorebooks: Lorebook[];
  characters: Array<{ id: string; name: string }>;
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
  focusId?: string | null;
}) {
  const { chats } = useSpoonStore();
  /** Where a lorebook is switched on: every room, one character, or rooms picked in the room menu. */
  const lorebookScope = (lb: Lorebook) => {
    if (lb.globalEnabled) return "모든 방 자동 검색";
    const owner = lb.characterId ? characters.find((c) => c.id === lb.characterId) : null;
    if (owner) return `${owner.name} 전용`;
    const rooms = chats.filter((c) => c.lorebookIds?.includes(lb.id)).length;
    return rooms > 0 ? `대화방 ${rooms}곳에 켜짐` : "꺼져 있음 · 대화방 메뉴에서 켜요";
  };
  const [selectedId, setSelectedId] = useState<string | null>(focusId ?? lorebooks[0]?.id ?? null);
  useEffect(() => {
    if (focusId) setSelectedId(focusId);
  }, [focusId]);
  const selected = lorebooks.find((l) => l.id === selectedId) ?? null;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [characterId, setCharacterId] = useState<string>("");
  const [entries, setEntries] = useState<LorebookEntry[]>([]);

  const [openMap, setOpenMap] = useState<Record<number, boolean>>({});
  const [kwInputs, setKwInputs] = useState<Record<number, string>>({});
  const [filterMode, setFilterMode] = useState<"all" | "enabled" | "constant">("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (selected) {
      setName(selected.name);
      setDescription(selected.description);
      setGlobalEnabled(selected.globalEnabled);
      setCharacterId(selected.characterId ?? "");
      setEntries(selected.entries);
      setOpenMap({});
      setKwInputs({});
    } else {
      setName("");
      setDescription("");
      setGlobalEnabled(true);
      setCharacterId("");
      setEntries([]);
      setOpenMap({});
      setKwInputs({});
    }
  }, [selected?.id, selected?.updatedAt]);

  const totalActiveTokens = useMemo(
    () => entries.filter((e) => e.enabled).reduce((sum, e) => sum + estimateTokens(e.content), 0),
    [entries]
  );

  const addEntry = () => {
    const newIdx = entries.length;
    setEntries((prev) => [
      ...prev,
      {
        keys: [],
        secondaryKeys: [],
        content: "",
        comment: `새 로어 #${prev.length + 1}`,
        enabled: true,
        constant: false,
        position: "after_char",
        order: prev.length + 1,
        sticky: 0,
        cooldown: 0,
        delay: 0,
      },
    ]);
    setFilterMode("all");
    setQuery("");
    setOpenMap((prev) => ({ ...prev, [newIdx]: true }));
  };

  const updateEntry = (idx: number, patch: Partial<LorebookEntry>) => {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  };

  const removeEntry = (idx: number) => {
    setEntries((prev) => prev.filter((_, i) => i !== idx));
    setOpenMap({});
  };

  const moveEntry = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= entries.length) return;
    setEntries((prev) => {
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy.map((item, i) => ({ ...item, order: i + 1 }));
    });
    setOpenMap((prev) => {
      const next = { ...prev };
      const a = Boolean(next[idx]);
      const b = Boolean(next[target]);
      next[idx] = b;
      next[target] = a;
      return next;
    });
  };

  const addKeyword = (idx: number) => {
    const raw = (kwInputs[idx] || "").trim();
    if (!raw) return;
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const cur = entries[idx]?.keys ?? [];
    const merged = Array.from(new Set([...cur, ...parts]));
    updateEntry(idx, { keys: merged });
    setKwInputs((prev) => ({ ...prev, [idx]: "" }));
  };

  const removeKeyword = (idx: number, kw: string) => {
    const cur = entries[idx]?.keys ?? [];
    updateEntry(idx, { keys: cur.filter((k) => k !== kw) });
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast("로어북 이름을 입력해 주세요.");
      return;
    }
    const payload = {
      name: name.trim(),
      description,
      globalEnabled,
      characterId: characterId || null,
      entries,
    };
    if (selected) {
      await api(`/api/lorebooks/${selected.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      toast("로어북을 저장했어요!");
    } else {
      const created = await api<{ id: string }>("/api/lorebooks", { method: "POST", body: JSON.stringify(payload) });
      setSelectedId(created.id);
      toast("새 로어북을 만들었어요!");
    }
    await onRefresh();
  };

  const visibleIndices = entries
    .map((e, idx) => ({ e, idx }))
    .filter(({ e }) => {
      if (filterMode === "enabled" && !e.enabled) return false;
      if (filterMode === "constant" && !e.constant) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = `${e.comment} ${e.keys.join(" ")} ${e.content}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  const anyOpen = visibleIndices.some(({ idx }) => openMap[idx]);

  return (
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <button className="btn btn-soft btn-sm" onClick={() => setSelectedId(null)}>
          <PlusIcon size={13} /> 새 로어북
        </button>
        {lorebooks.length === 0 ? (
          <div className={styles.helper} style={{ padding: 12, textAlign: "center" }}>
            로어북이 없어요
          </div>
        ) : (
          lorebooks.map((lb) => (
            <button
              key={lb.id}
              onClick={() => setSelectedId(lb.id)}
              className={`${styles.railItem} ${selectedId === lb.id ? styles.railItemActive : ""}`}
            >
              <div className={styles.railTitleRow}>
                <span>{lb.name}</span>
                <span className="badge">{lb.entries.length}</span>
              </div>
              <div className={styles.railSub}>
                {lorebookScope(lb)}
              </div>
            </button>
          ))
        )}
      </aside>

      <section className={styles.editorCard}>
        <div className={styles.editorHeader}>
          <div>
            <h3 className={styles.editorTitle}>{selected ? selected.name : "새 로어북 만들기"}</h3>
            <div className={styles.helper} style={{ marginTop: 2 }}>
              항목 {entries.length}개 · 활성 합계 ~{totalActiveTokens.toLocaleString()} tok
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {selected && (
              <>
                <a className="btn btn-surface btn-sm" href={`/api/transfer/lorebook/${selected.id}/json`} download>
                  <DownloadIcon size={13} /> ST JSON 내보내기
                </a>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const ok = await useSpoonStore.getState().askConfirm({
                      title: "로어북 삭제",
                      message: `"${selected.name}" 로어북을 삭제할까요?`,
                      confirmText: "삭제",
                      danger: true,
                    });
                    if (!ok) return;
                    await api(`/api/lorebooks/${selected.id}`, { method: "DELETE" });
                    setSelectedId(null);
                    await onRefresh();
                    toast("로어북을 삭제했어요.");
                  }}
                >
                  <TrashIcon size={13} />
                </button>
              </>
            )}
            <button className="btn btn-primary btn-sm" onClick={() => void handleSave()}>
              저장하기
            </button>
          </div>
        </div>

        {/* Clean Info Banner (Image 2 Inspired!) */}
        <div className={styles.infoBanner}>
          <BookOpenIcon size={17} />
          <div>
            <strong>로어북이란?</strong>
            최근 대화에 키워드가 등장할 때만 관련 설정을 AI에 전달해 토큰을 아끼는 백과사전이에요. 매 턴 꼭 들어가야 하는 세계관 규칙은 <b>항상 적용</b>으로 설정하세요.
          </div>
        </div>

        <div className={styles.twoCol}>
          <div>
            <label className={styles.label}>로어북 이름</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 올림포스 세계관 설정" />
          </div>
          <div>
            <label className={styles.label}>연결 캐릭터 (선택)</label>
            <select className="select" value={characterId} onChange={(e) => setCharacterId(e.target.value)}>
              <option value="">연결 안 함</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          <input type="checkbox" checked={globalEnabled} onChange={(e) => setGlobalEnabled(e.target.checked)} />
          <span>모든 채팅방에서 이 로어북 키워드 자동 검색</span>
        </label>

        {/* Filter & Search Toolbar */}
        <div className={styles.toolbar} style={{ paddingTop: 12, borderTop: "1px solid var(--sp-border)" }}>
          <div className={styles.filterGroup}>
            <button
              className={`${styles.filterChip} ${filterMode === "all" ? styles.filterChipActive : ""}`}
              onClick={() => setFilterMode("all")}
            >
              전체 {entries.length}
            </button>
            <button
              className={`${styles.filterChip} ${filterMode === "enabled" ? styles.filterChipActive : ""}`}
              onClick={() => setFilterMode("enabled")}
            >
              켜짐 {entries.filter((e) => e.enabled).length}
            </button>
            <button
              className={`${styles.filterChip} ${filterMode === "constant" ? styles.filterChipActive : ""}`}
              onClick={() => setFilterMode("constant")}
            >
              항상 적용 {entries.filter((e) => e.constant).length}
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 200px", minWidth: 0 }}>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}>
                <SearchIcon size={13} />
              </span>
              <input
                className={styles.searchInput}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="이름 · 키워드 검색..."
              />
            </div>
            {visibleIndices.length > 0 && (
              <button
                className="btn btn-surface btn-sm"
                onClick={() => {
                  const next: Record<number, boolean> = {};
                  if (!anyOpen) {
                    for (const { idx } of visibleIndices) next[idx] = true;
                  }
                  setOpenMap(next);
                }}
              >
                {anyOpen ? "모두 접기" : "모두 펼치기"}
              </button>
            )}
          </div>
        </div>

        {/* Accordion Entry List */}
        {visibleIndices.length === 0 ? (
          <div className={styles.emptyBox}>
            {entries.length === 0
              ? "아직 로어북 항목이 없어요. 아래 [+ 로어 항목 추가하기]를 눌러 첫 설정을 적어 보세요!"
              : "검색 조건에 맞는 항목이 없어요."}
          </div>
        ) : (
          <div className={styles.accordionList}>
            {visibleIndices.map(({ e, idx }) => {
              const isOpen = Boolean(openMap[idx]);
              const tok = estimateTokens(e.content);
              const preview = e.content.replace(/\s+/g, " ").trim();
              return (
                <div
                  key={idx}
                  className={`${styles.accItem} ${isOpen ? styles.accItemOpen : ""} ${!e.enabled ? styles.accItemDisabled : ""}`}
                >
                  <div
                    className={styles.accRow}
                    onClick={() => setOpenMap((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                  >
                    <input
                      type="checkbox"
                      checked={e.enabled}
                      onClick={(ev) => ev.stopPropagation()}
                      onChange={(ev) => updateEntry(idx, { enabled: ev.target.checked })}
                      title="항목 켜기/끄기"
                    />
                    <span className={styles.indexPill}>#{idx + 1}</span>
                    <div className={styles.accMain}>
                      <span className={styles.accName}>{e.comment || `항목 #${idx + 1}`}</span>
                      {e.constant ? (
                        <span className="badge badge-accent" style={{ flexShrink: 0 }}>항상 적용</span>
                      ) : e.keys.length > 0 ? (
                        <span className="badge" style={{ flexShrink: 0 }}>
                          {e.keys.slice(0, 2).join(", ")}
                          {e.keys.length > 2 ? ` +${e.keys.length - 2}` : ""}
                        </span>
                      ) : null}
                      <span className={styles.accPreview}>{preview || "(내용 비어 있음)"}</span>
                    </div>
                    <div className={styles.accRight} onClick={(ev) => ev.stopPropagation()}>
                      <span className="badge" style={{ fontFamily: "monospace", fontSize: 10.5 }}>
                        ~{tok}t
                      </span>
                      <button
                        className={styles.iconTiny}
                        disabled={idx === 0}
                        onClick={() => moveEntry(idx, -1)}
                        title="위로 이동"
                      >
                        ↑
                      </button>
                      <button
                        className={styles.iconTiny}
                        disabled={idx === entries.length - 1}
                        onClick={() => moveEntry(idx, 1)}
                        title="아래로 이동"
                      >
                        ↓
                      </button>
                      <button
                        className={styles.iconTiny}
                        onClick={() => setOpenMap((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                        title={isOpen ? "접기" : "펼치기"}
                      >
                        <ChevronDownIcon size={15} className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ""}`} />
                      </button>
                      <button
                        className={styles.iconTiny}
                        onClick={() => removeEntry(idx)}
                        title="항목 삭제"
                      >
                        <CloseIcon size={14} />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className={styles.accBody}>
                      <div>
                        <label className={styles.label}>
                          <span>이름</span>
                          <span className={styles.helper} style={{ margin: 0 }}>{e.comment.length}/60</span>
                        </label>
                        <input
                          className="input"
                          value={e.comment}
                          onChange={(ev) => updateEntry(idx, { comment: ev.target.value })}
                          placeholder="예: 시오리, 마법 규칙, 신전 구조"
                        />
                        <p className={styles.helper}>구분용 이름으로, AI 프롬프트에는 전달되지 않아요.</p>
                      </div>

                      <div className={styles.threeCol}>
                        <div>
                          <label className={styles.label}>적용 방식</label>
                          <div className={styles.seg2}>
                            <button
                              className={`${styles.segBtn} ${!e.constant ? styles.segActive : ""}`}
                              onClick={() => updateEntry(idx, { constant: false })}
                            >
                              키워드 발동
                            </button>
                            <button
                              className={`${styles.segBtn} ${e.constant ? styles.segActive : ""}`}
                              onClick={() => updateEntry(idx, { constant: true })}
                            >
                              항상 적용
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className={styles.label}>삽입 위치</label>
                          <select
                            className="select"
                            value={e.position}
                            onChange={(ev) => updateEntry(idx, { position: ev.target.value as LorebookEntry["position"] })}
                          >
                            <option value="before_char">캐릭터 설정 앞</option>
                            <option value="after_char">캐릭터 설정 뒤</option>
                          </select>
                        </div>

                        <div>
                          <label className={styles.label}>우선순위 번호</label>
                          <input
                            className="input"
                            type="number"
                            value={e.order}
                            onChange={(ev) => updateEntry(idx, { order: Number(ev.target.value) || 0 })}
                          />
                        </div>
                      </div>

                      {!e.constant && (
                        <div>
                          <label className={styles.label}>
                            <span>발동 키워드</span>
                            <span className={styles.helper} style={{ margin: 0 }}>{e.keys.length}개</span>
                          </label>
                          <div className={styles.tagInputRow}>
                            <input
                              className="input"
                              value={kwInputs[idx] ?? ""}
                              onChange={(ev) => setKwInputs((prev) => ({ ...prev, [idx]: ev.target.value }))}
                              onKeyDown={(ev) => {
                                if (ev.key === "Enter") {
                                  ev.preventDefault();
                                  addKeyword(idx);
                                }
                              }}
                              placeholder="키워드 입력 후 Enter (쉼표로 여러 개 동시 입력 가능)"
                            />
                            <button className="btn btn-surface" onClick={() => addKeyword(idx)}>
                              추가
                            </button>
                          </div>
                          {e.keys.length > 0 && (
                            <div className={styles.tagWrap}>
                              {e.keys.map((kw) => (
                                <span key={kw} className={styles.tagChip}>
                                  <span>{kw}</span>
                                  <button onClick={() => removeKeyword(idx, kw)} title="키워드 삭제">
                                    <CloseIcon size={11} />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                          <p className={styles.helper}>최근 대화에 위 키워드 중 하나라도 나오면 아래 설정이 자동으로 주입돼요.</p>
                        </div>
                      )}

                      <div>
                        <label className={styles.label}>
                          <span>설정 내용</span>
                          <span className={styles.helper} style={{ margin: 0, fontFamily: "monospace" }}>
                            ~{tok.toLocaleString()} tok
                          </span>
                        </label>
                        <textarea
                          className="textarea"
                          rows={7}
                          value={e.content}
                          onChange={(ev) => updateEntry(idx, { content: ev.target.value })}
                          placeholder="AI에게 전달할 세계관 · 인물 · 규칙 설정을 적어주세요. ({{char}}, {{user}} 사용 가능)"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button className={styles.addDashedBtn} onClick={addEntry}>
          <PlusIcon size={15} />
          <span>로어 항목 추가하기</span>
        </button>
      </section>
    </div>
  );
}

/* ── 3. 프리셋 아코디언 편집기 ── */
const PRESET_GUIDE_KEY = "spoon.presetGuide";

function PresetsEditor({
  presets,
  onRefresh,
  toast,
}: {
  presets: Preset[];
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(presets[0]?.id ?? null);
  const selected = presets.find((p) => p.id === selectedId) ?? null;
  // Sampling knobs (Temperature, Top-P) open at stage 3; the reply token cap at stage 2. Hidden values are still saved as they are.
  const featureStage = useSpoonStore((s) => s.settings.featureStage);

  const [name, setName] = useState("");
  const [mode, setMode] = useState<"rp" | "talk">("rp");
  const [temperature, setTemperature] = useState(0.85);
  const [topP, setTopP] = useState(0.95);
  const [maxTokens, setMaxTokens] = useState(2048);
  const [contextLimit, setContextLimit] = useState(32768);
  const [blocks, setBlocks] = useState<PromptBlock[]>([]);
  const [choiceBlocks, setChoiceBlocks] = useState<PresetChoiceBlock[]>([]);
  const [choiceValues, setChoiceValues] = useState<Record<string, string | string[]>>({});

  const [openMap, setOpenMap] = useState<Record<number, boolean>>({});
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (selected) {
      setName(selected.name);
      setMode(selected.mode);
      setTemperature(selected.temperature);
      setTopP(selected.topP);
      setMaxTokens(selected.maxTokens);
      setContextLimit(selected.contextLimit);
      setBlocks(selected.blocks);
      setChoiceBlocks(selected.choiceBlocks ?? []);
      setChoiceValues(selected.choiceValues ?? {});
      setOpenMap({});
    } else {
      setName("");
      setMode("rp");
      setTemperature(0.85);
      setTopP(0.95);
      setMaxTokens(2048);
      setContextLimit(32768);
      setBlocks([
        { id: "sys-1", name: "기본 지침", role: "system", content: "", enabled: true, marker: "none" },
        { id: "char-desc", name: "캐릭터 설정", role: "system", content: "", enabled: true, marker: "char_description" },
        { id: "history", name: "대화 기록", role: "system", content: "", enabled: true, marker: "chat_history" },
      ]);
      setChoiceBlocks([]);
      setChoiceValues({});
      setOpenMap({ 0: true });
    }
  }, [selected?.id, selected?.updatedAt]);

  const toggleChoiceOption = (cb: PresetChoiceBlock, optionId: string) => {
    setChoiceValues((prev) => {
      const next = { ...prev };
      if (cb.multiSelect) {
        const arr = choicePickIds(cb, next[cb.variableName]);
        next[cb.variableName] = arr.includes(optionId) ? arr.filter((x) => x !== optionId) : [...arr, optionId];
      } else {
        next[cb.variableName] = optionId;
      }
      return next;
    });
  };

  const moveBlock = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= blocks.length) return;
    setBlocks((prev) => {
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
    setOpenMap((prev) => {
      const next = { ...prev };
      const a = Boolean(next[idx]);
      const b = Boolean(next[target]);
      next[idx] = b;
      next[target] = a;
      return next;
    });
  };

  const updateBlock = (idx: number, patch: Partial<PromptBlock>) => {
    setBlocks((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  };

  const addBlock = () => {
    const newIdx = blocks.length;
    setBlocks((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        name: `새 지침 블록 #${prev.length + 1}`,
        role: "system",
        content: "",
        enabled: true,
        marker: "none",
      },
    ]);
    setOnlyEnabled(false);
    setQuery("");
    setOpenMap((prev) => ({ ...prev, [newIdx]: true }));
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast("프리셋 이름을 입력해 주세요.");
      return;
    }
    const payload = { name: name.trim(), mode, temperature, topP, maxTokens, contextLimit, blocks, choiceBlocks, choiceValues };
    if (selected) {
      await api(`/api/presets/${selected.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      toast("프리셋을 저장했어요!");
    } else {
      const created = await api<{ id: string }>("/api/presets", { method: "POST", body: JSON.stringify(payload) });
      setSelectedId(created.id);
      toast("새 프리셋을 만들었어요!");
    }
    await onRefresh();
  };

  const visibleBlocks = blocks
    .map((b, idx) => ({ b, idx }))
    .filter(({ b }) => {
      if (onlyEnabled && !b.enabled) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        if (!`${b.name} ${b.content} ${b.marker}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });

  const activeBlockTokens = useMemo(
    () => blocks.filter((b) => b.enabled && b.marker === "none").reduce((s, b) => s + estimateTokens(b.content), 0),
    [blocks]
  );

  const anyOpen = visibleBlocks.some(({ idx }) => openMap[idx]);

  const [guideHidden, setGuideHidden] = useState(() => {
    try {
      return localStorage.getItem(PRESET_GUIDE_KEY) === "hidden";
    } catch {
      return false;
    }
  });
  const hideGuide = () => {
    setGuideHidden(true);
    try {
      localStorage.setItem(PRESET_GUIDE_KEY, "hidden");
    } catch {
      // private mode
    }
  };

  const duplicate = async (p: Preset) => {
    try {
      const res = await api<{ id: string; name: string; regexGroups: string[] }>(`/api/presets/${p.id}/duplicate`, {
        method: "POST",
      });
      await onRefresh();
      setSelectedId(res.id);
      toast(
        res.regexGroups.length > 0
          ? `"${res.name}"을(를) 만들었어요. 묶여 있던 정규식 ${res.regexGroups.length}묶음도 같이 복사했어요.`
          : `"${res.name}"을(를) 만들었어요. 원본은 그대로예요.`
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "프리셋을 복사하지 못했어요");
    }
  };

  return (
    <>
    {!guideHidden && (
      <div className={styles.infoBanner} style={{ marginBottom: 16 }}>
        <InfoIcon size={17} />
        <div style={{ flex: 1 }}>
          <strong>프리셋은 플랫폼의 메인 프롬프트(지침)와 같은 거예요</strong>
          프리셋은 직접 만들기가 아주 어려운 게 정상이에요. 실리태번·마리나라 프리셋을 그대로 가져올 수 있으니, 처음에는
          갤러리 등에 공유된 프리셋을 받아서 써 보세요. 위의 <b>JSON 가져오기</b>로 넣으면 돼요. 남의 프리셋을 고쳐 쓰고
          싶을 땐 <b>복사</b>로 사본을 만들어 고치면 원본이 안전해요.
        </div>
        <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={hideGuide} title="이 안내 끄기" aria-label="이 안내 끄기">
          <CloseIcon size={14} />
        </button>
      </div>
    )}
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <button className="btn btn-soft btn-sm" onClick={() => setSelectedId(null)}>
          <PlusIcon size={13} /> 새 프리셋
        </button>
        {presets.map((pr) => (
          <button
            key={pr.id}
            onClick={() => setSelectedId(pr.id)}
            className={`${styles.railItem} ${selectedId === pr.id ? styles.railItemActive : ""}`}
          >
            <div className={styles.railTitleRow}>
              <span>{pr.name}</span>
              {pr.isDefault && <span className="badge badge-accent">기본</span>}
            </div>
            <div className={styles.railSub}>
              {pr.mode === "talk" ? "톡용" : "롤플용"} · 블록 {pr.blocks.length}개
              {pr.choiceBlocks?.length ? ` · 선택지 ${pr.choiceBlocks.length}` : ""}
            </div>
          </button>
        ))}
      </aside>

      <section className={styles.editorCard}>
        <div className={styles.editorHeader}>
          <div>
            <h3 className={styles.editorTitle}>{selected ? selected.name : "새 프리셋 만들기"}</h3>
            <div className={styles.helper} style={{ marginTop: 2 }}>
              블록 {blocks.length}개 · 활성 고정 지침 ~{activeBlockTokens.toLocaleString()} tok
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {selected && (
              <>
                {!selected.isDefault && (
                  <button
                    className="btn btn-surface btn-sm"
                    onClick={async () => {
                      await api(`/api/presets/${selected.id}`, { method: "PATCH", body: JSON.stringify({ isDefault: true }) });
                      await onRefresh();
                      toast("기본 프리셋으로 지정했어요!");
                    }}
                  >
                    기본 지정
                  </button>
                )}
                <button
                  className="btn btn-surface btn-sm"
                  onClick={() => void duplicate(selected)}
                  title="이 프리셋을 그대로 복사해 새 프리셋으로 만들어요. 원본은 바뀌지 않아요."
                >
                  <CopyIcon size={13} /> 복사
                </button>
                <a className="btn btn-surface btn-sm" href={`/api/transfer/preset/${selected.id}/json`} download>
                  <DownloadIcon size={13} /> ST JSON 내보내기
                </a>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const ok = await useSpoonStore.getState().askConfirm({
                      title: "프리셋 삭제",
                      message: `"${selected.name}" 프리셋을 삭제할까요?`,
                      confirmText: "삭제",
                      danger: true,
                    });
                    if (!ok) return;
                    await api(`/api/presets/${selected.id}`, { method: "DELETE" });
                    setSelectedId(null);
                    await onRefresh();
                    toast("프리셋을 삭제했어요.");
                  }}
                >
                  <TrashIcon size={13} />
                </button>
              </>
            )}
            <button className="btn btn-primary btn-sm" onClick={() => void handleSave()}>
              저장하기
            </button>
          </div>
        </div>

        <div className={styles.twoCol}>
          <div>
            <label className={styles.label}>프리셋 이름</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className={styles.label}>용도</label>
            <select className="select" value={mode} onChange={(e) => setMode(e.target.value as "rp" | "talk")}>
              <option value="rp">소설형 롤플 (RP)</option>
              <option value="talk">메신저 톡 (CONVO)</option>
            </select>
          </div>
        </div>

        <div className={styles.twoCol}>
          {featureStage >= 3 && (
          <>
          <div>
            <label className={styles.label}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                창의성 (Temperature)
                <InfoTip text="낮을수록(0.3~0.6) 차분하고 일관된 문장, 높을수록(0.8~1.2) 다채롭고 의외의 표현이 나와요. 보통 0.8~1.0이 가장 자연스럽습니다." />
              </span>
              <strong style={{ color: "var(--sp-accent)" }}>{temperature}</strong>
            </label>
            <input type="range" min={0} max={2} step={0.05} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} style={{ width: "100%" }} />
          </div>
          <div>
            <label className={styles.label}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Top-P
                <InfoTip text="AI가 다음 단어를 고를 때 후보의 폭을 정합니다. 보통 0.9~1.0 그대로 두면 무난하고, 낮추면 엉뚱한 표현이 줄어들어요." />
              </span>
              <strong style={{ color: "var(--sp-accent)" }}>{topP}</strong>
            </label>
            <input type="range" min={0.1} max={1} step={0.05} value={topP} onChange={(e) => setTopP(Number(e.target.value))} style={{ width: "100%" }} />
          </div>
          </>
          )}
          {featureStage >= 2 && (
          <div>
            <label className={styles.label}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                최대 응답 토큰 (Max Tokens)
                <InfoTip text="AI가 한 번의 답변에서 최대 얼마나 길게 쓸 수 있는지 정해요. 한국어 기준 2048토큰은 대략 1,500~2,500자 정도입니다." />
              </span>
            </label>
            <input className="input" type="number" value={maxTokens} onChange={(e) => setMaxTokens(Number(e.target.value) || 2048)} />
          </div>
          )}
          <div>
            <label className={styles.label}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                컨텍스트 한도 (Context Limit)
                <InfoTip text="AI가 한 턴에 함께 읽을 수 있는 전체 기억 용량(캐릭터 설정 + 기억 + 로어북 + 대화 기록)입니다." />
              </span>
            </label>
            <input className="input" type="number" value={contextLimit} onChange={(e) => setContextLimit(Number(e.target.value) || 32768)} />
          </div>
        </div>

        {choiceBlocks.length > 0 && (
          <div className={styles.choiceCard}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <strong style={{ fontSize: 13.5 }}>프리셋 선택지 (마리나라 호환)</strong>
              <span className="badge badge-accent">{choiceBlocks.length}개 항목</span>
            </div>
            <p className={styles.helper} style={{ margin: 0 }}>
              선택한 항목은 본문의 <code>{"{{변수명}}"}</code> 자리에 자동 치환됩니다. 변경 후 상단 <b>저장하기</b>를 눌러주세요.
            </p>
            {choiceBlocks.map((cb) => {
              const selectedIds = choicePickIds(cb, choiceValues[cb.variableName]);
              return (
                <div key={cb.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 12.5 }}>{cb.question}</strong>
                    <span className="badge" style={{ fontFamily: "monospace", fontSize: 10.5 }}>
                      {`{{${cb.variableName}}}`}
                    </span>
                    {cb.multiSelect && <span className="badge">복수 선택</span>}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {cb.options.map((opt) => {
                      const active = selectedIds.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          className={`btn btn-sm ${active ? "btn-primary" : "btn-surface"}`}
                          onClick={() => toggleChoiceOption(cb, opt.id)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Prompt Blocks Accordion Toolbar */}
        <div className={styles.toolbar} style={{ paddingTop: 12, borderTop: "1px solid var(--sp-border)" }}>
          <div className={styles.filterGroup}>
            <button
              className={`${styles.filterChip} ${!onlyEnabled ? styles.filterChipActive : ""}`}
              onClick={() => setOnlyEnabled(false)}
            >
              전체 블록 {blocks.length}
            </button>
            <button
              className={`${styles.filterChip} ${onlyEnabled ? styles.filterChipActive : ""}`}
              onClick={() => setOnlyEnabled(true)}
            >
              켜짐 {blocks.filter((b) => b.enabled).length}
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 200px", minWidth: 0 }}>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}>
                <SearchIcon size={13} />
              </span>
              <input
                className={styles.searchInput}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="블록 검색..."
              />
            </div>
            <button
              className="btn btn-surface btn-sm"
              onClick={() => {
                const next: Record<number, boolean> = {};
                if (!anyOpen) {
                  for (const { b, idx } of visibleBlocks) {
                    if (b.marker === "none") next[idx] = true;
                  }
                }
                setOpenMap(next);
              }}
            >
              {anyOpen ? "모두 접기" : "모두 펼치기"}
            </button>
          </div>
        </div>

        <div className={styles.accordionList}>
          {visibleBlocks.map(({ b, idx }) => {
            const isMarker = b.marker !== "none";
            const isOpen = !isMarker && Boolean(openMap[idx]);
            const tok = isMarker ? 0 : estimateTokens(b.content);
            const preview = b.content.replace(/\s+/g, " ").trim();
            return (
              <div
                key={`${b.id}-${idx}`}
                className={`${styles.accItem} ${isOpen ? styles.accItemOpen : ""} ${!b.enabled ? styles.accItemDisabled : ""}`}
              >
                <div
                  className={styles.accRow}
                  style={{ cursor: isMarker ? "default" : "pointer" }}
                  onClick={() => {
                    if (!isMarker) setOpenMap((prev) => ({ ...prev, [idx]: !prev[idx] }));
                  }}
                >
                  <input
                    type="checkbox"
                    checked={b.enabled}
                    onClick={(ev) => ev.stopPropagation()}
                    onChange={(ev) => updateBlock(idx, { enabled: ev.target.checked })}
                  />
                  <span className={styles.indexPill}>#{idx + 1}</span>
                  <div className={styles.accMain}>
                    <span className={styles.accName}>{b.name}</span>
                    {isMarker ? (
                      <span className="badge badge-accent" style={{ flexShrink: 0 }}>자동 삽입: {b.marker}</span>
                    ) : (
                      <span className="badge" style={{ flexShrink: 0 }}>{b.role}</span>
                    )}
                    {!isMarker && typeof b.depth === "number" && (
                      <span className="badge" style={{ flexShrink: 0 }} title="대화 기록 사이에 들어가는 블록">
                        대화 속 {b.depth}
                      </span>
                    )}
                    {!isMarker && <span className={styles.accPreview}>{preview || "(비어 있음)"}</span>}
                  </div>
                  <div className={styles.accRight} onClick={(ev) => ev.stopPropagation()}>
                    {!isMarker && (
                      <span className="badge" style={{ fontFamily: "monospace", fontSize: 10.5 }}>
                        ~{tok}t
                      </span>
                    )}
                    <button className={styles.iconTiny} disabled={idx === 0} onClick={() => moveBlock(idx, -1)} title="위로">
                      ↑
                    </button>
                    <button
                      className={styles.iconTiny}
                      disabled={idx === blocks.length - 1}
                      onClick={() => moveBlock(idx, 1)}
                      title="아래로"
                    >
                      ↓
                    </button>
                    {!isMarker && (
                      <>
                        <button
                          className={styles.iconTiny}
                          onClick={() => setOpenMap((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                          title={isOpen ? "접기" : "펼치기"}
                        >
                          <ChevronDownIcon size={15} className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ""}`} />
                        </button>
                        <button
                          className={styles.iconTiny}
                          onClick={() => setBlocks((prev) => prev.filter((_, i) => i !== idx))}
                          title="블록 삭제"
                        >
                          <CloseIcon size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isOpen && (
                  <div className={styles.accBody}>
                    <div className={styles.twoCol}>
                      <div>
                        <label className={styles.label}>블록 이름</label>
                        <input
                          className="input"
                          value={b.name}
                          onChange={(ev) => updateBlock(idx, { name: ev.target.value })}
                        />
                      </div>
                      <div>
                        <label className={styles.label}>메시지 역할 (Role)</label>
                        <select
                          className="select"
                          value={b.role}
                          onChange={(ev) => updateBlock(idx, { role: ev.target.value as PromptBlock["role"] })}
                        >
                          <option value="system">system</option>
                          <option value="user">user</option>
                          <option value="assistant">assistant</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className={styles.label}>넣을 위치</label>
                      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <select
                          className="select"
                          value={typeof b.depth === "number" ? "depth" : "order"}
                          onChange={(ev) => updateBlock(idx, { depth: ev.target.value === "depth" ? 0 : null })}
                        >
                          <option value="order">블록 순서대로</option>
                          <option value="depth">대화 기록 사이 (최근 메시지 기준)</option>
                        </select>
                        {typeof b.depth === "number" && (
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={9999}
                            style={{ width: 90 }}
                            value={b.depth}
                            onChange={(ev) =>
                              updateBlock(idx, { depth: Math.max(0, Math.min(9999, Math.round(Number(ev.target.value) || 0))) })
                            }
                          />
                        )}
                      </div>
                      {typeof b.depth === "number" && (
                        <p className={styles.helper} style={{ margin: "4px 0 0" }}>
                          최근 메시지에서 {b.depth}개 위에 들어가요. 0이면 마지막 메시지 바로 뒤예요.
                        </p>
                      )}
                    </div>
                    <div>
                      <label className={styles.label}>
                        <span>프롬프트 내용</span>
                        <span className={styles.helper} style={{ margin: 0, fontFamily: "monospace" }}>
                          ~{tok.toLocaleString()} tok
                        </span>
                      </label>
                      <textarea
                        className="textarea"
                        rows={7}
                        value={b.content}
                        onChange={(ev) => updateBlock(idx, { content: ev.target.value })}
                        placeholder="프롬프트 지침을 입력하세요 ({{char}}, {{user}} 및 선택지 {{변수명}} 사용 가능)"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button className={styles.addDashedBtn} onClick={addBlock}>
          <PlusIcon size={15} />
          <span>지침 블록 추가하기</span>
        </button>
      </section>
    </div>
    </>
  );
}

/* ── 4. 글로벌 유저노트 편집기 ── */
function NotesEditor({
  notes,
  onRefresh,
  toast,
}: {
  notes: UserNote[];
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(notes[0]?.id ?? null);
  const selected = notes.find((n) => n.id === selectedId) ?? null;
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [globalEnabled, setGlobalEnabled] = useState(true);

  useEffect(() => {
    setTitle(selected?.title ?? "");
    setContent(selected?.content ?? "");
    setGlobalEnabled(selected?.globalEnabled ?? true);
  }, [selected?.id, selected?.updatedAt]);

  const handleSave = async () => {
    if (!content.trim()) {
      toast("유저노트 내용을 입력해 주세요.");
      return;
    }
    if (selected) {
      await api(`/api/user-notes/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: title.trim() || "글로벌 유저노트", content, globalEnabled }),
      });
      toast("글로벌 유저노트를 저장했어요!");
    } else {
      const created = await api<{ id: string }>("/api/user-notes", {
        method: "POST",
        body: JSON.stringify({ title: title.trim() || "새 글로벌 유저노트", content, globalEnabled }),
      });
      setSelectedId(created.id);
      toast("새 글로벌 유저노트를 만들었어요!");
    }
    await onRefresh();
  };

  return (
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <button className="btn btn-soft btn-sm" onClick={() => setSelectedId(null)}>
          <PlusIcon size={13} /> 새 글로벌 유저노트
        </button>
        {notes.length === 0 ? (
          <div className={styles.helper} style={{ padding: 12, textAlign: "center" }}>
            등록된 노트가 없어요
          </div>
        ) : (
          notes.map((n) => (
            <button
              key={n.id}
              onClick={() => setSelectedId(n.id)}
              className={`${styles.railItem} ${selectedId === n.id ? styles.railItemActive : ""}`}
            >
              <div className={styles.railTitleRow}>
                <span>{n.title}</span>
                {n.globalEnabled && <span className="badge badge-accent">기본 ON</span>}
              </div>
              <div className={styles.railSub}>{n.content}</div>
            </button>
          ))
        )}
      </aside>

      <section className={styles.editorCard}>
        <div className={styles.editorHeader}>
          <div>
            <h3 className={styles.editorTitle}>{selected ? selected.title : "새 글로벌 유저노트"}</h3>
            <div className={styles.helper} style={{ marginTop: 2 }}>
              방마다 뗐다 붙였다 할 수 있는 공용 지침 · ~{estimateTokens(content).toLocaleString()} tok
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {selected && (
              <button
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  const ok = await useSpoonStore.getState().askConfirm({
                    title: "글로벌 유저노트 삭제",
                    message: `"${selected.title}" 노트를 삭제할까요?`,
                    confirmText: "삭제",
                    danger: true,
                  });
                  if (!ok) return;
                  await api(`/api/user-notes/${selected.id}`, { method: "DELETE" });
                  setSelectedId(null);
                  await onRefresh();
                  toast("유저노트를 삭제했어요.");
                }}
              >
                <TrashIcon size={13} />
              </button>
            )}
            <button className="btn btn-primary btn-sm" onClick={() => void handleSave()}>
              저장하기
            </button>
          </div>
        </div>

        <div>
          <label className={styles.label}>노트 이름</label>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 문체 지침 / 상태창 양식 / 금지어" />
        </div>
        <div>
          <label className={styles.label}>지침 내용</label>
          <textarea
            className="textarea"
            rows={8}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="방마다 스위치로 간편하게 뗐다 붙였다 할 지침을 적어주세요."
          />
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          <input type="checkbox" checked={globalEnabled} onChange={(e) => setGlobalEnabled(e.target.checked)} />
          <span>앞으로 만드는 새 채팅방에 기본으로 붙이기</span>
        </label>
      </section>
    </div>
  );
}

/* ── 5. UI 컴포넌트 (JSX · HTML 리더) 편집기 + 라이브 미리보기 ── */
const TAG_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
/** Every `<Tag` and `</Tag` in a text (tag names hold only letters, digits, - and _, nothing to escape). */
const tagRefs = (tag: string) => new RegExp(`(</?)${tag}(?=[\\s/>])`, "g");

function UiComponentsEditor({
  components,
  onRefresh,
  toast,
}: {
  components: UiComponent[];
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(components[0]?.id ?? null);
  const selected = components.find((c) => c.id === selectedId) ?? null;

  const [name, setName] = useState("");
  const [tagName, setTagName] = useState("");
  const [kind, setKind] = useState<"html" | "jsx">("html");
  const [description, setDescription] = useState("");
  const [promptGuide, setPromptGuide] = useState("");
  const [templateCode, setTemplateCode] = useState("");
  const [globalEnabled, setGlobalEnabled] = useState(false);
  const [sampleOutput, setSampleOutput] = useState("");

  useEffect(() => {
    if (selected) {
      setName(selected.name);
      setTagName(selected.tagName);
      setKind(selected.kind);
      setDescription(selected.description);
      setPromptGuide(selected.promptGuide);
      setTemplateCode(selected.templateCode);
      setGlobalEnabled(selected.globalEnabled);
      if (selected.tagName === "Status") {
        setSampleOutput('<Status time="오후 9:30" location="서재 창가" mood="묘한 긴장감" affinity="64" />');
      } else if (selected.tagName === "Message") {
        setSampleOutput('<Message sender="헤르메스" time="22:14">지금 창문 밖 좀 봐봐. 별빛이 장난 아니야.</Message>');
      } else if (selected.tagName === "MoodCard") {
        setSampleOutput('<MoodCard name="헤르메스" surface="장난스럽게 웃는 중" thought="사실 네가 이 길로 오길 계속 기다렸는데." />');
      } else {
        setSampleOutput(`<${selected.tagName} title="예시" value="테스트">본문 내용</${selected.tagName}>`);
      }
    } else {
      setName("");
      setTagName("CustomBox");
      setKind("html");
      setDescription("");
      setPromptGuide(
        `### <CustomBox /> — HTML 상태 카드\n매 답변 마지막에 아래 형식으로 출력하세요:\n<CustomBox title="현재 상태" note="한 줄 메모" />`
      );
      setTemplateCode(
        `<style>\n.box{border-radius:12px;padding:12px 14px;background:var(--card-bg);border:1px solid var(--card-border)}\n.t{font-size:11px;color:var(--accent);font-weight:800}\n.n{font-size:13px;margin-top:4px}\n</style>\n<div class="box"><div class="t">{{title}}</div><div class="n">{{note}}</div></div>`
      );
      setGlobalEnabled(false);
      setSampleOutput('<CustomBox title="현재 상태" note="새 HTML 컴포넌트 미리보기입니다!" />');
    }
  }, [selected?.id, selected?.updatedAt]);

  // The example below follows the tag name: renaming the tag renames it in the example too.
  const prevTag = useRef(tagName);
  useEffect(() => {
    if (!TAG_NAME_RE.test(tagName)) return;
    const prev = prevTag.current;
    prevTag.current = tagName;
    if (prev && prev !== tagName) {
      setSampleOutput((cur) => cur.replace(tagRefs(prev), `$1${tagName}`));
    }
  }, [tagName]);

  /** An example tag with every value the template uses, so the preview shows something right away. */
  const makeSample = () => {
    const t = TAG_NAME_RE.test(tagName) ? tagName : "CustomBox";
    let keys: string[] = [];
    let withChildren = false;
    if (kind === "html") {
      keys = [...templateCode.matchAll(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g)].map((m) => m[1]);
      withChildren = !templateCode.trim() || keys.some((k) => k.toLowerCase() === "children");
    } else {
      const params = /function\s+\w*\s*\(\s*\{([^}]*)\}/.exec(templateCode)?.[1] ?? "";
      keys = params.split(",").map((x) => x.split(/[=:]/)[0].trim()).filter((k) => /^[A-Za-z_]\w*$/.test(k));
      withChildren = keys.includes("children");
    }
    const attrs = [...new Set(keys.filter((k) => k.toLowerCase() !== "children"))].map((k) => ` ${k}="예시 ${k}"`).join("");
    setSampleOutput(withChildren ? `<${t}${attrs}>본문 예시</${t}>` : `<${t}${attrs} />`);
  };

  // HTML pasted as it is (no tag, no ```html fence) is previewed as an HTML card.
  const previewContent = useMemo(() => {
    const text = sampleOutput.trim();
    const t = TAG_NAME_RE.test(tagName) ? tagName : "CustomBox";
    if (!text || text.includes("```") || tagRefs(t).test(text)) return sampleOutput;
    return /<[a-z][^>]*>/i.test(text) ? "```html\n" + text + "\n```" : sampleOutput;
  }, [sampleOutput, tagName]);

  const draftComponent: UiComponent = useMemo(
    () => ({
      id: selected?.id ?? "preview",
      name: name || "미리보기",
      tagName: tagName || "CustomBox",
      kind,
      description,
      promptGuide,
      templateCode,
      globalEnabled,
      createdAt: "",
      updatedAt: "",
    }),
    [selected?.id, name, tagName, kind, description, promptGuide, templateCode, globalEnabled]
  );

  const handleSave = async () => {
    const cleanTag = tagName.trim();
    if (!name.trim() || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(cleanTag)) {
      toast("컴포넌트 이름과 영문 태그명(예: Status, MoodCard)을 올바르게 입력해 주세요.");
      return;
    }
    const payload = {
      name: name.trim(),
      tagName: cleanTag,
      kind,
      description: description.trim(),
      promptGuide,
      templateCode,
      globalEnabled,
    };
    if (selected) {
      await api(`/api/ui-components/${selected.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      toast("UI 컴포넌트를 저장했어요!");
    } else {
      const created = await api<{ id: string }>("/api/ui-components", { method: "POST", body: JSON.stringify(payload) });
      setSelectedId(created.id);
      toast("새 UI 컴포넌트를 만들었어요!");
    }
    await onRefresh();
  };

  return (
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <button className="btn btn-soft btn-sm" onClick={() => setSelectedId(null)}>
          <PlusIcon size={13} /> 새 UI 컴포넌트
        </button>
        {components.map((c) => (
          <button
            key={c.id}
            onClick={() => setSelectedId(c.id)}
            className={`${styles.railItem} ${selectedId === c.id ? styles.railItemActive : ""}`}
          >
            <div className={styles.railTitleRow}>
              <span>{c.name}</span>
              <span className={`badge ${c.kind === "jsx" ? "badge-accent" : ""}`}>{c.kind.toUpperCase()}</span>
            </div>
            <div className={styles.railSub}>{`<${c.tagName} /> · ${c.description || "커스텀 UI"}`}</div>
          </button>
        ))}
      </aside>

      <section className={styles.editorCard}>
        <div className={styles.editorHeader}>
          <div>
            <h3 className={styles.editorTitle}>{selected ? `${selected.name} (<${selected.tagName} />)` : "새 UI 컴포넌트 만들기"}</h3>
            <div className={styles.helper} style={{ marginTop: 2 }}>
              안전한 격리 샌드박스에서 JSX·HTML 상태창/문자/카드를 실시간 렌더링해요 · 지침 ~{estimateTokens(promptGuide)} tok
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {selected && (
              <button
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  const ok = await useSpoonStore.getState().askConfirm({
                    title: "UI 컴포넌트 삭제",
                    message: `"${selected.name}" 컴포넌트를 삭제할까요?`,
                    confirmText: "삭제",
                    danger: true,
                  });
                  if (!ok) return;
                  await api(`/api/ui-components/${selected.id}`, { method: "DELETE" });
                  setSelectedId(null);
                  await onRefresh();
                  toast("컴포넌트를 삭제했어요.");
                }}
              >
                <TrashIcon size={13} />
              </button>
            )}
            <button className="btn btn-primary btn-sm" onClick={() => void handleSave()}>
              저장하기
            </button>
          </div>
        </div>

        <div className={styles.infoBanner}>
          <CodeIcon size={17} />
          <div>
            <strong>HTML · JSX 컴포넌트 모두 지원!</strong>
            등록한 컴포넌트는 채팅방의 <b>대화 설정 → 유저노트 · UI 컴포넌트</b>에서 방마다 스위치로 켜고 끌 수 있어요. HTML 형식은 <code>{"{{속성명}}"}</code> 치환 템플릿이나, 렌더 코드를 비워두고 AI가 매 턴 <code>```html</code> 카드를 직접 출력하게 할 수도 있습니다.
          </div>
        </div>

        <div className={styles.threeCol}>
          <div>
            <label className={styles.label}>컴포넌트 이름</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: Status, Message" />
          </div>
          <div>
            <label className={styles.label}>태그 이름 (영문)</label>
            <input
              className="input"
              style={{ fontFamily: "monospace" }}
              value={tagName}
              onChange={(e) => setTagName(e.target.value)}
              placeholder="예: Status"
            />
          </div>
          <div>
            <label className={styles.label}>렌더 방식</label>
            <div className={styles.seg2}>
              <button className={`${styles.segBtn} ${kind === "html" ? styles.segActive : ""}`} onClick={() => setKind("html")}>
                HTML 템플릿
              </button>
              <button className={`${styles.segBtn} ${kind === "jsx" ? styles.segActive : ""}`} onClick={() => setKind("jsx")}>
                JSX 컴포넌트
              </button>
            </div>
          </div>
        </div>

        <div>
          <label className={styles.label}>한 줄 설명</label>
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="방 설정 목록에 표시될 짧은 설명" />
        </div>

        <div>
          <label className={styles.label}>
            <span>AI 출력 지침 (방에서 이 컴포넌트를 켜면 프롬프트에 자동 주입)</span>
            <span className={styles.helper} style={{ margin: 0, fontFamily: "monospace" }}>
              ~{estimateTokens(promptGuide)} tok
            </span>
          </label>
          <textarea
            className="textarea"
            rows={4}
            value={promptGuide}
            onChange={(e) => setPromptGuide(e.target.value)}
            placeholder="AI에게 매 턴 어떤 태그/HTML 형식으로 출력할지 지시하세요."
          />
        </div>

        <div>
          <label className={styles.label}>
            <span>{kind === "jsx" ? `JSX 컴포넌트 코드 (function ${tagName || "Component"}(props) { ... })` : "HTML + CSS 템플릿 코드 (비워두면 태그 내부 HTML 직접 렌더)"}</span>
          </label>
          <textarea
            className="textarea"
            rows={9}
            style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: 12 }}
            value={templateCode}
            onChange={(e) => setTemplateCode(e.target.value)}
            placeholder={
              kind === "jsx"
                ? `function ${tagName || "Status"}({ time, mood }) {\n  return <div>{time} · {mood}</div>;\n}`
                : `<style>.card{padding:12px;border-radius:12px;background:var(--card-bg);border:1px solid var(--card-border)}</style>\n<div class="card">{{children}}</div>`
            }
          />
          <p className={styles.helper}>
            테마 자동 연동 CSS 변수: <code>--card-bg</code>, <code>--card-border</code>, <code>--text-main</code>, <code>--text-muted</code>, <code>--accent</code>, <code>--bar-bg</code>
          </p>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          <input type="checkbox" checked={globalEnabled} onChange={(e) => setGlobalEnabled(e.target.checked)} />
          <span>앞으로 만드는 새 채팅방에 기본으로 켜두기</span>
        </label>

        {/* Live Sandbox Preview */}
        <div className={styles.choiceCard}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>실시간 샌드박스 미리보기</strong>
            <button type="button" className="btn btn-surface btn-sm" onClick={makeSample} title="템플릿에 쓰인 값으로 예시 태그를 만들어요">
              예시 만들기
            </button>
          </div>
          <p className={styles.helper} style={{ margin: 0 }}>
            AI가 쓸 태그를 넣어 보면 아래에 그려져요. HTML을 그대로 붙여 넣어도 미리 볼 수 있어요.
          </p>
          <textarea
            className="textarea"
            rows={2}
            style={{ fontFamily: "monospace", fontSize: 12 }}
            value={sampleOutput}
            onChange={(e) => setSampleOutput(e.target.value)}
            placeholder={`<${tagName || "Status"} ... /> 또는 \`\`\`html ... \`\`\``}
          />
          <div
            style={{
              padding: 12,
              borderRadius: 12,
              background: "var(--sp-card)",
              border: "1px solid var(--sp-border)",
            }}
          >
            <MessageRenderer
              content={previewContent}
              highlightDialogue={false}
              uiComponents={[draftComponent]}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

/* ── 6. 정규식 (Regex) 편집기 + 실시간 테스트 ── */
const PLACEMENT_LABEL: Record<RegexRule["placement"], string> = { all: "모든 메시지", ai: "AI 답변만", user: "내 메시지만" };
const SCOPE_LABEL: Record<RegexRule["scope"], string> = { display: "화면 표시", prompt: "AI 전송", both: "둘 다" };

function RegexEditor({
  rules,
  onRefresh,
  toast,
}: {
  rules: RegexRule[];
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const presets = useSpoonStore((s) => s.presets);
  const fileRef = useRef<HTMLInputElement>(null);

  // Rules from one file stay together in a group; rules made here have no group.
  const groups = useMemo(() => {
    const map = new Map<string, RegexRule[]>();
    for (const r of rules) {
      if (!r.group) continue;
      if (!map.has(r.group)) map.set(r.group, []);
      map.get(r.group)!.push(r);
    }
    return [...map.entries()].map(([name, list]) => ({ name, list }));
  }, [rules]);
  const ownRules = useMemo(() => rules.filter((r) => !r.group), [rules]);

  const [selectedGroup, setSelectedGroup] = useState<string | null>(() =>
    ownRules.length === 0 && groups.length > 0 ? groups[0].name : null
  );
  const [selectedId, setSelectedId] = useState<string | null>(() => ownRules[0]?.id ?? null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const selected = rules.find((r) => r.id === selectedId) ?? null;
  const groupView = selectedGroup !== null ? groups.find((g) => g.name === selectedGroup) ?? null : null;

  const [name, setName] = useState("");
  const [pattern, setPattern] = useState("");
  const [replacement, setReplacement] = useState("");
  const [flags, setFlags] = useState("g");
  const [scope, setScope] = useState<RegexRule["scope"]>("display");
  const [placement, setPlacement] = useState<RegexRule["placement"]>("all");
  const [minDepth, setMinDepth] = useState("");
  const [maxDepth, setMaxDepth] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [testInput, setTestInput] = useState("<thinking>속마음 테스트</thinking>\n안녕하세요, \"테스트 대사\"입니다.");

  useEffect(() => {
    setName(selected?.name ?? "");
    setPattern(selected?.pattern ?? "");
    setReplacement(selected?.replacement ?? "");
    setFlags(selected?.flags ?? "g");
    setScope(selected?.scope ?? "display");
    setPlacement(selected?.placement ?? "all");
    setMinDepth(selected?.minDepth != null ? String(selected.minDepth) : "");
    setMaxDepth(selected?.maxDepth != null ? String(selected.maxDepth) : "");
    setEnabled(selected?.enabled ?? true);
  }, [selected?.id]);

  const previewOutput = useMemo(() => {
    if (!pattern.trim()) return testInput;
    return applyRegexRules(testInput, [{ pattern, replacement, flags, enabled: true }]);
  }, [testInput, pattern, replacement, flags]);

  const pickRule = (id: string | null) => {
    setSelectedGroup(null);
    setSelectedId(id);
  };

  const handleSave = async () => {
    if (!name.trim() || !pattern.trim()) {
      toast("규칙 이름과 찾을 패턴(정규식)을 입력해 주세요.");
      return;
    }
    try {
      new RegExp(pattern, flags);
    } catch {
      toast("정규식 문법이 올바르지 않아요. 패턴을 확인해 주세요.");
      return;
    }
    const depth = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v) || 0)));
    const payload = {
      name: name.trim(),
      pattern,
      replacement,
      flags: flags || "g",
      scope,
      placement,
      minDepth: depth(minDepth),
      maxDepth: depth(maxDepth),
      enabled,
    };
    if (selected) {
      await api(`/api/regex/${selected.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      toast("정규식 규칙을 저장했어요!");
    } else {
      const created = await api<{ id: string }>("/api/regex", { method: "POST", body: JSON.stringify(payload) });
      setSelectedId(created.id);
      toast("새 정규식 규칙을 추가했어요!");
    }
    await onRefresh();
  };

  const importFile = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await api<{ kind: string; name: string; details: string }>("/api/transfer/import", { method: "POST", body: fd });
      toast(`${res.name}: ${res.details}`);
      if (res.kind === "regex") {
        await onRefresh();
        setSelectedGroup(res.name);
        setSelectedId(null);
      } else {
        await useSpoonStore.getState().bootstrap();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "가져오지 못했어요");
    }
  };

  const ruleRow = (r: RegexRule, inGroup: boolean) => (
    <div
      key={r.id}
      onClick={() => pickRule(r.id)}
      className={`${styles.railItem} ${selectedGroup === null && selectedId === r.id ? styles.railItemActive : ""}`}
      style={{ cursor: "pointer", marginLeft: inGroup ? 14 : 0, padding: inGroup ? "7px 10px" : undefined }}
    >
      <div className={styles.railTitleRow}>
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: inGroup ? 12 : undefined }}>
          {r.name}
        </span>
        <input
          type="checkbox"
          checked={r.enabled}
          onClick={(e) => e.stopPropagation()}
          onChange={async (e) => {
            await api(`/api/regex/${r.id}`, { method: "PATCH", body: JSON.stringify({ enabled: e.target.checked }) });
            await onRefresh();
          }}
        />
      </div>
      {!inGroup && (
        <div className={styles.railSub}>
          {SCOPE_LABEL[r.scope]} · {r.pattern}
        </div>
      )}
    </div>
  );

  const presetName = (id: string | null) => (id ? presets.find((p) => p.id === id)?.name ?? "지워진 프리셋" : null);

  return (
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn btn-soft btn-sm" style={{ flex: 1 }} onClick={() => pickRule(null)}>
            <PlusIcon size={13} /> 새 규칙
          </button>
          <button className="btn btn-surface btn-sm" style={{ flex: 1 }} onClick={() => fileRef.current?.click()} title="실리태번·마리나라 정규식 파일(.json)">
            <UploadIcon size={13} /> 파일 가져오기
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importFile(f);
            }}
          />
        </div>

        {rules.length === 0 && (
          <div className={styles.helper} style={{ padding: 12, textAlign: "center" }}>
            등록된 정규식이 없어요
          </div>
        )}

        {groups.map((g) => {
          const open = Boolean(openGroups[g.name]);
          const on = g.list.filter((r) => r.enabled).length;
          const tied = presetName(g.list[0]?.presetId ?? null);
          return (
            <div key={g.name} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div
                className={`${styles.railItem} ${selectedGroup === g.name ? styles.railItemActive : ""}`}
                style={{ cursor: "pointer" }}
                onClick={() => {
                  setSelectedGroup(g.name);
                  setOpenGroups((prev) => ({ ...prev, [g.name]: !prev[g.name] }));
                }}
              >
                <div className={styles.railTitleRow}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, minWidth: 0 }}>
                    <span style={{ display: "inline-flex", flexShrink: 0, transform: open ? undefined : "rotate(-90deg)", transition: "transform 0.15s" }}>
                      <ChevronDownIcon size={13} />
                    </span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>
                  </span>
                  <span className="badge" style={{ flexShrink: 0 }}>
                    {on}/{g.list.length}
                  </span>
                </div>
                <div className={styles.railSub}>{tied ? `「${tied}」 쓰는 방에서만` : "모든 방에 적용"}</div>
              </div>
              {open && g.list.map((r) => ruleRow(r, true))}
            </div>
          );
        })}

        {groups.length > 0 && ownRules.length > 0 && (
          <div className={styles.railSub} style={{ padding: "8px 4px 2px", fontWeight: 700 }}>
            내가 만든 규칙
          </div>
        )}
        {ownRules.map((r) => ruleRow(r, false))}
      </aside>

      {groupView ? (
        <RegexGroupPanel
          group={groupView.name}
          list={groupView.list}
          onRefresh={onRefresh}
          toast={toast}
          onRenamed={(next) => setSelectedGroup(next)}
          onDeleted={() => {
            setSelectedGroup(null);
            setSelectedId(null);
          }}
        />
      ) : (
        <section className={styles.editorCard}>
          <div className={styles.editorHeader}>
            <h3 className={styles.editorTitle}>{selected ? selected.name : "새 정규식 등록"}</h3>
            <div style={{ display: "flex", gap: 6 }}>
              {selected && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const ok = await useSpoonStore.getState().askConfirm({
                      title: "정규식 삭제",
                      message: `"${selected.name}" 정규식 규칙을 삭제할까요?`,
                      confirmText: "삭제",
                      danger: true,
                    });
                    if (!ok) return;
                    await api(`/api/regex/${selected.id}`, { method: "DELETE" });
                    setSelectedId(null);
                    await onRefresh();
                    toast("정규식 규칙을 삭제했어요.");
                  }}
                >
                  <TrashIcon size={13} />
                </button>
              )}
              <button className="btn btn-primary btn-sm" onClick={() => void handleSave()}>
                저장하기
              </button>
            </div>
          </div>

          {selected?.group && (
            <p className={styles.helper} style={{ margin: 0 }}>
              「{selected.group}」 묶음의 규칙이에요. 적용할 프리셋은 왼쪽 묶음 이름을 눌러 정해요.
            </p>
          )}

          <div className={styles.twoCol}>
            <div>
              <label className={styles.label}>규칙 이름</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 생각 태그 숨기기" />
            </div>
            <div>
              <label className={styles.label}>적용 범위</label>
              <select className="select" value={scope} onChange={(e) => setScope(e.target.value as RegexRule["scope"])}>
                <option value="display">화면 표시만 (권장)</option>
                <option value="prompt">AI에게 보낼 때만</option>
                <option value="both">화면 표시 + AI 전송 둘 다</option>
              </select>
            </div>
          </div>

          <div className={styles.twoCol}>
            <div>
              <label className={styles.label}>찾을 패턴 (정규식)</label>
              <input
                className="input"
                style={{ fontFamily: "monospace" }}
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="예: <thinking>[\s\S]*?</thinking>"
              />
            </div>
            <div>
              <label className={styles.label}>플래그</label>
              <input className="input" style={{ fontFamily: "monospace" }} value={flags} onChange={(e) => setFlags(e.target.value)} placeholder="g, gi, gm" />
            </div>
          </div>

          <div>
            <label className={styles.label}>바꿀 내용 (비워두면 해당 부분 제거)</label>
            <textarea
              className="textarea"
              rows={3}
              style={{ fontFamily: "monospace" }}
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              placeholder="치환할 문자열 또는 HTML ($1, $2 그룹 참조 가능)"
            />
          </div>

          <div className={styles.twoCol}>
            <div>
              <label className={styles.label}>적용할 메시지</label>
              <select className="select" value={placement} onChange={(e) => setPlacement(e.target.value as RegexRule["placement"])}>
                <option value="all">모든 메시지</option>
                <option value="ai">AI 답변만</option>
                <option value="user">내 메시지만</option>
              </select>
            </div>
            <div>
              <label className={styles.label}>최근 메시지 기준 범위 (비우면 전부)</label>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input className="input" type="number" min={0} value={minDepth} onChange={(e) => setMinDepth(e.target.value)} placeholder="부터" />
                <span className={styles.helper}>~</span>
                <input className="input" type="number" min={0} value={maxDepth} onChange={(e) => setMaxDepth(e.target.value)} placeholder="까지" />
              </div>
            </div>
          </div>
          {(minDepth.trim() !== "" || maxDepth.trim() !== "") && (
            <p className={styles.helper} style={{ margin: 0 }}>
              가장 최근 메시지가 0이에요. 예: 2부터면 최근 두 메시지는 빼고, 0~2면 최근 세 메시지에만 적용해요.
            </p>
          )}

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>이 규칙 활성화</span>
          </label>

          <div className={styles.choiceCard}>
            <strong style={{ fontSize: 13 }}>실시간 적용 미리보기</strong>
            <textarea className="textarea" rows={2} value={testInput} onChange={(e) => setTestInput(e.target.value)} />
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                background: "var(--sp-card)",
                border: "1px solid var(--sp-border)",
                fontSize: 12.5,
                whiteSpace: "pre-wrap",
                minHeight: 42,
              }}
            >
              {previewOutput || "(결과가 비어 있어요)"}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/** One group (one imported file): which preset it belongs to, on/off for all, rename, delete. */
function RegexGroupPanel({
  group,
  list,
  onRefresh,
  toast,
  onRenamed,
  onDeleted,
}: {
  group: string;
  list: RegexRule[];
  onRefresh: () => Promise<void>;
  toast: (m: string) => void;
  onRenamed: (next: string) => void;
  onDeleted: () => void;
}) {
  const { presets, askConfirm } = useSpoonStore();
  const [rename, setRename] = useState(group);
  useEffect(() => setRename(group), [group]);
  const presetId = list[0]?.presetId ?? null;
  const on = list.filter((r) => r.enabled).length;
  const count = (s: RegexRule["scope"]) => list.filter((r) => r.scope === s).length;
  const aiOnly = list.filter((r) => r.placement === "ai").length;

  const patch = async (body: Record<string, unknown>, msg: string) => {
    try {
      await api("/api/regex-groups", { method: "PATCH", body: JSON.stringify({ group, ...body }) });
      await onRefresh();
      toast(msg);
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : "저장하지 못했어요");
      return false;
    }
  };

  return (
    <section className={styles.editorCard}>
      <div className={styles.editorHeader}>
        <h3 className={styles.editorTitle}>{group}</h3>
        <button
          className="btn btn-danger btn-sm"
          onClick={async () => {
            const ok = await askConfirm({
              title: "묶음 삭제",
              message: `「${group}」 묶음의 규칙 ${list.length}개를 모두 지울까요? 파일을 다시 가져오면 되살릴 수 있어요.`,
              confirmText: "모두 삭제",
              danger: true,
            });
            if (!ok) return;
            await api(`/api/regex-groups?group=${encodeURIComponent(group)}`, { method: "DELETE" });
            onDeleted();
            await onRefresh();
            toast("묶음을 지웠어요.");
          }}
        >
          <TrashIcon size={13} /> 묶음 삭제
        </button>
      </div>

      <p className={styles.helper} style={{ margin: 0 }}>
        규칙 {list.length}개 · 켜짐 {on}개 · {SCOPE_LABEL.display} {count("display")} · {SCOPE_LABEL.prompt} {count("prompt")} ·{" "}
        {SCOPE_LABEL.both} {count("both")}
        {aiOnly > 0 && ` · ${PLACEMENT_LABEL.ai} ${aiOnly}`}
      </p>

      <div>
        <label className={styles.label}>적용할 방</label>
        <select
          className="select"
          value={presetId ?? ""}
          onChange={(e) =>
            void patch(
              { presetId: e.target.value || null },
              e.target.value ? "이 프리셋을 쓰는 방에서만 적용해요" : "모든 방에 적용해요"
            )
          }
        >
          <option value="">모든 방 (프리셋 상관없이)</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              「{p.name}」 쓰는 방에서만
            </option>
          ))}
        </select>
        <p className={styles.helper} style={{ margin: "6px 0 0" }}>
          프리셋과 같이 쓰는 정규식이라면 그 프리셋을 고르세요. 다른 프리셋을 쓰는 방에는 영향이 없어요.
        </p>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button className="btn btn-surface btn-sm" disabled={on === list.length} onClick={() => void patch({ enabled: true }, "묶음의 규칙을 모두 켰어요")}>
          모두 켜기
        </button>
        <button className="btn btn-surface btn-sm" disabled={on === 0} onClick={() => void patch({ enabled: false }, "묶음의 규칙을 모두 껐어요")}>
          모두 끄기
        </button>
      </div>

      <div>
        <label className={styles.label}>묶음 이름</label>
        <div style={{ display: "flex", gap: 6 }}>
          <input className="input" value={rename} onChange={(e) => setRename(e.target.value)} />
          <button
            className="btn btn-surface btn-sm"
            disabled={!rename.trim() || rename.trim() === group}
            onClick={async () => {
              const next = rename.trim();
              if (await patch({ rename: next }, "묶음 이름을 바꿨어요")) onRenamed(next);
            }}
          >
            바꾸기
          </button>
        </div>
        <p className={styles.helper} style={{ margin: "6px 0 0" }}>
          같은 이름의 파일을 다시 가져오면 이 묶음이 새 내용으로 바뀌어요. 프리셋 연결은 그대로 남아요.
        </p>
      </div>
    </section>
  );
}
