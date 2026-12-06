import { estimateTokens, type AppSettings, type MemoryCard } from "@spoon/shared";

type MemorySettings = Pick<
  AppSettings,
  | "memoryRecentShortCount"
  | "memoryMaxTokens"
  | "memoryLongEnabled"
  | "memoryRecentRawLogs"
  | "memoryIntervalTurns"
  | "memoryFoldShortCount"
>;

export interface MemorySendPlan {
  /** Memory cards that go out with the next reply. */
  ids: Set<string>;
  tokens: number;
  longCount: number;
  shortCount: number;
  longTokens: number;
  shortTokens: number;
}

/** Which memory cards are sent with the next reply. Mirrors the server's prompt builder. */
export function planMemorySend(memories: MemoryCard[], settings: MemorySettings, memoryEnabled: boolean): MemorySendPlan {
  const ids = new Set<string>();
  if (!memoryEnabled) return { ids, tokens: 0, longCount: 0, shortCount: 0, longTokens: 0, shortTokens: 0 };
  const recentLimit = Math.max(1, settings.memoryRecentShortCount || 5);
  const maxTok = Math.max(400, settings.memoryMaxTokens || 2500);

  const ascActive = [...memories]
    .filter((m) => !m.archived)
    .sort((a, b) => a.toSeq - b.toSeq || a.createdAt.localeCompare(b.createdAt));

  const longCards = settings.memoryLongEnabled ? ascActive.filter((m) => m.kind === "long") : [];
  const shorts = ascActive.filter((m) => m.kind === "short");
  const autoShorts = shorts.filter((m) => m.source !== "manual");
  const manualShorts = shorts.filter((m) => m.source === "manual");
  const recentAuto = autoShorts.slice(-recentLimit);
  const recentIds = new Set(recentAuto.map((m) => m.id));
  const pinnedAuto = autoShorts.filter((m) => m.pinned && !recentIds.has(m.id));

  const ordered = [...longCards, ...manualShorts, ...pinnedAuto, ...recentAuto];
  let used = 0;
  let longCount = 0;
  let shortCount = 0;
  let longTokens = 0;
  let shortTokens = 0;
  for (const m of ordered) {
    const tag = m.kind === "long" ? "[장기 줄거리]" : "[단기 요약]";
    const tok = estimateTokens(`${tag} ${m.title}: ${m.summary}`) + 2;
    if (used + tok > maxTok && ids.size > 0) continue;
    used += tok;
    ids.add(m.id);
    if (m.kind === "long") {
      longCount++;
      longTokens += tok;
    } else {
      shortCount++;
      shortTokens += tok;
    }
  }
  return { ids, tokens: used, longCount, shortCount, longTokens, shortTokens };
}

/** 보통 · 추천 · 높음: one tap sets every memory number at once. */
export const MEMORY_LEVELS = [
  {
    id: "low",
    label: "보통",
    sub: "아껴 쓰기",
    values: { memoryRecentRawLogs: 8, memoryIntervalTurns: 10, memoryRecentShortCount: 3, memoryFoldShortCount: 5, memoryMaxTokens: 1500 },
  },
  {
    id: "recommended",
    label: "추천",
    sub: "대부분 OK",
    values: { memoryRecentRawLogs: 12, memoryIntervalTurns: 10, memoryRecentShortCount: 5, memoryFoldShortCount: 5, memoryMaxTokens: 2500 },
  },
  {
    id: "high",
    label: "높음",
    sub: "긴 이야기",
    values: { memoryRecentRawLogs: 24, memoryIntervalTurns: 8, memoryRecentShortCount: 10, memoryFoldShortCount: 8, memoryMaxTokens: 5000 },
  },
] as const;

export type MemoryLevelId = (typeof MEMORY_LEVELS)[number]["id"];

/** The level whose numbers match the current settings exactly, or null when they were tuned by hand. */
export function currentMemoryLevel(settings: MemorySettings): MemoryLevelId | null {
  for (const lv of MEMORY_LEVELS) {
    const v = lv.values;
    if (
      settings.memoryRecentRawLogs === v.memoryRecentRawLogs &&
      settings.memoryIntervalTurns === v.memoryIntervalTurns &&
      settings.memoryRecentShortCount === v.memoryRecentShortCount &&
      settings.memoryFoldShortCount === v.memoryFoldShortCount &&
      settings.memoryMaxTokens === v.memoryMaxTokens
    ) {
      return lv.id;
    }
  }
  return null;
}
