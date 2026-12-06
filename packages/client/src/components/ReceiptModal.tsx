import React from "react";
import { usdToKrw } from "@spoon/shared";
import { useSpoonStore } from "../store/useSpoonStore";
import { CloseIcon, ReceiptIcon } from "./Icons";

export function ReceiptModal() {
  const { receiptMessage, setReceiptMessage, settings, models } = useSpoonStore();
  if (!receiptMessage) return null;

  const swipe =
    receiptMessage.swipes.find((s) => s.id === receiptMessage.activeSwipeId) ?? receiptMessage.swipes[0];
  if (!swipe) return null;

  const showPrices = settings.showPrices;
  // Which price list the estimate used (the model's current setting; replies store only the amount).
  const priceLabel = models.find((m) => m.displayName === swipe.modelName || m.modelId === swipe.modelName)?.priceLabel;
  const rawKrw = swipe.costUsd * (settings.exchangeRateKrw || 1400);
  const krwLabel =
    rawKrw <= 0 ? "₩0" : rawKrw < 1 ? `₩${rawKrw.toFixed(1)}` : `₩${Math.round(rawKrw).toLocaleString()}`;

  return (
    <div className="modal-backdrop" onClick={() => setReceiptMessage(null)}>
      <div className="modal-box" style={{ maxWidth: 360 }} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--sp-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <ReceiptIcon size={16} />
            <strong style={{ fontSize: 14.5 }}>{showPrices ? "답변 영수증" : "사용 토큰"}</strong>
            <span className="badge badge-accent">실제 사용</span>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={() => setReceiptMessage(null)}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 11, fontSize: 13 }}>
          <Row label="사용 모델" value={swipe.modelName || "스푼 연습 엔진"} />
          <Row label="답변 길이" value={`${swipe.content.length.toLocaleString()}자`} />
          <Row label="입력 토큰" value={`${swipe.inputTokens.toLocaleString()} tok`} mono />
          <Row label="출력 토큰" value={`${swipe.outputTokens.toLocaleString()} tok`} mono />
          {swipe.reasoningTokens > 0 && (
            <Row label="추론 토큰" value={`${swipe.reasoningTokens.toLocaleString()} tok`} mono />
          )}
          {!showPrices && (
            <Row label="합계" value={`${(swipe.inputTokens + swipe.outputTokens).toLocaleString()} tok`} mono />
          )}

          {showPrices && (
          <>
          <div
            style={{
              marginTop: 4,
              padding: "12px 14px",
              borderRadius: 13,
              background: "var(--sp-surface)",
              border: "1px solid var(--sp-border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--sp-text-2)" }}>
              이번 턴 비용 (₩{settings.exchangeRateKrw}/$)
            </span>
            <strong style={{ fontFamily: "monospace", fontSize: 15, color: "var(--sp-accent)" }}>
              {krwLabel} (${swipe.costUsd.toFixed(4)})
            </strong>
          </div>
          <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, color: "var(--sp-text-muted)" }}>
            {priceLabel ? <>가격 기준: {priceLabel}. </> : null}
            공개된 모델 가격(models.dev)으로 계산한 추정치예요. 실제 청구액은 쓰는 API 서비스·중계마다 다르니, 정확한 금액은 그
            서비스의 사용 내역에서 확인해 주세요.
          </p>
          </>
          )}

          <button className="btn btn-surface" style={{ width: "100%" }} onClick={() => setReceiptMessage(null)}>
            확인
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <span style={{ color: "var(--sp-text-muted)" }}>{label}</span>
      <span style={{ fontWeight: 600, fontFamily: mono ? "monospace" : undefined }}>{value}</span>
    </div>
  );
}
