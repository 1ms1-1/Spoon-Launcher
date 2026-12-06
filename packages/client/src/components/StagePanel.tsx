import React from "react";
import type { AppSettings } from "@spoon/shared";
import { shortConnectionLabels } from "../store/connectionNames";
import { useSpoonStore } from "../store/useSpoonStore";
import { BrainIcon, CodeIcon, GlobeIcon, ReceiptIcon } from "./Icons";
import { UnlockRow } from "./UnlockRow";
import styles from "./StagePanel.module.css";

type Stage = 1 | 2 | 3;

export const STAGE_INFO: Record<Stage, { name: string; desc: string }> = {
  1: {
    name: "정량제처럼",
    desc: "정량제 플랫폼처럼 쉽게 써요. 캐릭터와 대화, 모델 고르기, 기억력(보통·추천·높음), 삽화, 장면 캡쳐, 답마다 간단한 영수증까지. 기억 세부 조정과 프리셋의 답 길이(토큰)·창의성 같은 숫자 설정은 숨겨요.",
  },
  2: {
    name: "종량제처럼",
    desc: "종량제 플랫폼처럼 세밀하게 써요. 1단계에 더해 기억 세부 조정, 프리셋의 최대 응답 토큰, AI가 답하기 전에 생각한 내용(추론) 보기, 외국어 출력·번역이 열려요.",
  },
  3: {
    name: "프론트엔드 맛보기",
    desc: "실리태번 같은 프론트엔드 기능을 조금씩 열어요. 2단계에 더해 프리셋의 창의성(Temperature)·Top-P 조절과 정규식으로 답 모양 바꾸기(보관함 탭 · 채팅방 · 장면 캡쳐 옵션)가 열려요.",
  },
};

/** What switching to a stage turns on or off. Each switch can still be changed inside the stage. */
function switchesFor(stage: Stage): Partial<AppSettings> {
  return {
    featureStage: stage,
    showReasoning: stage >= 2,
    unlockRegex: stage >= 3,
  };
}

/** Settings > 단계: three cards (1 정량제처럼 · 2 종량제처럼 · 3 프론트엔드 맛보기) and the switches they open. */
export function StagePanel({ activeRegexCount }: { activeRegexCount: number }) {
  const { settings, updateSettings, askConfirm, toast, models, connections } = useSpoonStore();
  const stage = (Math.min(3, Math.max(1, settings.featureStage || 2)) as Stage) ?? 2;
  const connLabels = shortConnectionLabels(connections);

  const pick = async (n: Stage) => {
    if (n === stage) return;
    const ok = await askConfirm({
      title: `${n}단계로 바꿀까요?`,
      message: STAGE_INFO[n].desc,
      confirmText: "바꾸기",
    });
    if (!ok) return;
    await updateSettings(switchesFor(n));
    toast(`${n}단계 · ${STAGE_INFO[n].name}`);
  };

  return (
    <div className={styles.wrap}>
      <div className="card" style={{ padding: 20 }}>
        <div className={styles.sectionHead}>
          <h2>단계</h2>
          <span>언제든 바꿀 수 있어요</span>
        </div>
        <div className={styles.cards}>
          {([1, 2, 3] as const).map((n) => (
            <button
              key={n}
              type="button"
              className={`${styles.stageCard} ${stage === n ? styles.on : ""}`}
              onClick={() => void pick(n)}
              aria-pressed={stage === n}
            >
              <span className={styles.num}>{n}</span>
              <span className={styles.text}>
                <b>{STAGE_INFO[n].name}</b>
                <p>{STAGE_INFO[n].desc}</p>
              </span>
              {stage === n && <span className={styles.now}>지금</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
        <div className={styles.sectionHead}>
          <h2>이 단계에서 켜고 끌 수 있어요</h2>
        </div>
        <UnlockRow
          icon={<ReceiptIcon size={18} />}
          title="가격 표시"
          description="답장 영수증, 사용 내역, 모델 선택 창에 원화 금액을 보여줘요. 끄면 금액은 숨기고 사용한 토큰 수만 보여요."
          note="금액은 models.dev에 공개된 모델 가격으로 계산한 추정치예요. 모델을 만든 회사의 공식 가격을 먼저 쓰고, 오픈라우터·나노지피티 주소로 연결했다면 그 서비스의 가격을 써요. 다른 중계 서비스는 실제 청구액과 다를 수 있어요."
          checked={settings.showPrices}
          onChange={(on) => void updateSettings({ showPrices: on })}
        />
        {stage >= 2 && (
          <UnlockRow
            icon={<BrainIcon size={18} />}
            title="추론 보기"
            description="생각하는(추론) 모델이 답하기 전에 정리한 내용을 볼 수 있어요. 켜면 답장 아래에 뇌 모양 버튼이 생기고, 답장을 쓰는 동안 생각하는 내용도 보여요."
            note="추론 내용을 보내 주는 모델·API 서비스에서만 보여요. 이 기능을 켜기 전에 받은 답장도 추론이 저장돼 있으면 볼 수 있어요."
            checked={settings.showReasoning}
            onChange={(on) => void updateSettings({ showReasoning: on })}
          />
        )}
        {stage >= 2 && (
          <div className={styles.langBox}>
            <div className={styles.langHead}>
              <GlobeIcon size={18} />
              <span>
                <strong>외국어 출력 · 번역</strong>
                <small>
                  채팅방 입력창 아래 <b>출력 언어</b> 칩에서 영어·일본어·중국어를 고르면, AI는 그 언어로 쓰고 화면엔 한국어
                  번역이 보여요. AI에게 다시 보내는 대화는 언제나 원문이에요.
                </small>
              </span>
            </div>
            <label className={styles.langField}>
              <span>번역 모델</span>
              <select
                className="input"
                value={settings.translationModelConfigId ?? ""}
                onChange={(e) => void updateSettings({ translationModelConfigId: e.target.value || null })}
              >
                <option value="">대화방 모델 그대로 (기본)</option>
                {models
                  .filter((m) => m.provider !== "demo")
                  .map((m) => {
                    const conn = connLabels.get(m.connectionId);
                    return (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                        {conn ? ` · ${conn}` : ""}
                      </option>
                    );
                  })}
              </select>
              <small>번역만 싸고 빠른 모델에게 맡기면 요금을 아낄 수 있어요.</small>
            </label>
          </div>
        )}
        {stage >= 3 && (
          <UnlockRow
            icon={<CodeIcon size={18} />}
            title="정규식 탭 열기"
            description="보관함에 '정규식' 탭이 생기고, 채팅방 설정과 장면 캡쳐에 정규식 옵션이 보여요. 답장 글자를 원하는 모양으로 바꾸는 고급 기능이에요."
            checked={settings.unlockRegex}
            onChange={(on) => void updateSettings({ unlockRegex: on })}
          />
        )}
        {stage < 3 && activeRegexCount > 0 && settings.regexDisplayEnabled && (
          <p className={styles.note}>
            지금 켜져 있는 정규식 규칙 {activeRegexCount}개는 탭이 숨어 있어도 계속 적용되고 있어요. (가져온 카드·프리셋에 들어
            있던 규칙일 수 있어요)
          </p>
        )}
      </div>
    </div>
  );
}
