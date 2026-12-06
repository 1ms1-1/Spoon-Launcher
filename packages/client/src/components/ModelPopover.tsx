import React, { useMemo, useState } from "react";
import {
  canSetReasoning,
  getProviderPreset,
  inferIconProvider,
  REASONING_LEVEL_LABELS,
  REASONING_LEVELS,
  type ChatCostEstimate,
  type Connection,
  type ModelConfig,
  type ProviderKind,
} from "@spoon/shared";
import { api } from "../store/api";
import { connectionDetail, shortConnectionLabels } from "../store/connectionNames";
import { useSpoonStore } from "../store/useSpoonStore";
import { PinIcon, PlusIcon, ProviderIcon } from "./Icons";
import styles from "./ModelPopover.module.css";

function fmtEst(v: number): string {
  if (v <= 0) return "₩0";
  if (v < 1) return `≈₩${v.toFixed(1)}`;
  return `≈₩${Math.round(v).toLocaleString()}`;
}

export function ModelPopover({
  selectedModelId,
  costEstimate,
  onSelect,
  onClose,
}: {
  selectedModelId: string | null;
  costEstimate?: ChatCostEstimate | null;
  onSelect: (modelId: string) => void;
  onClose: () => void;
}) {
  const { models, connections, settings, refreshModels, setOnboardingOpen, updateSettings } = useSpoonStore();
  const showPrices = settings.showPrices;
  const [tab, setTab] = useState<"models" | "meter">("models");
  const current = models.find((m) => m.id === selectedModelId) ?? models.find((m) => m.isDefaultChat) ?? models[0];
  // One reasoning level for every chat model; greyed out when the picked model takes none.
  const reasoningOn = current ? canSetReasoning(current.provider, current.modelId) : false;
  const reasoningLevel = settings.reasoningLevel ?? "auto";

  // One rail tab per API connection (two relays of the same type no longer merge into one tab).
  const groups = useMemo(() => {
    const byConn = new Map<string, ModelConfig[]>();
    for (const m of models) {
      const list = byConn.get(m.connectionId) ?? [];
      list.push(m);
      byConn.set(m.connectionId, list);
    }
    const ordered: Array<{ id: string; conn?: Connection; provider: ProviderKind; models: ModelConfig[] }> = [];
    for (const c of connections) {
      const list = byConn.get(c.id);
      if (list?.length) ordered.push({ id: c.id, conn: c, provider: c.provider, models: list });
      byConn.delete(c.id);
    }
    for (const [id, list] of byConn) ordered.push({ id, provider: list[0].provider, models: list });
    return ordered;
  }, [models, connections]);
  const labels = useMemo(() => shortConnectionLabels(connections), [connections]);
  const multipleConnections = groups.filter((g) => g.provider !== "demo").length > 1;

  const [activeConnId, setActiveConnId] = useState<string>(current?.connectionId ?? groups[0]?.id ?? "");
  const activeGroup = groups.find((g) => g.id === activeConnId) ?? groups[0];

  const pinnedModels = models.filter((m) => m.pinned);
  const visibleModels = activeGroup?.models ?? [];
  const pinnedNameCount = (name: string) => pinnedModels.filter((m) => m.displayName === name).length;

  const togglePin = async (e: React.MouseEvent, m: ModelConfig) => {
    e.stopPropagation();
    await api(`/api/models/${m.id}`, {
      method: "PATCH",
      body: JSON.stringify({ pinned: !m.pinned }),
    });
    await refreshModels();
  };

  return (
    <div className={styles.popover} onClick={(e) => e.stopPropagation()}>
      {/* Unified Header with Segmented Tabs (Models / Turn Cost Detail) */}
      <div className={styles.topBar}>
        <div className={styles.tabGroup}>
          <button
            className={`${styles.tabBtn} ${tab === "models" ? styles.tabActive : ""}`}
            onClick={() => setTab("models")}
          >
            모델 선택
          </button>
          <button
            className={`${styles.tabBtn} ${tab === "meter" ? styles.tabActive : ""}`}
            onClick={() => setTab("meter")}
          >
            이번 턴 상세
          </button>
        </div>
        <div
          className={`${styles.reasonWrap} ${reasoningOn ? "" : styles.reasonOff}`}
          title={
            reasoningOn
              ? "추론 수준: 답하기 전에 얼마나 생각할지 정해요. '기본'은 모델에게 맡기고, 높을수록 답이 느려지고 토큰을 더 써요."
              : "이 모델은 추론 수준을 고를 수 없어요"
          }
        >
          <span className={styles.reasonLabel}>추론</span>
          <div className={styles.reasonGroup} role="radiogroup" aria-label="추론 수준">
            {REASONING_LEVELS.map((level) => (
              <button
                key={level}
                role="radio"
                aria-checked={reasoningOn && reasoningLevel === level}
                disabled={!reasoningOn}
                className={`${styles.reasonBtn} ${reasoningOn && reasoningLevel === level ? styles.reasonActive : ""}`}
                onClick={() => {
                  if (level !== reasoningLevel) void updateSettings({ reasoningLevel: level });
                }}
              >
                {REASONING_LEVEL_LABELS[level]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tab === "models" ? (
        <>
          {pinnedModels.length > 0 && (
            <div className={styles.pinnedBar}>
              <span className={styles.pinLabel}>
                <PinIcon size={13} filled />
              </span>
              {pinnedModels.map((m) => {
                const connLabel = labels.get(m.connectionId) ?? "";
                return (
                  <button
                    key={m.id}
                    onClick={() => {
                      onSelect(m.id!);
                      onClose();
                    }}
                    className={`${styles.pinChip} ${current?.id === m.id ? styles.pinChipActive : ""}`}
                    title={connLabel ? `${m.displayName} · ${connLabel}` : m.displayName}
                  >
                    {m.displayName}
                    {pinnedNameCount(m.displayName) > 1 && connLabel && (
                      <span className={styles.pinChipConn}> · {connLabel}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className={styles.body}>
            <div className={styles.rail}>
              {groups.map((g) => {
                const sampleModel = g.models[0];
                const railIcon = sampleModel ? inferIconProvider(sampleModel.modelId, g.provider) : g.provider;
                const label = labels.get(g.id) ?? getProviderPreset(g.provider).shortName;
                return (
                  <button
                    key={g.id}
                    onClick={() => setActiveConnId(g.id)}
                    className={`${styles.railBtn} ${activeGroup?.id === g.id ? styles.railActive : ""}`}
                    title={g.conn ? `${g.conn.name}\n${connectionDetail(g.conn)}` : label}
                  >
                    <ProviderIcon provider={railIcon} size={20} />
                    <span className={styles.railLabel}>{label}</span>
                  </button>
                );
              })}
              <button
                className={styles.railAdd}
                onClick={() => {
                  onClose();
                  setOnboardingOpen(true);
                }}
                title="새 API 키 연결"
              >
                <PlusIcon size={16} />
                <span>추가</span>
              </button>
            </div>

            <div className={styles.list}>
              {multipleConnections && activeGroup?.conn && activeGroup.provider !== "demo" && (
                <div className={styles.listHead}>
                  <strong>{activeGroup.conn.name}</strong>
                  <span>{connectionDetail(activeGroup.conn)}</span>
                </div>
              )}
              {visibleModels.map((m) => {
                const active = current?.id === m.id;
                const iconKey = inferIconProvider(m.modelId, m.provider);
                return (
                  <div
                    key={m.id}
                    onClick={() => {
                      onSelect(m.id!);
                      onClose();
                    }}
                    className={`${styles.modelRow} ${active ? styles.modelActive : ""}`}
                  >
                    <button
                      onClick={(e) => void togglePin(e, m)}
                      className={`${styles.pinBtn} ${m.pinned ? styles.pinBtnOn : ""}`}
                      title={m.pinned ? "고정 해제" : "상단에 고정"}
                    >
                      <PinIcon size={13} filled={m.pinned} />
                    </button>
                    <ProviderIcon provider={iconKey} size={17} />
                    <div className={styles.modelInfo}>
                      <div className={styles.modelName}>{m.displayName}</div>
                      <div className={styles.modelDesc}>{m.description || m.modelId}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div className={styles.meterBody}>
          {costEstimate ? (
            (() => {
              const b = costEstimate.breakdown;
              const totalTok = Math.max(
                1,
                b.systemAndCharTokens + b.memoryAndNoteTokens + b.historyTokens + b.avgOutputTokens
              );
              const hasPrice = showPrices && costEstimate.priceSource !== "unknown" && costEstimate.priceSource !== "demo";
              const rows = [
                { label: "시스템 · 캐릭터", tok: b.systemAndCharTokens, krw: b.systemAndCharKrw, op: 0.95 },
                { label: "기억 · 로어북 · 노트", tok: b.memoryAndNoteTokens, krw: b.memoryAndNoteKrw, op: 0.72 },
                { label: "대화 기록", tok: b.historyTokens, krw: b.historyKrw, op: 0.52 },
                { label: "예상 답변 출력", tok: b.avgOutputTokens, krw: b.avgOutputKrw, op: 0.34 },
              ];
              return (
                <>
                  <div className={styles.meterHero}>
                    <div>
                      <span className={styles.meterSub}>예상 평균 (1턴)</span>
                      <strong className={styles.meterMain}>
                        {costEstimate.priceSource === "demo"
                          ? "무료"
                          : !hasPrice
                            ? `${totalTok.toLocaleString()} tok`
                            : fmtEst(costEstimate.avgTotalKrw)}
                      </strong>
                    </div>
                    {hasPrice && (
                      <div style={{ textAlign: "right" }}>
                        <span className={styles.meterSub}>최대 ({b.maxOutputTokens.toLocaleString()}tok)</span>
                        <strong className={styles.meterMax}>{fmtEst(costEstimate.maxTotalKrw)}</strong>
                      </div>
                    )}
                  </div>

                  <div className={styles.meterRows}>
                    {rows.map((r) => {
                      const pct = Math.round((r.tok / totalTok) * 100);
                      return (
                        <div key={r.label} className={styles.meterRow}>
                          <div className={styles.meterRowTop}>
                            <span>{r.label}</span>
                            <span className={styles.meterNums}>
                              <span className={styles.muted}>{r.tok.toLocaleString()} tok</span>
                              {hasPrice && <strong>{fmtEst(r.krw).replace("≈", "")}</strong>}
                            </span>
                          </div>
                          <div className={styles.meterTrack}>
                            <div
                              className={styles.meterFill}
                              style={{ width: `${Math.max(pct, r.tok > 0 ? 3 : 0)}%`, opacity: r.op }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className={styles.meterFoot}>
                    {hasPrice ? (
                      <>
                        <span>{costEstimate.priceLabel} (models.dev)</span>
                        <span>실제 청구액은 쓰는 API 서비스·중계마다 달라요</span>
                      </>
                    ) : (
                      <>
                        <span>토큰 수는 대략적인 예상이에요</span>
                        <span>실제 사용량은 답변 아래 영수증에 기록돼요</span>
                      </>
                    )}
                  </div>
                </>
              );
            })()
          ) : (
            <div className={styles.muted} style={{ padding: 20, textAlign: "center" }}>
              예상 토큰을 계산하고 있어요...
            </div>
          )}
        </div>
      )}
    </div>
  );
}
