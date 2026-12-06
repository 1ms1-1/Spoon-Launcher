import React, { useEffect, useRef, useState } from "react";
import { estimateTokens, usdToKrw, type ChatMode } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { CharacterCardArt } from "../components/CharacterAvatar";
import { SandboxHtmlFrame } from "../components/SandboxComponentFrame";
import { AppearanceField } from "../components/AppearanceField";
import {
  PATCH_FIELD_LABELS,
  StudioCoachPanel,
  type ConsultCard,
  type ConsultPatch,
} from "../components/StudioCoachPanel";
import {
  BookOpenIcon,
  CodeIcon,
  DownloadIcon,
  MenuIcon,
  MessageCircleIcon,
  PlusIcon,
  SendIcon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
} from "../components/Icons";
import styles from "./SubPage.module.css";

export function StudioPage() {
  const {
    characters,
    models,
    settings,
    editingCharacterId,
    setEditingCharacterId,
    refreshCharacters,
    refreshLedger,
    startChatWithCharacter,
    setMobileMenuOpen,
    setPage,
    toast,
    askConfirm,
    refreshLibrary,
  } = useSpoonStore();

  const editing = editingCharacterId ? characters.find((c) => c.id === editingCharacterId) : null;

  const [tab, setTab] = useState<"basic" | "detail" | "first" | "looks">("basic");
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [creatorNotes, setCreatorNotes] = useState("");
  const [appearance, setAppearance] = useState("");
  const [previewIntro, setPreviewIntro] = useState(false);
  const [personality, setPersonality] = useState("");
  const [scenario, setScenario] = useState("");
  const [firstMessage, setFirstMessage] = useState("");
  const [alternateGreetings, setAlternateGreetings] = useState<string[]>([]);
  const [tagsText, setTagsText] = useState("");
  const [defaultMode, setDefaultMode] = useState<ChatMode>("rp");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [accentColor, setAccentColor] = useState("#355070");
  const [aiIdea, setAiIdea] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);

  // AI 제작 상담실 상태
  const [coachOpen, setCoachOpen] = useState(true);
  const [mobileView, setMobileView] = useState<"editor" | "coach">("editor");
  const [coachModelId, setCoachModelId] = useState<string>("");
  const imgRef = useRef<HTMLInputElement>(null);
  const replaceCardRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const def = models.find((m) => m.isDefaultChat) ?? models[0];
    if (def?.id && !coachModelId) setCoachModelId(def.id);
  }, [models, coachModelId]);

  useEffect(() => {
    if (editing) {
      setName(editing.name);
      setTagline(editing.tagline);
      setDescription(editing.description);
      setCreatorNotes(editing.creatorNotes ?? "");
      setAppearance(editing.appearance ?? "");
      setPersonality(editing.personality);
      setScenario(editing.scenario);
      setFirstMessage(editing.firstMessage);
      setAlternateGreetings(editing.alternateGreetings ?? []);
      setTagsText(editing.tags.join(", "));
      setDefaultMode(editing.defaultMode);
      setAvatarUrl(editing.avatarUrl);
      setAccentColor(editing.accentColor);
    } else {
      setName("");
      setTagline("");
      setDescription("");
      setCreatorNotes("");
      setAppearance("");
      setPersonality("");
      setScenario("");
      setFirstMessage("");
      setAlternateGreetings([]);
      setTagsText("");
      setDefaultMode("rp");
      setAvatarUrl(null);
      setAccentColor("#355070");
    }
  }, [editing?.id, editing?.updatedAt]);


  const totalTokens = estimateTokens(
    `${name}\n${description}\n${personality}\n${scenario}\n${firstMessage}\n${alternateGreetings.join("\n")}`
  );

  const handleImageUpload = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await api<{ url: string }>("/api/assets", { method: "POST", body: fd });
    setAvatarUrl(res.url);
    toast("프로필 이미지를 올렸어요!");
  };

  const handleReplaceCardFile = async (file: File) => {
    if (!editing) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("replaceCharacterId", editing.id);
    try {
      const res = await api<{ name: string; details: string }>("/api/transfer/import", {
        method: "POST",
        body: fd,
      });
      await Promise.all([refreshCharacters(), refreshLibrary()]);
      toast(`${res.name} · ${res.details}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "봇카드 교체 실패");
    }
  };

  const handleAiDraft = async () => {
    if (!aiIdea.trim()) {
      toast("만들고 싶은 캐릭터 아이디어를 한 줄 적어주세요!");
      return;
    }
    setDrafting(true);
    try {
      const draft = await api<Record<string, unknown>>("/api/studio/draft", {
        method: "POST",
        body: JSON.stringify({ idea: aiIdea, mode: defaultMode, modelConfigId: coachModelId || undefined }),
      });
      setName(String(draft.name || ""));
      setTagline(String(draft.tagline || ""));
      setDescription(String(draft.description || ""));
      setPersonality(String(draft.personality || ""));
      setScenario(String(draft.scenario || ""));
      setFirstMessage(String(draft.firstMessage || ""));
      if (Array.isArray(draft.tags)) setTagsText(draft.tags.map(String).join(", "));
      await refreshLedger();
      toast("AI가 캐릭터 카드 초안을 작성했어요! 마음에 맞게 다듬어 보세요.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "초안 생성 실패");
    } finally {
      setDrafting(false);
    }
  };

  const handleSave = async (startAfter: boolean) => {
    if (!name.trim()) {
      toast("캐릭터 이름을 입력해 주세요.");
      return;
    }
    setSaving(true);
    try {
      const cleanedAlts = alternateGreetings.map((g) => g.trim()).filter(Boolean);
      const payload = {
        name: name.trim(),
        tagline: tagline.trim(),
        description,
        creatorNotes,
        appearance,
        personality,
        scenario,
        firstMessage,
        alternateGreetings: cleanedAlts,
        tags: tagsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        defaultMode,
        avatarUrl,
        accentColor,
      };
      let savedId = editing?.id ?? "";
      if (editing) {
        await api(`/api/characters/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        toast("캐릭터 카드를 수정했어요!");
      } else {
        const created = await api<{ id: string }>("/api/characters", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        savedId = created.id;
        // The new card's consult conversation stays with it when it's opened for editing later.
        await api(`/api/studio/consult-sessions/new/copy`, {
          method: "POST",
          body: JSON.stringify({ to: `char:${created.id}` }),
        }).catch(() => undefined);
        toast("새 캐릭터 카드를 만들었어요!");
      }
      await refreshCharacters();
      if (startAfter && savedId) {
        await startChatWithCharacter(savedId, defaultMode);
      }
    } finally {
      setSaving(false);
    }
  };

  // Alternate greetings helpers
  const addAlternateGreeting = () => {
    setAlternateGreetings((prev) => [...prev, ""]);
  };

  const updateAlternateGreeting = (idx: number, val: string) => {
    setAlternateGreetings((prev) => prev.map((g, i) => (i === idx ? val : g)));
  };

  const removeAlternateGreeting = (idx: number) => {
    setAlternateGreetings((prev) => prev.filter((_, i) => i !== idx));
  };

  const moveAlternateGreeting = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= alternateGreetings.length) return;
    setAlternateGreetings((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const promoteToPrimaryGreeting = (idx: number) => {
    const picked = alternateGreetings[idx];
    const oldFirst = firstMessage;
    setFirstMessage(picked);
    setAlternateGreetings((prev) => prev.map((g, i) => (i === idx ? oldFirst : g)));
    toast(`대체 첫인사 #${idx + 1}을(를) 기본 첫인사로 바꿨어요!`);
  };

  // AI 제작 상담실: the card it sees, and where its suggested edits land.
  const coachSessionKey = editing ? `char:${editing.id}` : "new";
  const coachCard: ConsultCard = {
    name,
    tagline,
    defaultMode,
    description,
    personality,
    scenario,
    firstMessage,
    alternateGreetings,
    tags: tagsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };

  const applyConsultPatch = (patch: ConsultPatch) => {
    if (patch.field === "description") {
      setDescription(patch.value);
      setTab("basic");
    } else if (patch.field === "tagline") {
      setTagline(patch.value);
      setTab("basic");
    } else if (patch.field === "personality") {
      setPersonality(patch.value);
      setTab("detail");
    } else if (patch.field === "scenario") {
      setScenario(patch.value);
      setTab("detail");
    } else if (patch.field === "firstMessage") {
      setFirstMessage(patch.value);
      setTab("first");
    } else if (patch.field === "addAlternateGreeting") {
      setAlternateGreetings((prev) => [...prev, patch.value]);
      setTab("first");
    }
    toast(`"${PATCH_FIELD_LABELS[patch.field] ?? patch.field}"에 바로 반영했어요! (저장 버튼을 눌러 확정하세요)`);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)}>
            <MenuIcon size={18} />
          </button>
          <SparklesIcon size={18} />
          <h1>{editing ? `캐릭터 편집 · ${editing.name}` : "봇카드 만들기"}</h1>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className={`btn btn-sm desktop-only ${coachOpen ? "btn-soft" : "btn-surface"}`}
            onClick={() => setCoachOpen((v) => !v)}
            title="AI와 티키타카하며 봇카드를 다듬는 상담창 열기/닫기"
          >
            <MessageCircleIcon size={14} />
            <span>AI 제작 상담실</span>
          </button>
          {editing && (
            <>
              <input
                ref={replaceCardRef}
                type="file"
                accept=".png,.json,.charx"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleReplaceCardFile(f);
                  e.target.value = "";
                }}
              />
              <button
                className="btn btn-surface btn-sm"
                onClick={() => replaceCardRef.current?.click()}
                title="기존 채팅방·대화·기억은 그대로 두고 봇카드 정보만 새 파일로 교체합니다"
              >
                <UploadIcon size={14} />
                <span>카드 교체</span>
              </button>
              <a className="btn btn-surface btn-sm" href={`/api/transfer/character/${editing.id}/png`} download>
                <DownloadIcon size={14} />
                <span>PNG 내보내기</span>
              </a>
              <button
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  const ok = await askConfirm({
                    title: "캐릭터 카드 삭제",
                    message: `"${editing.name}" 카드를 목록에서 삭제할까요?\n기존 채팅방과 대화·기억 기록은 삭제되지 않고 그대로 남아요!`,
                    confirmText: "카드만 삭제",
                    danger: true,
                  });
                  if (!ok) return;
                  await api(`/api/characters/${editing.id}`, { method: "DELETE" });
                  setEditingCharacterId(null);
                  await refreshCharacters();
                  setPage("home");
                  toast("캐릭터 카드를 목록에서 삭제했어요. (기존 채팅방은 그대로 남아있어요)");
                }}
              >
                <TrashIcon size={14} />
              </button>
            </>
          )}
          <button className="btn btn-surface btn-sm" disabled={saving} onClick={() => void handleSave(false)}>
            저장
          </button>
          <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleSave(true)}>
            저장 · 대화
          </button>
        </div>
      </header>

      {/* Mobile / Narrow Switcher: Edit Card vs AI Consult Chat */}
      <div className={styles.studioMobileTabs}>
        <button
          type="button"
          className={`btn btn-sm ${mobileView === "editor" ? "btn-primary" : "btn-surface"}`}
          onClick={() => setMobileView("editor")}
        >
          <SparklesIcon size={13} />
          <span>봇카드 편집</span>
        </button>
        <button
          type="button"
          className={`btn btn-sm ${mobileView === "coach" ? "btn-primary" : "btn-surface"}`}
          onClick={() => {
            setCoachOpen(true);
            setMobileView("coach");
          }}
        >
          <MessageCircleIcon size={13} />
          <span>AI 제작 상담실</span>
        </button>
      </div>

      <div className={styles.scroll}>
        <div className={styles.inner} style={{ maxWidth: coachOpen ? 1320 : 1060 }}>
          {/* AI Quick Draft Helper */}
          <div
            className={`card ${mobileView === "coach" ? styles.studioHideOnMobile : ""}`}
            style={{ padding: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
          >
            <SparklesIcon size={16} />
            <input
              className="input"
              style={{ flex: "1 1 180px", minWidth: 0 }}
              value={aiIdea}
              onChange={(e) => setAiIdea(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleAiDraft()}
              placeholder="한 줄 아이디어로 초안 자동 채우기 (예: 천문대 천문학자)"
            />
            <button className="btn btn-soft btn-sm" disabled={drafting} onClick={() => void handleAiDraft()}>
              {drafting ? "작성 중..." : "AI 초안 채우기"}
            </button>
          </div>

          <div className={`${styles.studioOuter} ${coachOpen ? styles.studioOuterWithCoach : ""}`}>
            <div className={`${styles.studioLayout} ${mobileView === "coach" ? styles.studioHideOnMobile : ""}`}>
              {/* Left Portrait Preview (becomes sleek horizontal profile bar on mobile!) */}
              <div className={`card ${styles.studioPortraitCard}`}>
                <div className={styles.studioPortraitArt} onClick={() => imgRef.current?.click()}>
                  <CharacterCardArt name={name || "새"} avatarUrl={avatarUrl} accentColor={accentColor} />
                  <div
                    style={{
                      position: "absolute",
                      bottom: 6,
                      left: 6,
                      right: 6,
                      padding: "5px 6px",
                      borderRadius: 8,
                      background: "rgba(0,0,0,0.6)",
                      color: "#fff",
                      fontSize: 11,
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                    }}
                  >
                    <UploadIcon size={12} />
                    <span>변경</span>
                  </div>
                </div>
                <input
                  ref={imgRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageUpload(f);
                  }}
                />

                <div className={styles.studioPortraitMeta}>
                  <div className={styles.rowBetween} style={{ fontSize: 12 }}>
                    <span className={styles.mutedText}>예상 카드 토큰</span>
                    <strong style={{ fontFamily: "monospace" }}>{totalTokens.toLocaleString()} tok</strong>
                  </div>

                  <div className={styles.rowBetween} style={{ fontSize: 12 }}>
                    <span className={styles.mutedText}>등록된 첫인사</span>
                    <strong>{1 + alternateGreetings.filter((g) => g.trim()).length}개</strong>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 6 }}>
                    <button
                      className={`btn btn-sm ${defaultMode === "rp" ? "btn-soft" : "btn-surface"}`}
                      onClick={() => setDefaultMode("rp")}
                    >
                      <BookOpenIcon size={13} />
                      <span>소설 RP</span>
                    </button>
                    <button
                      className={`btn btn-sm ${defaultMode === "talk" ? "btn-soft" : "btn-surface"}`}
                      onClick={() => setDefaultMode("talk")}
                    >
                      <MessageCircleIcon size={13} />
                      <span>메신저 톡</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Center Form */}
              <div className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
                <div style={{ display: "flex", gap: 6, borderBottom: "1px solid var(--sp-border)", paddingBottom: 12, flexWrap: "wrap" }}>
                  <button className={`btn btn-sm btn-pill ${tab === "basic" ? "btn-primary" : "btn-surface"}`} onClick={() => setTab("basic")}>
                    1. 기본 정보
                  </button>
                  <button className={`btn btn-sm btn-pill ${tab === "detail" ? "btn-primary" : "btn-surface"}`} onClick={() => setTab("detail")}>
                    2. 성격 · 배경
                  </button>
                  <button className={`btn btn-sm btn-pill ${tab === "first" ? "btn-primary" : "btn-surface"}`} onClick={() => setTab("first")}>
                    3. 첫인사 ({1 + alternateGreetings.length})
                  </button>
                  <button className={`btn btn-sm btn-pill ${tab === "looks" ? "btn-primary" : "btn-surface"}`} onClick={() => setTab("looks")}>
                    4. 외형 (삽화용){appearance.trim() ? " ✓" : ""}
                  </button>
                </div>

                {tab === "basic" && (
                  <div className={styles.formCol}>
                    <div>
                      <label className={styles.label}>캐릭터 이름</label>
                      <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 세바스찬" />
                    </div>
                    <div>
                      <label className={styles.label}>한 줄 소개</label>
                      <input className="input" value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="홈 카드에 표시될 짧은 소개" />
                    </div>
                    <div>
                      <label className={styles.label}>태그 (쉼표로 구분)</label>
                      <input className="input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="판타지, 로맨스, 집사" />
                    </div>
                    <div>
                      <label className={styles.label}>캐릭터 설정 (외모 · 말투 · 관계)</label>
                      <textarea
                        className="textarea"
                        rows={7}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="{{user}}와의 관계, 말투 특징, 외모, 습관 등을 편하게 한글로 적어주세요."
                      />
                    </div>
                    <div style={{ borderTop: "1px solid var(--sp-border)", paddingTop: 14 }}>
                      <div className={styles.rowBetween} style={{ marginBottom: 6, flexWrap: "wrap", gap: 6 }}>
                        <label className={styles.label} style={{ marginBottom: 0, display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <CodeIcon size={13} />
                          <span>작품 소개문 · 제작자 노트 (HTML 지원 · 홈 팝업에 표시)</span>
                        </label>
                        <div style={{ display: "flex", gap: 6 }}>
                          {!creatorNotes.trim() && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() =>
                                setCreatorNotes(
                                  `<div style="padding:14px 16px;border-radius:12px;background:var(--bar-bg);border:1px solid var(--card-border);">\n  <div style="font-size:12px;font-weight:700;color:var(--accent);margin-bottom:4px;">PLAY GUIDE</div>\n  <div style="font-size:14px;font-weight:700;margin-bottom:6px;">${name || "캐릭터"}와(과)의 이야기</div>\n  <p style="margin:0;font-size:13px;color:var(--text-muted);line-height:1.6;">여기에 세계관 요약, 추천 모델, 플레이 팁 등을 HTML이나 일반 글로 자유롭게 꾸밀 수 있어요.</p>\n</div>`
                                )
                              }
                            >
                              HTML 예시 넣기
                            </button>
                          )}
                          <button
                            type="button"
                            className={`btn btn-sm ${previewIntro ? "btn-soft" : "btn-surface"}`}
                            onClick={() => setPreviewIntro((v) => !v)}
                          >
                            {previewIntro ? "코드 편집" : "미리보기"}
                          </button>
                        </div>
                      </div>
                      <p className={styles.mutedText} style={{ fontSize: 11.5, margin: "0 0 8px" }}>
                        AI 프롬프트 토큰을 쓰지 않으며, 홈에서 캐릭터를 클릭했을 때 열리는 상세 팝업의 「소개」 영역에 표시됩니다.
                      </p>
                      {previewIntro ? (
                        <div
                          style={{
                            border: "1px solid var(--sp-border)",
                            borderRadius: 12,
                            padding: 12,
                            background: "var(--sp-bg)",
                            minHeight: 110,
                          }}
                        >
                          {!creatorNotes.trim() ? (
                            <div className={styles.mutedText} style={{ fontSize: 12.5 }}>
                              작성된 소개문이 없어요.
                            </div>
                          ) : /<[a-z][\s\S]*>/i.test(creatorNotes) ? (
                            <SandboxHtmlFrame html={creatorNotes} minHeight={90} maxHeight={1200} />
                          ) : (
                            <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.65 }}>{creatorNotes}</div>
                          )}
                        </div>
                      ) : (
                        <textarea
                          className="textarea"
                          rows={6}
                          value={creatorNotes}
                          onChange={(e) => setCreatorNotes(e.target.value)}
                          placeholder="일반 텍스트 또는 <style>을 포함한 HTML 소개문을 자유롭게 입력할 수 있어요."
                          style={{ fontFamily: /<[a-z][\s\S]*>/i.test(creatorNotes) ? "ui-monospace, Consolas, monospace" : undefined, fontSize: 13 }}
                        />
                      )}
                    </div>
                  </div>
                )}

                {tab === "looks" && (
                  <div className={styles.formCol}>
                    <AppearanceField
                      who="character"
                      value={appearance}
                      onChange={setAppearance}
                      labelClassName={styles.label}
                      helperClassName={styles.mutedText}
                    />
                  </div>
                )}

                {tab === "detail" && (
                  <div className={styles.formCol}>
                    <div>
                      <label className={styles.label}>성격 키워드</label>
                      <textarea className="textarea" rows={3} value={personality} onChange={(e) => setPersonality(e.target.value)} placeholder="예: 무뚝뚝함, 속정 깊음, 완벽주의" />
                    </div>
                    <div>
                      <label className={styles.label}>현재 배경 / 시나리오</label>
                      <textarea className="textarea" rows={6} value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="대화가 시작되는 공간과 분위기를 적어주세요." />
                    </div>
                  </div>
                )}

                {tab === "first" && (
                  <div className={styles.formCol}>
                    <div>
                      <div className={styles.rowBetween} style={{ marginBottom: 6 }}>
                        <label className={styles.label} style={{ marginBottom: 0 }}>
                          기본 첫인사 #1 (대표 도입부)
                        </label>
                        <span className="badge badge-accent">기본</span>
                      </div>
                      <textarea
                        className="textarea"
                        rows={7}
                        value={firstMessage}
                        onChange={(e) => setFirstMessage(e.target.value)}
                        placeholder={
                          defaultMode === "talk"
                            ? "톡 모드에서는 엔터를 두 번 치면 말풍선이 나뉘어 표시돼요!"
                            : `큰따옴표("")로 대사를 쓰면 채팅창에서 예쁘게 색칠돼요. {{user}}는 내 이름으로 자동 변환됩니다.`
                        }
                      />
                    </div>

                    <div style={{ borderTop: "1px solid var(--sp-border)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                      <div className={styles.rowBetween}>
                        <div>
                          <strong style={{ fontSize: 13.5 }}>대체 첫인사 ({alternateGreetings.length}개)</strong>
                          <p className={styles.mutedText}>
                            여러 도입부를 만들어두면 새 채팅방 상단의 <strong>첫인사 선택</strong>에서 골라 시작할 수 있어요!
                          </p>
                        </div>
                        <button className="btn btn-soft btn-sm" onClick={addAlternateGreeting}>
                          <PlusIcon size={13} />
                          <span>대체 첫인사 추가</span>
                        </button>
                      </div>

                      {alternateGreetings.length === 0 ? (
                        <div
                          style={{
                            padding: 16,
                            borderRadius: 12,
                            border: "1px dashed var(--sp-border)",
                            textAlign: "center",
                            fontSize: 12.5,
                            color: "var(--sp-text-muted)",
                          }}
                        >
                          아직 대체 첫인사가 없어요. [+ 대체 첫인사 추가]를 누르거나 오른쪽 AI 제작 상담실에서 추천받아 보세요!
                        </div>
                      ) : (
                        alternateGreetings.map((g, idx) => (
                          <div
                            key={idx}
                            style={{
                              padding: 12,
                              borderRadius: 12,
                              background: "var(--sp-surface)",
                              border: "1px solid var(--sp-border)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 8,
                            }}
                          >
                            <div className={styles.rowBetween} style={{ flexWrap: "wrap" }}>
                              <span className="badge">대체 첫인사 #{idx + 2}</span>
                              <div style={{ display: "flex", gap: 4 }}>
                                <button
                                  className="btn btn-surface btn-sm"
                                  onClick={() => promoteToPrimaryGreeting(idx)}
                                  title="이 첫인사를 기본 첫인사 #1로 올립니다"
                                >
                                  기본으로
                                </button>
                                <button
                                  className="btn btn-surface btn-sm"
                                  disabled={idx === 0}
                                  onClick={() => moveAlternateGreeting(idx, -1)}
                                  title="위로"
                                >
                                  ↑
                                </button>
                                <button
                                  className="btn btn-surface btn-sm"
                                  disabled={idx === alternateGreetings.length - 1}
                                  onClick={() => moveAlternateGreeting(idx, 1)}
                                  title="아래로"
                                >
                                  ↓
                                </button>
                                <button
                                  className="btn btn-ghost btn-icon"
                                  style={{ width: 28, height: 28 }}
                                  onClick={() => removeAlternateGreeting(idx)}
                                  title="삭제"
                                >
                                  <TrashIcon size={13} />
                                </button>
                              </div>
                            </div>
                            <textarea
                              className="textarea"
                              rows={5}
                              value={g}
                              onChange={(e) => updateAlternateGreeting(idx, e.target.value)}
                              placeholder={`다른 상황이나 분위기의 도입부 #${idx + 2}을(를) 적어보세요.`}
                            />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Collapsible AI 제작 상담실 */}
            {coachOpen && (
              <StudioCoachPanel
                sessionKey={coachSessionKey}
                card={coachCard}
                className={mobileView !== "coach" ? styles.studioHideOnMobile : ""}
                modelId={coachModelId}
                onModelChange={setCoachModelId}
                onApplyPatch={applyConsultPatch}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
