import { pickMemoriesForPrompt, type AppSettings, type MemoryCard, type MemoryPick } from "@spoon/shared";

type MemorySettings = Pick<
  AppSettings,
  | "memoryRecentShortCount"
  | "memoryMaxTokens"
  | "memoryLongEnabled"
  | "memoryRecentRawLogs"
  | "memoryIntervalTurns"
  | "memoryFoldShortCount"
>;

export type MemorySendPlan = Omit<MemoryPick<MemoryCard>, "cards">;

/** Which memory cards are sent with the next reply: the same pick the server's prompt builder makes. */
export function planMemorySend(memories: MemoryCard[], settings: MemorySettings, memoryEnabled: boolean): MemorySendPlan {
  const { cards: _cards, ...plan } = pickMemoriesForPrompt(memories, settings, memoryEnabled);
  return plan;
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
