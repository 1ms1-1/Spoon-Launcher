import crypto from "node:crypto";
import { getDb, nowIso } from "../core/db.js";
import { pushServerLog } from "../core/logger.js";
import { getAppSettings } from "../core/settings.js";
import { recordLedger } from "./memory.js";
import { resolveModelConfig, streamCompletion } from "./providers.js";

/**
 * Memory for the studio "AI 제작 상담실".
 * - The latest N turns go to the AI word for word.
 * - Older turns fold into a running summary (made by the memory model), cached per session.
 * - The conversation itself is saved per card, so it survives leaving the page and is shared
 *   between the PC and the phone.
 */

export interface ConsultTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ConsultMemory {
  summary: string;
  recent: ConsultTurn[];
  /** How many of the oldest history messages are only remembered through the summary. */
  summarizedCount: number;
  /** The summary couldn't be made, so the oldest messages were dropped without one. */
  summaryFailed: boolean;
}

const KEY_RE = /^(new|char:[A-Za-z0-9_-]{1,80})$/;
/** Fold older messages in chunks so the summary isn't rebuilt (and paid for) on every turn. */
const FOLD_CHUNK = 4;
const MAX_SESSION_MESSAGES = 600;

export function isConsultSessionKey(key: unknown): key is string {
  return typeof key === "string" && KEY_RE.test(key);
}

export function consultKeyForCharacter(characterId: string): string {
  return `char:${characterId}`;
}

function hashTurns(turns: ConsultTurn[]): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(turns.map((t) => [t.role, t.content])))
    .digest("hex")
    .slice(0, 32);
}

/** The role/content pairs the AI sees, read from the client's saved message list. */
export function turnsFromStoredMessages(messages: unknown[]): ConsultTurn[] {
  const out: ConsultTurn[] = [];
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    if (r.id === "welcome") continue;
    if ((r.role === "user" || r.role === "assistant") && typeof r.content === "string") {
      out.push({ role: r.role, content: r.content });
    }
  }
  return out;
}

interface SessionRow {
  messages: string;
  summary: string;
  summary_count: number;
  summary_hash: string;
}

function readRow(key: string): SessionRow | undefined {
  return getDb()
    .prepare("SELECT messages, summary, summary_count, summary_hash FROM studio_consults WHERE session_key = ?")
    .get(key) as SessionRow | undefined;
}

export function getConsultSession(key: string): { messages: unknown[]; summarizedCount: number } {
  const row = readRow(key);
  if (!row) return { messages: [], summarizedCount: 0 };
  let messages: unknown[] = [];
  try {
    const parsed = JSON.parse(row.messages);
    if (Array.isArray(parsed)) messages = parsed;
  } catch {
    messages = [];
  }
  // Only report the summary line if it still matches the saved messages (edits/deletes undo it).
  const turns = turnsFromStoredMessages(messages);
  const count = Number(row.summary_count || 0);
  const valid = count > 0 && count <= turns.length && hashTurns(turns.slice(0, count)) === row.summary_hash;
  return { messages, summarizedCount: valid ? count : 0 };
}

export function saveConsultSession(key: string, messages: unknown[]): void {
  const trimmed = messages.slice(-MAX_SESSION_MESSAGES);
  getDb()
    .prepare(
      `INSERT INTO studio_consults (session_key, messages, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(session_key) DO UPDATE SET messages = excluded.messages, updated_at = excluded.updated_at`
    )
    .run(key, JSON.stringify(trimmed), nowIso());
}

export function clearConsultSession(key: string): void {
  getDb().prepare("DELETE FROM studio_consults WHERE session_key = ?").run(key);
}

// ---- Saving on the server's side ----
// The page saves the whole conversation itself, but a reply can take a while. If the page is
// closed, the phone sleeps or the server restarts in the meantime, the server's own copy below
// keeps the question and the answer. The page saves the same messages again afterwards; message
// ids keep the two from doubling up.

const MSG_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export interface ConsultReplyVersion {
  content: string;
  patch: unknown;
  modelName: string;
  costUsd: number;
  truncated: boolean;
}

/**
 * - ask: a new question (`userId`) and its answer (`replyId`)
 * - answer: an answer for a question that has none yet
 * - version: another answer for an existing reply (reroll)
 * - continue: a reply that hit the output limit, now continued
 */
export type ConsultSaveOp =
  | { kind: "ask"; userId: string; replyId: string }
  | { kind: "answer"; userId: string; replyId: string }
  | { kind: "version"; replyId: string }
  | { kind: "continue"; replyId: string };

const isMsgId = (v: unknown): v is string => typeof v === "string" && v !== "welcome" && MSG_ID_RE.test(v);

export function readConsultSaveOp(raw: unknown): ConsultSaveOp | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isMsgId(r.replyId)) return null;
  if (r.kind === "ask" || r.kind === "answer") {
    return isMsgId(r.userId) ? { kind: r.kind, userId: r.userId, replyId: r.replyId } : null;
  }
  if (r.kind === "version" || r.kind === "continue") return { kind: r.kind, replyId: r.replyId };
  return null;
}

type StoredMsg = Record<string, unknown>;
const msgId = (m: unknown) => (m && typeof m === "object" ? (m as StoredMsg).id : undefined);

/** Saves a new question before the AI is asked, so it is there even if the reply never comes. */
export function saveConsultQuestion(key: string, id: string, content: string): void {
  const { messages } = getConsultSession(key);
  if (messages.some((m) => msgId(m) === id)) return;
  saveConsultSession(key, [...messages, { id, role: "user", content }]);
}

/** Writes the AI's answer into the saved conversation (see the note above). */
export function saveConsultReply(key: string, op: ConsultSaveOp, v: ConsultReplyVersion): void {
  const list = getConsultSession(key).messages.slice();
  const at = list.findIndex((m) => msgId(m) === op.replyId);
  if (op.kind === "ask" || op.kind === "answer") {
    if (at >= 0) return;
    // The question was deleted (or the conversation reset) while waiting: don't bring it back.
    const userAt = list.findIndex((m) => msgId(m) === op.userId);
    if (userAt < 0) return;
    list.splice(userAt + 1, 0, { id: op.replyId, role: "assistant", ...v });
  } else {
    if (at < 0) return;
    const m = list[at] as StoredMsg;
    const versions = Array.isArray(m.versions) ? (m.versions as StoredMsg[]) : [];
    if (op.kind === "version") {
      const current = {
        content: m.content,
        patch: m.patch ?? null,
        modelName: m.modelName,
        costUsd: m.costUsd,
        truncated: m.truncated,
      };
      const next = [...(versions.length ? versions : [current]), v];
      list[at] = { ...m, ...v, versions: next, versionIndex: next.length - 1 };
    } else {
      const change = {
        content: v.content,
        patch: v.patch ?? m.patch ?? null,
        truncated: v.truncated,
        modelName: v.modelName,
        costUsd: (Number(m.costUsd) || 0) + v.costUsd,
      };
      const vi = m.versionIndex;
      list[at] = {
        ...m,
        ...change,
        ...(versions.length && typeof vi === "number"
          ? { versions: versions.map((x, i) => (i === vi ? { ...x, ...change } : x)) }
          : {}),
      };
    }
  }
  saveConsultSession(key, list);
}

/** A new card's conversation follows it once the card is saved. */
export function copyConsultSession(fromKey: string, toKey: string): void {
  const row = readRow(fromKey);
  if (!row) return;
  getDb()
    .prepare(
      `INSERT INTO studio_consults (session_key, messages, summary, summary_count, summary_hash, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_key) DO UPDATE SET messages = excluded.messages, summary = excluded.summary,
         summary_count = excluded.summary_count, summary_hash = excluded.summary_hash, updated_at = excluded.updated_at`
    )
    .run(toKey, row.messages, row.summary, row.summary_count, row.summary_hash, nowIso());
}

function writeSummaryCache(key: string, summary: string, count: number, hash: string): void {
  getDb()
    .prepare(
      `INSERT INTO studio_consults (session_key, messages, summary, summary_count, summary_hash, updated_at)
       VALUES (?, '[]', ?, ?, ?, ?)
       ON CONFLICT(session_key) DO UPDATE SET summary = excluded.summary, summary_count = excluded.summary_count,
         summary_hash = excluded.summary_hash, updated_at = excluded.updated_at`
    )
    .run(key, summary, count, hash, nowIso());
}

const SUMMARY_SYSTEM = `당신은 봇카드 제작 상담 기록을 정리하는 비서입니다.
작가와 AI 편집자의 이전 상담 기록을, 이후 상담을 이어가는 데 필요한 내용만 한국어 개조식으로 요약하세요.
꼭 남길 것: 합의·확정된 수정 사항, 작가의 취향과 요청, 거절된 아이디어, 아직 남은 할 일.
인사말이나 반복되는 설명은 빼고, 15줄 이내로만 답하세요.`;

async function summarizeTurns(previous: string, turns: ConsultTurn[]): Promise<string> {
  const model = resolveModelConfig(getAppSettings().memoryModelConfigId || null, true);
  if (model.provider === "demo") {
    // Practice engine: keep the author's requests so the gist survives without an API call.
    const lines = turns
      .filter((t) => t.role === "user")
      .map((t) => `- 작가 요청: ${t.content.replace(/\s+/g, " ").slice(0, 80)}`);
    return [previous, ...lines].filter(Boolean).join("\n").slice(-1800);
  }
  const transcript = turns
    .map((t) => `${t.role === "user" ? "작가" : "AI 편집자"}: ${t.content.slice(0, 2500)}`)
    .join("\n\n");
  const res = await streamCompletion({
    model,
    messages: [
      { role: "system", content: SUMMARY_SYSTEM },
      {
        role: "user",
        content: `${previous ? `<기존_요약>\n${previous}\n</기존_요약>\n\n` : ""}<새로_정리할_상담>\n${transcript}\n</새로_정리할_상담>\n\n기존 요약과 새 상담을 합쳐 하나의 요약으로 다시 써 주세요.`,
      },
    ],
    temperature: 0.3,
    maxTokens: null,
  });
  recordLedger({
    purpose: "studio_consult_summary",
    modelName: res.modelName,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    reasoningTokens: res.reasoningTokens,
    costUsd: res.costUsd,
  });
  const text = res.content.trim();
  if (!text) throw new Error("요약 모델이 빈 답을 보냈어요.");
  return text.slice(0, 4000);
}

/**
 * Splits the consult history into what the AI reads word for word and what it remembers
 * through the summary. `memoryTurns` counts author+AI pairs.
 */
export async function buildConsultMemory(opts: {
  sessionKey?: string;
  history: ConsultTurn[];
  memoryTurns: number;
}): Promise<ConsultMemory> {
  const { history, sessionKey } = opts;
  const keepRaw = Math.max(2, Math.round(opts.memoryTurns) * 2);
  const dropTarget = history.length - keepRaw;
  if (dropTarget <= 0) return { summary: "", recent: history, summarizedCount: 0, summaryFailed: false };

  let baseSummary = "";
  let baseCount = 0;
  if (sessionKey) {
    const row = readRow(sessionKey);
    const count = Number(row?.summary_count || 0);
    if (row && count > 0 && count <= dropTarget && hashTurns(history.slice(0, count)) === row.summary_hash) {
      baseSummary = row.summary;
      baseCount = count;
    }
  }

  // A few messages past the window are fine: wait until a full chunk is ready to fold.
  if (dropTarget - baseCount < FOLD_CHUNK) {
    return { summary: baseSummary, recent: history.slice(baseCount), summarizedCount: baseCount, summaryFailed: false };
  }

  try {
    const summary = await summarizeTurns(baseSummary, history.slice(baseCount, dropTarget));
    if (sessionKey) writeSummaryCache(sessionKey, summary, dropTarget, hashTurns(history.slice(0, dropTarget)));
    return { summary, recent: history.slice(dropTarget), summarizedCount: dropTarget, summaryFailed: false };
  } catch (e) {
    pushServerLog("warn", "studio", "상담 요약을 만들지 못해 오래된 상담은 빼고 보냈어요.", e instanceof Error ? e.message : String(e));
    return { summary: baseSummary, recent: history.slice(dropTarget), summarizedCount: dropTarget, summaryFailed: true };
  }
}
