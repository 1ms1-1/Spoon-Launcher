import { estimateTokens } from "./macros.js";
import type { AppSettings, MemoryCard } from "./schemas.js";

/*
 * Which memory cards and how many raw messages go out with a reply. The server's prompt builder
 * and the room menu's memory gauge both use these, so the gauge shows exactly what is sent.
 */

type PickSettings = Pick<AppSettings, "memoryRecentShortCount" | "memoryMaxTokens" | "memoryLongEnabled">;
type PickCard = Pick<MemoryCard, "id" | "kind" | "toSeq" | "createdAt" | "title" | "summary" | "pinned" | "archived" | "source">;

/** How a card reads in the prompt. */
export function memoryLine(card: Pick<MemoryCard, "kind" | "title" | "summary">): string {
  return `${card.kind === "long" ? "[장기 줄거리]" : "[단기 요약]"} ${card.title}: ${card.summary}`;
}

export function memoryLineTokens(card: Pick<MemoryCard, "kind" | "title" | "summary">): number {
  return estimateTokens(memoryLine(card)) + 2;
}

/**
 * About how long a card is meant to be, in tokens (title and summary, as the memory window counts
 * them), following the summary length the prompts ask for. A longer card is still kept whole and
 * sent as it is; the memory window only shows it in red, so the user can trim it if they want.
 */
export function memoryCardTarget(kind: MemoryCard["kind"], summaryLength: AppSettings["memorySummaryLength"] | undefined): number {
  if (kind === "long") return 500;
  return summaryLength === "very_short" ? 100 : summaryLength === "normal" ? 350 : 200;
}

export interface MemoryPick<T> {
  /** Cards to send, in prompt order: long summaries, cards written by hand, pinned, then recent. Oldest first in each group. */
  cards: T[];
  ids: Set<string>;
  tokens: number;
  longCount: number;
  shortCount: number;
  longTokens: number;
  shortTokens: number;
}

/**
 * Picks the memory cards for the next reply within the memory token budget.
 * When not everything fits, the newest story wins: cards written by hand first, then the recent
 * scene summaries (newest first), pinned ones, and the long summaries from newest to oldest.
 * So a long story loses its oldest long summaries before it loses what just happened.
 */
export function pickMemoriesForPrompt<T extends PickCard>(memories: T[], settings: PickSettings, memoryEnabled = true): MemoryPick<T> {
  const empty: MemoryPick<T> = { cards: [], ids: new Set(), tokens: 0, longCount: 0, shortCount: 0, longTokens: 0, shortTokens: 0 };
  if (!memoryEnabled) return empty;
  const recentLimit = Math.max(1, settings.memoryRecentShortCount || 5);
  const budget = Math.max(400, settings.memoryMaxTokens || 2500);

  const active = memories
    .filter((m) => !m.archived)
    .sort((a, b) => a.toSeq - b.toSeq || a.createdAt.localeCompare(b.createdAt));
  const longs = settings.memoryLongEnabled ? active.filter((m) => m.kind === "long") : [];
  const shorts = active.filter((m) => m.kind === "short");
  const manual = shorts.filter((m) => m.source === "manual");
  const auto = shorts.filter((m) => m.source !== "manual");
  const recent = auto.slice(-recentLimit);
  const recentIds = new Set(recent.map((m) => m.id));
  const pinned = auto.filter((m) => m.pinned && !recentIds.has(m.id));

  const newestFirst = (list: T[]) => [...list].reverse();
  const byPriority = [...newestFirst(manual), ...newestFirst(recent), ...newestFirst(pinned), ...newestFirst(longs)];

  const ids = new Set<string>();
  let tokens = 0;
  for (const m of byPriority) {
    const t = memoryLineTokens(m);
    // The first card always goes, even alone over the budget.
    if (tokens + t > budget && ids.size > 0) continue;
    tokens += t;
    ids.add(m.id);
  }

  const cards = [...longs, ...manual, ...pinned, ...recent].filter((m) => ids.has(m.id));
  const pick = { ...empty, cards, ids, tokens };
  for (const m of cards) {
    const t = memoryLineTokens(m);
    if (m.kind === "long") {
      pick.longCount++;
      pick.longTokens += t;
    } else {
      pick.shortCount++;
      pick.shortTokens += t;
    }
  }
  return pick;
}

/** The last message covered by an automatic scene summary. Cards written by hand don't count: they summarize nothing. */
export function lastSummarizedSeq(memories: Array<Pick<MemoryCard, "kind" | "source" | "toSeq">>): number {
  return memories.reduce((mx, m) => (m.kind === "short" && m.source !== "manual" ? Math.max(mx, m.toSeq) : mx), 0);
}

/**
 * Where the raw chat history starts (an index into `messages`, oldest first).
 * The raw-log limit only makes sense next to memory: with memory off, everything goes (the context
 * limit still trims). With memory on, messages not yet in any summary always go as they are, even
 * past the limit, so nothing falls between the summaries and the raw log while a summary is
 * pending or after one failed.
 */
export function rawHistoryStart(
  messages: Array<{ seq: number }>,
  opts: { memoryEnabled: boolean; rawLimit: number; lastSummarizedSeq: number }
): number {
  if (!opts.memoryEnabled || opts.rawLimit <= 0) return 0;
  const byLimit = Math.max(0, messages.length - opts.rawLimit);
  const firstNew = messages.findIndex((m) => m.seq > opts.lastSummarizedSeq);
  return firstNew === -1 ? byLimit : Math.min(byLimit, firstNew);
}
