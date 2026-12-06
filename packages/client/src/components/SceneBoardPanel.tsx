import React, { useEffect, useMemo, useState } from "react";
import { estimateTokens, type SceneBoard, type SceneCastMember } from "@spoon/shared";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import {
  CalendarIcon,
  CheckSquareIcon,
  ClockIcon,
  CompassIcon,
  PlusIcon,
  ShirtIcon,
  TrashIcon,
  UsersIcon,
} from "./Icons";
import styles from "./ChatModals.module.css";

function addDaysIso(iso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  const base = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : new Date();
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function diffDaysLabel(storyDate: string, targetDate: string): string | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(storyDate.trim());
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(targetDate.trim());
  if (!a || !b) return null;
  const t1 = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const t2 = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  const diff = Math.round((t2 - t1) / 86400000);
  if (diff === 0) return "D-Day";
  if (diff > 0) return `D-${diff}`;
  return `D+${Math.abs(diff)}`;
}

const TIME_PRESETS = ["새벽", "아침", "낮", "오후", "저녁", "밤"];

export function SceneBoardPanel() {
  const { activeChat, openChat, toast } = useSpoonStore();
  const [board, setBoard] = useState<SceneBoard | null>(activeChat?.sceneBoard ?? null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [newEvDate, setNewEvDate] = useState("");
  const [newEvTitle, setNewEvTitle] = useState("");
  const [newPromText, setNewPromText] = useState("");
  const [newPromDue, setNewPromDue] = useState("");

  useEffect(() => {
    if (activeChat) {
      setBoard(activeChat.sceneBoard);
      setDirty(false);
    }
  }, [activeChat?.id, activeChat?.updatedAt]);

  const previewTokens = useMemo(() => {
    if (!board || !board.enabled) return 0;
    const chunks: string[] = [];
    if (board.useScene) chunks.push(board.storyDate, board.timeLabel, board.location, board.situation);
    if (board.useCalendar) {
      for (const e of board.events) if (!e.done) chunks.push(e.date, e.title);
    }
    if (board.useCast) {
      for (const c of board.cast) {
        if (c.inScene) chunks.push(c.name, c.role, c.outfit, c.condition, c.relation);
      }
    }
    if (board.usePromises) {
      for (const p of board.promises) if (!p.done) chunks.push(p.text, p.dueLabel);
    }
    const joined = chunks.filter(Boolean).join(" ");
    return joined ? estimateTokens(joined) + 12 : 0;
  }, [board]);

  if (!activeChat || !board) return null;

  const persistBoard = async (next: SceneBoard, showMsg?: string) => {
    setSaving(true);
    try {
      await api(`/api/chats/${activeChat.id}`, {
        method: "PATCH",
        body: JSON.stringify({ sceneBoard: next }),
      });
      setBoard(next);
      setDirty(false);
      await openChat(activeChat.id);
      if (showMsg) toast(showMsg);
    } finally {
      setSaving(false);
    }
  };

  const updateLocal = (patch: Partial<SceneBoard>) => {
    setBoard((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const updateAndSave = (patch: Partial<SceneBoard>, msg?: string) => {
    const next = { ...board, ...patch };
    setBoard(next);
    void persistBoard(next, msg);
  };

  const updateCast = (id: string, patch: Partial<SceneCastMember>) => {
    setBoard((prev) =>
      prev ? { ...prev, cast: prev.cast.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : prev
    );
    setDirty(true);
  };

  const addCastMember = (presetName = "", presetRole = "") => {
    const next: SceneBoard = {
      ...board,
      cast: [
        ...board.cast,
        {
          id: `cast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: presetName,
          role: presetRole,
          inScene: true,
          outfit: "",
          condition: "",
          relation: "",
        },
      ],
    };
    setBoard(next);
    setDirty(true);
  };

  const removeCastMember = (id: string) => {
    const next = { ...board, cast: board.cast.filter((c) => c.id !== id) };
    void persistBoard(next);
  };

  const addEvent = () => {
    if (!newEvTitle.trim()) return;
    const next: SceneBoard = {
      ...board,
      events: [
        ...board.events,
        {
          id: `ev-${Date.now()}`,
          date: newEvDate.trim() || board.storyDate || new Date().toISOString().slice(0, 10),
          title: newEvTitle.trim(),
          done: false,
        },
      ],
    };
    setNewEvTitle("");
    void persistBoard(next, "일정을 추가했어요!");
  };

  const addPromise = () => {
    if (!newPromText.trim()) return;
    const next: SceneBoard = {
      ...board,
      promises: [
        ...board.promises,
        {
          id: `pr-${Date.now()}`,
          text: newPromText.trim(),
          dueLabel: newPromDue.trim(),
          done: false,
        },
      ],
    };
    setNewPromText("");
    setNewPromDue("");
    void persistBoard(next, "열린 약속을 추가했어요!");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Master Control Card */}
      <div className={styles.infoBox} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className={styles.rowBetween}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 700, color: "var(--sp-text)" }}>
            <input
              type="checkbox"
              checked={board.enabled}
              onChange={(e) => updateAndSave({ enabled: e.target.checked }, e.target.checked ? "장면 보드를 켰어요!" : "장면 보드를 껐어요")}
            />
            <span>이 방에서 장면 보드 사용 (추가 AI 호출 0원)</span>
          </label>
          <span className="badge" style={{ fontFamily: "monospace" }}>
            ~{previewTokens} tok
          </span>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 12 }}>
          <input
            type="checkbox"
            checked={board.autoSyncWithSummary}
            disabled={!board.enabled}
            onChange={(e) => updateAndSave({ autoSyncWithSummary: e.target.checked })}
          />
          <span>단기 자동 요약이 돌아갈 때 장면·차림새·약속도 함께 갱신 (언제든 손으로 수정 가능)</span>
        </label>
      </div>

      {/* 1. 현재 장면 + 날짜/시간 */}
      <div className={styles.memCard} style={{ opacity: board.enabled && board.useScene ? 1 : 0.55 }}>
        <div className={styles.memCardBody} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className={styles.rowBetween}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <CompassIcon size={15} />
              <strong style={{ fontSize: 13.5 }}>1. 현재 장면 · 날짜 · 시각</strong>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
              <span>전송</span>
              <input
                type="checkbox"
                checked={board.useScene}
                onChange={(e) => updateAndSave({ useScene: e.target.checked })}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 6, alignItems: "center" }}>
            <input
              className="input"
              type="date"
              style={{ padding: "7px 10px", fontSize: 12.5 }}
              value={board.storyDate}
              onChange={(e) => updateLocal({ storyDate: e.target.value })}
            />
            <button
              className="btn btn-surface btn-sm"
              onClick={() => updateAndSave({ storyDate: addDaysIso(board.storyDate, 1) }, "이야기 날짜를 하루 넘겼어요")}
            >
              +1일
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <ClockIcon size={13} />
              <input
                className="input"
                style={{ padding: "7px 10px", fontSize: 12.5 }}
                value={board.timeLabel}
                onChange={(e) => updateLocal({ timeLabel: e.target.value })}
                placeholder="시각 / 시간대 (예: 늦은 오후 5시, 비 오는 밤)"
              />
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {TIME_PRESETS.map((t) => (
                <button
                  key={t}
                  className={`btn btn-sm ${board.timeLabel === t ? "btn-soft" : "btn-surface"}`}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => updateLocal({ timeLabel: t })}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <input
            className="input"
            style={{ padding: "7px 10px", fontSize: 12.5 }}
            value={board.location}
            onChange={(e) => updateLocal({ location: e.target.value })}
            placeholder="현재 장소 (예: 2층 서재 창가, 비 내리는 골목 카페)"
          />
          <input
            className="input"
            style={{ padding: "7px 10px", fontSize: 12.5 }}
            value={board.situation}
            onChange={(e) => updateLocal({ situation: e.target.value })}
            placeholder="지금 상황 한 줄 요약 (예: 단서를 두고 서로 신경전을 벌이는 중)"
          />
        </div>
      </div>

      {/* 1-B. 스토리 달력 / D-Day */}
      <div className={styles.memCard} style={{ opacity: board.enabled && board.useCalendar ? 1 : 0.55 }}>
        <div className={styles.memCardBody} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className={styles.rowBetween}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <CalendarIcon size={15} />
              <strong style={{ fontSize: 13.5 }}>달력 · D-Day 알림</strong>
              <span className="badge">D-3 이내 자동 전달</span>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
              <span>전송</span>
              <input
                type="checkbox"
                checked={board.useCalendar}
                onChange={(e) => updateAndSave({ useCalendar: e.target.checked })}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "130px 1fr auto", gap: 6 }}>
            <input
              className="input"
              type="date"
              style={{ padding: "6px 8px", fontSize: 12 }}
              value={newEvDate}
              onChange={(e) => setNewEvDate(e.target.value)}
            />
            <input
              className="input"
              style={{ padding: "6px 9px", fontSize: 12 }}
              value={newEvTitle}
              onChange={(e) => setNewEvTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addEvent()}
              placeholder="기념일 / 중요한 날 (예: 무도회, 계약 만료일)"
            />
            <button className="btn btn-soft btn-sm" onClick={addEvent}>
              <PlusIcon size={13} />
            </button>
          </div>

          {board.events.length === 0 ? (
            <div className={styles.muted}>등록된 일정이 없어요. 날짜를 넣어두면 이야기 날짜 기준으로 D-3부터 AI에게 자동으로 알려줘요.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {board.events.map((ev) => {
                const dBadge = board.storyDate ? diffDaysLabel(board.storyDate, ev.date) : null;
                return (
                  <div key={ev.id} className={styles.noteRow} style={{ padding: "7px 10px" }}>
                    <input
                      type="checkbox"
                      checked={ev.done}
                      onChange={(e) =>
                        void persistBoard({
                          ...board,
                          events: board.events.map((x) => (x.id === ev.id ? { ...x, done: e.target.checked } : x)),
                        })
                      }
                    />
                    <span className="badge" style={{ fontFamily: "monospace" }}>
                      {ev.date}
                    </span>
                    {dBadge && <span className="badge badge-accent">{dBadge}</span>}
                    <span style={{ flex: 1, fontSize: 12.5, textDecoration: ev.done ? "line-through" : undefined }}>
                      {ev.title}
                    </span>
                    <button
                      className="btn btn-ghost btn-icon"
                      style={{ width: 24, height: 24 }}
                      onClick={() =>
                        void persistBoard({ ...board, events: board.events.filter((x) => x.id !== ev.id) })
                      }
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. 등장인물 · 차림새 · 상태 · 관계 */}
      <div className={styles.memCard} style={{ opacity: board.enabled && board.useCast ? 1 : 0.55 }}>
        <div className={styles.memCardBody} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className={styles.rowBetween}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <UsersIcon size={15} />
              <strong style={{ fontSize: 13.5 }}>2. 등장인물 · 차림새 · 관계</strong>
              <span className="badge">체크된 인물만 전송</span>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
              <span>전송</span>
              <input
                type="checkbox"
                checked={board.useCast}
                onChange={(e) => updateAndSave({ useCast: e.target.checked })}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn btn-soft btn-sm" onClick={() => addCastMember()}>
              <PlusIcon size={13} /> 인물 추가
            </button>
            {!board.cast.some((c) => c.name === activeChat.characterName) && (
              <button
                className="btn btn-surface btn-sm"
                onClick={() => addCastMember(activeChat.characterName, "주연")}
              >
                + {activeChat.characterName} 바로 넣기
              </button>
            )}
          </div>

          {board.cast.length === 0 ? (
            <div className={styles.muted}>
              장면에 등장하는 인물의 차림새·상처·관계 단계를 적어두면 AI가 옷이나 관계 속도를 멋대로 바꾸지 않아요.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {board.cast.map((c) => (
                <div
                  key={c.id}
                  style={{
                    padding: 10,
                    borderRadius: 11,
                    background: "var(--sp-card)",
                    border: `1px solid ${c.inScene ? "var(--sp-border-strong)" : "var(--sp-border)"}`,
                    opacity: c.inScene ? 1 : 0.6,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div className={styles.rowBetween}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={c.inScene}
                        onChange={(e) => updateCast(c.id, { inScene: e.target.checked })}
                      />
                      <span>{c.inScene ? "현재 장면에 있음" : "장면 밖 (미전송)"}</span>
                    </label>
                    <button
                      className="btn btn-ghost btn-icon"
                      style={{ width: 24, height: 24 }}
                      onClick={() => removeCastMember(c.id)}
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <input
                      className="input"
                      style={{ padding: "6px 8px", fontSize: 12 }}
                      value={c.name}
                      onChange={(e) => updateCast(c.id, { name: e.target.value })}
                      placeholder="인물 이름"
                    />
                    <input
                      className="input"
                      style={{ padding: "6px 8px", fontSize: 12 }}
                      value={c.role}
                      onChange={(e) => updateCast(c.id, { role: e.target.value })}
                      placeholder="역할 (예: 주연, 조력자)"
                    />
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <ShirtIcon size={13} />
                    <input
                      className="input"
                      style={{ padding: "6px 8px", fontSize: 12 }}
                      value={c.outfit}
                      onChange={(e) => updateCast(c.id, { outfit: e.target.value })}
                      placeholder="차림새 (예: 젖은 검은 코트, 풀린 넥타이)"
                    />
                  </div>
                  <input
                    className="input"
                    style={{ padding: "6px 8px", fontSize: 12 }}
                    value={c.condition}
                    onChange={(e) => updateCast(c.id, { condition: e.target.value })}
                    placeholder="상태 / 상처 (예: 왼손등 찰과상, 피곤함)"
                  />
                  <input
                    className="input"
                    style={{ padding: "6px 8px", fontSize: 12 }}
                    value={c.relation}
                    onChange={(e) => updateCast(c.id, { relation: e.target.value })}
                    placeholder="관계 단계 (예: 경계심이 조금 풀린 동료 — 어색한 표현이면 직접 수정!)"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. 열린 약속 · 할 일 */}
      <div className={styles.memCard} style={{ opacity: board.enabled && board.usePromises ? 1 : 0.55 }}>
        <div className={styles.memCardBody} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className={styles.rowBetween}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <CheckSquareIcon size={15} />
              <strong style={{ fontSize: 13.5 }}>3. 열린 약속 · 할 일</strong>
              <span className="badge">미완료만 전송</span>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
              <span>전송</span>
              <input
                type="checkbox"
                checked={board.usePromises}
                onChange={(e) => updateAndSave({ usePromises: e.target.checked })}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 110px auto", gap: 6 }}>
            <input
              className="input"
              style={{ padding: "6px 9px", fontSize: 12 }}
              value={newPromText}
              onChange={(e) => setNewPromText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addPromise()}
              placeholder="잊지 말아야 할 약속 / 할 일"
            />
            <input
              className="input"
              style={{ padding: "6px 8px", fontSize: 12 }}
              value={newPromDue}
              onChange={(e) => setNewPromDue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addPromise()}
              placeholder="기한 (선택)"
            />
            <button className="btn btn-soft btn-sm" onClick={addPromise}>
              <PlusIcon size={13} />
            </button>
          </div>

          {board.promises.length === 0 ? (
            <div className={styles.muted}>등록된 약속이 없어요. 완료 체크를 누르면 그 즉시 AI 프롬프트에서 제외됩니다.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {board.promises.map((p) => (
                <div key={p.id} className={styles.noteRow} style={{ padding: "7px 10px" }}>
                  <input
                    type="checkbox"
                    checked={p.done}
                    onChange={(e) =>
                      void persistBoard({
                        ...board,
                        promises: board.promises.map((x) => (x.id === p.id ? { ...x, done: e.target.checked } : x)),
                      })
                    }
                  />
                  <input
                    className="input"
                    style={{
                      flex: 1,
                      padding: "4px 7px",
                      fontSize: 12,
                      textDecoration: p.done ? "line-through" : undefined,
                      opacity: p.done ? 0.6 : 1,
                    }}
                    value={p.text}
                    onChange={(e) => {
                      setBoard((prev) =>
                        prev
                          ? {
                              ...prev,
                              promises: prev.promises.map((x) =>
                                x.id === p.id ? { ...x, text: e.target.value } : x
                              ),
                            }
                          : prev
                      );
                      setDirty(true);
                    }}
                  />
                  {p.dueLabel && <span className="badge">{p.dueLabel}</span>}
                  <button
                    className="btn btn-ghost btn-icon"
                    style={{ width: 24, height: 24 }}
                    onClick={() =>
                      void persistBoard({ ...board, promises: board.promises.filter((x) => x.id !== p.id) })
                    }
                  >
                    <TrashIcon size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Explicit Save Bar when text inputs edited */}
      {dirty && (
        <button
          className="btn btn-primary"
          disabled={saving}
          onClick={() => void persistBoard(board, "장면 보드 변경사항을 저장했어요!")}
        >
          {saving ? "저장 중..." : "장면 보드 변경사항 저장"}
        </button>
      )}
    </div>
  );
}
