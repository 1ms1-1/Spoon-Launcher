import React, { useEffect, useState } from "react";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { ReceiptIcon, RefreshIcon } from "./Icons";
import styles from "./UsageHistory.module.css";

/** One AI call. Settings > 사용 내역 shows only these: no totals, no call counts. */
interface UsageItem {
  id: string;
  purpose: string;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  costKrw: number;
  createdAt: string;
}

interface UsagePage {
  items: UsageItem[];
  hasMore: boolean;
  exchangeRate: number;
}

const PURPOSES: Record<string, { label: string; tone: string }> = {
  chat: { label: "대화", tone: "accent" },
  regenerate: { label: "다시 쓰기", tone: "accent" },
  continue: { label: "이어 쓰기", tone: "accent" },
  impersonate: { label: "대필", tone: "accent" },
  proactive: { label: "선톡", tone: "accent" },
  translate: { label: "번역", tone: "sky" },
  chat_translate: { label: "번역", tone: "sky" },
  memory: { label: "기억 요약", tone: "mint" },
  memory_fold: { label: "줄거리 정리", tone: "mint" },
  memory_regen: { label: "기억 다시 쓰기", tone: "mint" },
  studio: { label: "카드 초안", tone: "violet" },
  studio_consult: { label: "제작 상담", tone: "violet" },
  studio_consult_summary: { label: "상담 요약", tone: "violet" },
  image_prompt: { label: "삽화 설명", tone: "amber" },
};

function formatKrw(krw: number): string {
  if (krw <= 0) return "₩0";
  if (krw < 1) return `₩${krw.toFixed(2)}`;
  if (krw < 10) return `₩${krw.toFixed(1)}`;
  return `₩${Math.round(krw).toLocaleString()}`;
}

function dayLabel(d: Date): string {
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return "오늘";
  if (diff === 1) return "어제";
  return d.toLocaleDateString("ko-KR", {
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
    month: "long",
    day: "numeric",
    weekday: "short",
  });
}

export function UsageHistory() {
  const { settings, toast } = useSpoonStore();
  const [items, setItems] = useState<UsageItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const showPrices = settings.showPrices;

  const load = async (more: boolean) => {
    setLoading(true);
    try {
      const last = more ? items[items.length - 1] : undefined;
      const q = last ? `?limit=40&before=${encodeURIComponent(last.createdAt)}` : "?limit=40";
      const page = await api<UsagePage>(`/api/ledger/recent${q}`);
      setItems((prev) => (more ? [...prev, ...page.items] : page.items));
      setHasMore(page.hasMore);
    } catch (e) {
      toast(e instanceof Error ? e.message : "사용 내역을 불러오지 못했어요");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, []);

  const groups: Array<{ label: string; items: UsageItem[] }> = [];
  for (const it of items) {
    const label = dayLabel(new Date(it.createdAt));
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.items.push(it);
    else groups.push({ label, items: [it] });
  }

  return (
    <div className={`card ${styles.wrap}`}>
      <div className={styles.head}>
        <div>
          <strong className={styles.title}>최근 사용 내역</strong>
          <p className={styles.sub}>AI를 부른 기록이 최근 것부터 쌓여요.</p>
        </div>
        <button className="btn btn-surface btn-icon" onClick={() => void load(false)} aria-label="새로 고침" title="새로 고침">
          <RefreshIcon size={14} />
        </button>
      </div>

      {!loading && items.length === 0 ? (
        <div className={styles.empty}>
          <ReceiptIcon size={26} />
          <p>아직 기록이 없어요. 대화를 시작하면 여기에 하나씩 쌓여요.</p>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.label} className={styles.group}>
            <div className={styles.day}>{g.label}</div>
            <ul className={styles.list}>
              {g.items.map((it) => {
                const p = PURPOSES[it.purpose] ?? { label: "기타", tone: "plain" };
                const time = new Date(it.createdAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
                return (
                  <li key={it.id} className={styles.row}>
                    <span className={`${styles.chip} ${styles[`tone_${p.tone}`] ?? ""}`}>{p.label}</span>
                    <span className={styles.main}>
                      <span className={styles.model}>{it.modelName}</span>
                      <span className={styles.meta}>
                        {time} · 입력 {it.inputTokens.toLocaleString()} · 출력 {it.outputTokens.toLocaleString()}
                        {it.reasoningTokens > 0 ? ` (생각 ${it.reasoningTokens.toLocaleString()})` : ""} 토큰
                      </span>
                    </span>
                    {showPrices && <span className={styles.cost}>{formatKrw(it.costKrw)}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {hasMore && (
        <button className={`btn btn-surface ${styles.more}`} disabled={loading} onClick={() => void load(true)}>
          {loading ? "불러오는 중..." : "더 지난 내역 보기"}
        </button>
      )}

      {showPrices && items.length > 0 && (
        <p className={styles.note}>
          금액은 공개된 모델 가격으로 어림한 값이에요. 쓰는 서비스마다 실제 청구액이 조금 다를 수 있어요.
        </p>
      )}
    </div>
  );
}
