import crypto from "node:crypto";
import { memoryLineTokens, type MemoryCard } from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";
import { emitEvent } from "../core/events.js";
import { pushServerLog } from "../core/logger.js";
import { getAppSettings } from "../core/settings.js";
import { resolveModelConfig, streamCompletion } from "./providers.js";
import { mergeSceneBoardPatch, parseSceneBoard, type BoardPatchPayload } from "./scene-board.js";

const runningChats = new Set<string>();

export function listMemories(chatId: string): MemoryCard[] {
  const rows = getDb()
    .prepare("SELECT * FROM memories WHERE chat_id = ? ORDER BY kind DESC, archived ASC, to_seq DESC, created_at DESC")
    .all(chatId) as Array<Record<string, unknown>>;
  return rows.map(rowToMemory);
}

export function rowToMemory(r: Record<string, unknown>): MemoryCard {
  return {
    id: String(r.id),
    chatId: String(r.chat_id),
    kind: r.kind === "long" ? "long" : "short",
    fromSeq: Number(r.from_seq || 0),
    toSeq: Number(r.to_seq || 0),
    title: String(r.title || ""),
    summary: String(r.summary || ""),
    keywords: JSON.parse(String(r.keywords || "[]")),
    pinned: Boolean(r.pinned),
    archived: Boolean(r.archived),
    source: r.source === "manual" ? "manual" : "auto",
    createdAt: String(r.created_at),
  };
}

export function recordLedger(entry: {
  chatId?: string | null;
  messageId?: string | null;
  purpose: string;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
}) {
  getDb()
    .prepare(
      `INSERT INTO ledger (id, chat_id, message_id, purpose, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      crypto.randomUUID(),
      entry.chatId ?? null,
      entry.messageId ?? null,
      entry.purpose,
      entry.modelName,
      entry.inputTokens,
      entry.outputTokens,
      entry.reasoningTokens,
      entry.costUsd,
      nowIso()
    );
}

/**
 * Room for one summary reply. A summary is a few hundred tokens, but thinking models spend part of
 * the cap before they answer, so the cap is set well above what a summary needs.
 */
const SUMMARY_REPLY_ROOM = 4096;

type SummaryReply = { title: string; summary: string; keywords: string[]; boardPatch?: BoardPatchPayload };

/**
 * One call to the summary model, written to the ledger. A reply that still runs out of room is asked
 * again with no cap of our own (the model's maximum). A summary is never saved half-written: if the
 * second reply is cut off too, this throws, and the messages stay unsummarized (sent as they are)
 * until the next summary takes them in.
 */
async function askSummarizer(opts: {
  chatId: string;
  purpose: string;
  charName: string;
  system: string;
  user: string;
  temperature: number;
}): Promise<SummaryReply> {
  const model = resolveModelConfig(getAppSettings().memoryModelConfigId || null, true);
  let empty = false;
  for (const cap of [SUMMARY_REPLY_ROOM, null]) {
    const res = await streamCompletion({
      model,
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
      temperature: opts.temperature,
      maxTokens: cap,
      demoMeta: { charName: opts.charName, userName: "유저", mode: "rp", purpose: "memory" },
    });
    recordLedger({
      chatId: opts.chatId,
      purpose: opts.purpose,
      modelName: res.modelName,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      reasoningTokens: res.reasoningTokens,
      costUsd: res.costUsd,
    });
    const reply = readSummaryReply(res.content, opts.charName, Boolean(res.truncated));
    if (reply) return reply;
    empty = !res.content.trim();
  }
  throw new Error(
    empty
      ? `요약 모델(${model.displayName})이 빈 답을 보내서 이번 요약은 저장하지 않았어요. 검열에 걸렸을 수 있어요. 이 구간은 원문 그대로 보내고, 다음 요약 때 다시 정리해요.`
      : `요약 모델(${model.displayName})의 답이 중간에 끊겨서 이번 요약은 저장하지 않았어요. 이 구간은 원문 그대로 보내고, 다음 요약 때 다시 정리해요.`
  );
}

/**
 * Said to every summary prompt. Some summary models stop at the first adult or violent scene in a
 * roleplay log; this tells them the scene is fine to summarize and that its details aren't needed,
 * only what happened and what it changed between the characters.
 */
export const SUMMARY_TONE_RULE =
  "이 대화는 사용자가 쓴 창작 롤플레이입니다. 성인 장면이나 잔혹한 장면이 있어도 요약해도 괜찮습니다. 그런 장면의 행위나 묘사는 옮겨 적지 않아도 되고, 무슨 일이 있었는지와 그 일로 인물들의 관계·감정·태도가 어떻게 달라졌는지만 적으면 충분합니다(예: 'A와 B가 처음으로 관계를 가졌고, 서로에게 좋은 경험이 되어 사이가 한층 가까워졌다').";

function buildShortSystemPrompt(includeBoardSync = false): string {
  const settings = getAppSettings();
  const lenRule =
    settings.memorySummaryLength === "very_short"
      ? "1~2문장으로 매우 핵심만 간결하게"
      : settings.memorySummaryLength === "normal"
        ? "3~6문장으로 주요 대사·감정·사건을 충실하게"
        : "2~4문장으로 핵심 사건·약속·감정 변화를 짧고 명확하게";
  const extraGuide = settings.memoryCustomInstruction?.trim()
    ? `\n추가 사용자 요약 지침: ${settings.memoryCustomInstruction.trim()}`
    : "";
  const boardRule = includeBoardSync
    ? `\n또한 대화에서 확인된 최신 장면 상태가 있으면 같은 JSON 안에 선택 필드 "boardPatch"를 함께 넣어 주세요(확인되지 않은 항목은 생략): {"storyDate":"YYYY-MM-DD(명확할 때만)","timeLabel":"시각/시간대","location":"현재 장소","situation":"현재 상황 한 줄","castUpdates":[{"name":"인물명","inScene":true,"outfit":"차림새","condition":"상태/상처","relation":"관계 요약"}],"newPromises":[{"text":"새 약속/할 일","dueLabel":"기한"}],"resolvedPromises":["해결된 약속 키워드"]}`
    : "";
  return `당신은 대화 기억 정리 도우미입니다. 아래 대화를 읽고 JSON 형식으로만 답하세요: {"title": "장면 제목(20자 이내)", "summary": "${lenRule}", "keywords": ["키워드1", "키워드2", "키워드3"]}\n${SUMMARY_TONE_RULE}${boardRule}${extraGuide}`;
}

function buildLongSystemPrompt(): string {
  const settings = getAppSettings();
  const extraGuide = settings.memoryCustomInstruction?.trim()
    ? `\n추가 사용자 요약 지침: ${settings.memoryCustomInstruction.trim()}`
    : "";
  return `여러 단기 장면 요약을 하나의 장기 줄거리 단락으로 압축해 주세요. 중요한 사건·관계 변화·약속·떡밥을 빠뜨리지 말고 간결하게 정리하세요. JSON으로만 답하세요: {"title": "장기 줄거리 제목(20자 이내)", "summary": "핵심 관계·사건 압축(4~7문장)", "keywords": ["핵심키워드"]}\n${SUMMARY_TONE_RULE}${extraGuide}`;
}

function buildStorySoFarPrompt(): string {
  const settings = getAppSettings();
  const extraGuide = settings.memoryCustomInstruction?.trim()
    ? `\n추가 사용자 요약 지침: ${settings.memoryCustomInstruction.trim()}`
    : "";
  return `아래는 지금까지의 이야기를 시간 순서대로 정리한 장기 줄거리들입니다. 이것을 하나의 '앞 이야기' 단락으로 다시 압축해 주세요. 지금의 관계, 아직 지키지 않은 약속, 풀리지 않은 떡밥, 인물에게 일어난 큰 변화는 반드시 남기고, 지나간 세부 묘사는 줄이세요. JSON으로만 답하세요: {"title": "앞 이야기 제목(20자 이내)", "summary": "지금까지의 줄거리(5~8문장)", "keywords": ["핵심키워드"]}\n${SUMMARY_TONE_RULE}${extraGuide}`;
}

/** The last message an automatic scene summary covers. Cards written by hand summarize nothing, so they don't count. */
function lastSummarizedSeqOf(chatId: string): number {
  const row = getDb()
    .prepare("SELECT MAX(to_seq) as max_seq FROM memories WHERE chat_id = ? AND kind = 'short' AND source != 'manual'")
    .get(chatId) as { max_seq: number | null };
  return Number(row?.max_seq ?? 0);
}

/** Room for the whole conversation the summarizer reads at once (about 20k tokens of Korean at most). */
const TRANSCRIPT_CHARS = 30000;

/**
 * The conversation as the summarizer reads it. A reply is read whole up to its share of the room
 * (3,000 letters each for ten messages); a longer one keeps its start and its end, where scenes
 * usually turn.
 */
export function summaryTranscript(msgs: Array<{ sender_name: string; content: string }>): string {
  const per = Math.max(600, Math.min(6000, Math.floor(TRANSCRIPT_CHARS / Math.max(1, msgs.length))));
  return msgs
    .map((m) => {
      const text = m.content.replace(/\s+/g, " ").trim();
      const clipped = text.length <= per ? text : `${text.slice(0, Math.floor(per * 0.7))} … ${text.slice(-Math.floor(per * 0.3))}`;
      return `${m.sender_name}: ${clipped}`;
    })
    .join("\n");
}

export async function maybeAutoSummarize(chatId: string): Promise<MemoryCard | null> {
  const db = getDb();
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as Record<string, unknown> | undefined;
  if (!chat || !chat.memory_enabled) return null;

  const settings = getAppSettings();
  const interval = Math.max(2, settings.memoryIntervalTurns || 10);

  const fromAfter = lastSummarizedSeqOf(chatId);

  const unsummarized = db
    .prepare(
      `SELECT m.seq, m.role, m.sender_name, s.content
       FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
       WHERE m.chat_id = ? AND m.hidden = 0 AND m.seq > ? AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%')
       ORDER BY m.seq ASC`
    )
    .all(chatId, fromAfter) as Array<{ seq: number; role: string; sender_name: string; content: string }>;

  if (unsummarized.length < interval) return null;
  return summarizeRange(chatId, unsummarized);
}

export async function forceSummarizeNow(chatId: string): Promise<MemoryCard | null> {
  const db = getDb();
  const fromAfter = lastSummarizedSeqOf(chatId);

  const unsummarized = db
    .prepare(
      `SELECT m.seq, m.role, m.sender_name, s.content
       FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
       WHERE m.chat_id = ? AND m.hidden = 0 AND m.seq > ? AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%')
       ORDER BY m.seq ASC`
    )
    .all(chatId, fromAfter) as Array<{ seq: number; role: string; sender_name: string; content: string }>;

  if (unsummarized.length === 0) return null;
  return summarizeRange(chatId, unsummarized);
}

async function summarizeRange(
  chatId: string,
  msgs: Array<{ seq: number; role: string; sender_name: string; content: string }>
): Promise<MemoryCard | null> {
  if (runningChats.has(chatId)) return null;
  runningChats.add(chatId);
  try {
    const db = getDb();
    const chat = db
      .prepare("SELECT c.*, ch.name as char_name FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?")
      .get(chatId) as Record<string, unknown> | undefined;
    if (!chat) return null;

    const transcript = summaryTranscript(msgs);

    const currentBoard = parseSceneBoard(chat.scene_board);
    const shouldSyncBoard = currentBoard.enabled && currentBoard.autoSyncWithSummary;
    const parsed = await askSummarizer({
      chatId,
      purpose: "memory",
      charName: String(chat.char_name),
      system: buildShortSystemPrompt(shouldSyncBoard),
      user: transcript,
      temperature: 0.3,
    });
    if (shouldSyncBoard && parsed.boardPatch) {
      const merged = mergeSceneBoardPatch(currentBoard, parsed.boardPatch);
      db.prepare("UPDATE chats SET scene_board = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify(merged),
        nowIso(),
        chatId
      );
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    const fromSeq = msgs[0].seq;
    const toSeq = msgs[msgs.length - 1].seq;

    db.prepare(
      `INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at)
       VALUES (?, ?, 'short', ?, ?, ?, ?, ?, 0, 0, 'auto', ?)`
    ).run(id, chatId, fromSeq, toSeq, parsed.title, parsed.summary, JSON.stringify(parsed.keywords), now);

    emitEvent({
      type: "memory_created",
      chatId,
      characterName: String(chat.char_name),
      title: parsed.title,
      preview: parsed.summary,
    });

    // Auto-fold active short summaries into a long-term summary once threshold is reached.
    // The scene summary is already saved, so a failed fold doesn't fail it; the fold is tried
    // again after the next scene summary.
    if (getAppSettings().memoryLongEnabled) {
      try {
        await maybeFoldLongTerm(chatId, String(chat.char_name), false);
      } catch (e) {
        pushServerLog("error", "memory", `장기 줄거리 정리 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    return {
      id,
      chatId,
      kind: "short",
      fromSeq,
      toSeq,
      title: parsed.title,
      summary: parsed.summary,
      keywords: parsed.keywords,
      pinned: false,
      archived: false,
      source: "auto",
      createdAt: now,
    };
  } finally {
    runningChats.delete(chatId);
  }
}

export async function forceFoldLongNow(chatId: string): Promise<MemoryCard | null> {
  const db = getDb();
  const chat = db
    .prepare("SELECT ch.name as char_name FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?")
    .get(chatId) as { char_name: string } | undefined;
  if (!chat) return null;
  return maybeFoldLongTerm(chatId, chat.char_name, true);
}

async function maybeFoldLongTerm(chatId: string, charName: string, force: boolean): Promise<MemoryCard | null> {
  const db = getDb();
  const settings = getAppSettings();
  const foldCount = Math.max(2, settings.memoryFoldShortCount || 5);

  // Cards written by hand stay as they are; only automatic scene summaries are folded.
  const shorts = db
    .prepare(
      "SELECT * FROM memories WHERE chat_id = ? AND kind = 'short' AND archived = 0 AND source != 'manual' ORDER BY to_seq ASC, created_at ASC"
    )
    .all(chatId) as Array<Record<string, unknown>>;

  if (!force && shorts.length < foldCount) return null;
  if (force && shorts.length === 0) return null;

  const toFold = shorts.slice(0, Math.min(shorts.length, foldCount));
  const combined = toFold
    .map((m) => `[메시지 ${m.from_seq}-${m.to_seq}] ${m.title}: ${m.summary}`)
    .join("\n");

  const parsed = await askSummarizer({
    chatId,
    purpose: "memory_fold",
    charName,
    system: buildLongSystemPrompt(),
    user: combined,
    temperature: 0.25,
  });

  const id = crypto.randomUUID();
  const now = nowIso();
  const fromSeq = Number(toFold[0].from_seq);
  const toSeq = Number(toFold[toFold.length - 1].to_seq);

  db.prepare(
    `INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at)
     VALUES (?, ?, 'long', ?, ?, ?, ?, ?, 1, 0, 'auto', ?)`
  ).run(id, chatId, fromSeq, toSeq, parsed.title, parsed.summary, JSON.stringify(parsed.keywords), now);

  // Move folded short cards into 숨김·보관 (archived=1) instead of deleting them
  const archiveStmt = db.prepare("UPDATE memories SET archived = 1 WHERE id = ? AND pinned = 0");
  for (const m of toFold) archiveStmt.run(m.id as string);

  try {
    await maybeFoldStorySoFar(chatId, charName);
  } catch (e) {
    // The new long summary is saved either way; folding is tried again after the next one.
    pushServerLog("error", "memory", `앞 이야기 정리 실패: ${e instanceof Error ? e.message : String(e)}`);
  }

  return {
    id,
    chatId,
    kind: "long",
    fromSeq,
    toSeq,
    title: parsed.title,
    summary: parsed.summary,
    keywords: parsed.keywords,
    pinned: true,
    archived: false,
    source: "auto",
    createdAt: now,
  };
}

/**
 * Third tier. Long summaries pile up in a long story; once they take more than half of the memory
 * budget, the older half (two at least) is folded into one '앞 이야기' card, so the recent scene
 * summaries keep their room. An earlier 앞 이야기 is the oldest long card, so it is folded in again.
 */
export async function maybeFoldStorySoFar(chatId: string, charName: string): Promise<MemoryCard | null> {
  const db = getDb();
  const settings = getAppSettings();
  if (!settings.memoryLongEnabled) return null;
  const budget = Math.max(400, settings.memoryMaxTokens || 2500);

  const longs = (
    db
      .prepare(
        "SELECT * FROM memories WHERE chat_id = ? AND kind = 'long' AND archived = 0 AND source != 'manual' ORDER BY to_seq ASC, created_at ASC"
      )
      .all(chatId) as Array<Record<string, unknown>>
  ).map(rowToMemory);
  if (longs.length < 3) return null;
  const longTokens = longs.reduce((s, m) => s + memoryLineTokens(m), 0);
  if (longTokens <= budget / 2) return null;

  const toFold = longs.slice(0, Math.max(2, Math.floor(longs.length / 2)));
  const combined = toFold.map((m) => `[메시지 ${m.fromSeq}-${m.toSeq}] ${m.title}: ${m.summary}`).join("\n");

  const parsed = await askSummarizer({
    chatId,
    purpose: "memory_fold",
    charName,
    system: buildStorySoFarPrompt(),
    user: combined,
    temperature: 0.25,
  });

  const id = crypto.randomUUID();
  const now = nowIso();
  const fromSeq = toFold[0].fromSeq;
  const toSeq = toFold[toFold.length - 1].toSeq;
  db.prepare(
    `INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at)
     VALUES (?, ?, 'long', ?, ?, ?, ?, ?, 1, 0, 'auto', ?)`
  ).run(id, chatId, fromSeq, toSeq, parsed.title, parsed.summary, JSON.stringify(parsed.keywords), now);

  // Long cards are pinned when made, so they are put away regardless of the pin.
  const archiveStmt = db.prepare("UPDATE memories SET archived = 1 WHERE id = ?");
  for (const m of toFold) archiveStmt.run(m.id);

  return {
    id,
    chatId,
    kind: "long",
    fromSeq,
    toSeq,
    title: parsed.title,
    summary: parsed.summary,
    keywords: parsed.keywords,
    pinned: true,
    archived: false,
    source: "auto",
    createdAt: now,
  };
}

export async function regenerateMemory(memoryId: string): Promise<MemoryCard | null> {
  const db = getDb();
  const cur = db.prepare("SELECT * FROM memories WHERE id = ?").get(memoryId) as Record<string, unknown> | undefined;
  if (!cur) return null;

  const chatId = String(cur.chat_id);
  const chat = db
    .prepare("SELECT ch.name as char_name FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?")
    .get(chatId) as { char_name: string } | undefined;
  const charName = chat?.char_name ?? "캐릭터";
  const fromSeq = Number(cur.from_seq || 0);
  const toSeq = Number(cur.to_seq || 0);
  const kind = cur.kind === "long" ? "long" : "short";

  let systemPrompt = "";
  let userContent = "";

  if (kind === "short") {
    const msgs = db
      .prepare(
        `SELECT m.seq, m.role, m.sender_name, s.content
         FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
         WHERE m.chat_id = ? AND m.hidden = 0 AND m.seq >= ? AND m.seq <= ? AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%')
         ORDER BY m.seq ASC`
      )
      .all(chatId, fromSeq, toSeq) as Array<{ seq: number; role: string; sender_name: string; content: string }>;

    if (msgs.length === 0) {
      // Fallback: polish existing summary text
      userContent = `${cur.title}: ${cur.summary}`;
    } else {
      userContent = summaryTranscript(msgs);
    }
    systemPrompt = buildShortSystemPrompt();
  } else {
    const childShorts = db
      .prepare(
        `SELECT from_seq, to_seq, title, summary FROM memories
         WHERE chat_id = ? AND kind = 'short' AND source != 'manual' AND from_seq >= ? AND to_seq <= ?
         ORDER BY to_seq ASC`
      )
      .all(chatId, fromSeq, toSeq) as Array<{ from_seq: number; to_seq: number; title: string; summary: string }>;
    // A card that spans more than one fold is an 앞 이야기 (story so far).
    const storySoFar = childShorts.length > Math.max(2, getAppSettings().memoryFoldShortCount || 5);

    if (childShorts.length > 0) {
      userContent = childShorts
        .map((m) => `[메시지 ${m.from_seq}-${m.to_seq}] ${m.title}: ${m.summary}`)
        .join("\n");
    } else {
      const msgs = db
        .prepare(
          `SELECT m.seq, m.sender_name, s.content
           FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
           WHERE m.chat_id = ? AND m.hidden = 0 AND m.seq >= ? AND m.seq <= ? AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%')
           ORDER BY m.seq ASC`
        )
        .all(chatId, fromSeq, toSeq) as Array<{ seq: number; sender_name: string; content: string }>;
      userContent =
        msgs.length > 0
          ? summaryTranscript(msgs)
          : `${cur.title}: ${cur.summary}`;
    }
    systemPrompt = storySoFar ? buildStorySoFarPrompt() : buildLongSystemPrompt();
  }

  const parsed = await askSummarizer({
    chatId,
    purpose: "memory_regen",
    charName,
    system: systemPrompt,
    user: userContent,
    temperature: 0.3,
  });
  db.prepare("UPDATE memories SET title = ?, summary = ?, keywords = ? WHERE id = ?").run(
    parsed.title,
    parsed.summary,
    JSON.stringify(parsed.keywords),
    memoryId
  );

  const updated = db.prepare("SELECT * FROM memories WHERE id = ?").get(memoryId) as Record<string, unknown>;
  return rowToMemory(updated);
}

/**
 * The card in a summary reply, or null when the reply was cut off before it ended. A complete reply
 * is kept whole: well-formed JSON as it is, JSON with a stray quote inside the summary by its fields,
 * and a reply that ignored the JSON format as plain text.
 */
export function readSummaryReply(reply: string, fallbackName: string, cutOff = false): SummaryReply | null {
  const raw = reply.replace(/```(?:json)?/gi, "").trim();
  if (!raw) return null;
  const open = raw.indexOf("{");
  if (open < 0) {
    if (cutOff) return null;
    return { title: `${fallbackName}와의 장면 기록`, summary: raw, keywords: [fallbackName] };
  }
  const close = raw.lastIndexOf("}");
  if (close > open) {
    try {
      const obj = JSON.parse(raw.slice(open, close + 1)) as Record<string, unknown>;
      if (typeof obj.summary === "string" && obj.summary.trim()) {
        return {
          title: String(obj.title || `${fallbackName}와의 기억`).slice(0, 80),
          summary: obj.summary.trim(),
          keywords: Array.isArray(obj.keywords) ? obj.keywords.map(String).slice(0, 8) : [],
          boardPatch: obj.boardPatch && typeof obj.boardPatch === "object" ? (obj.boardPatch as BoardPatchPayload) : undefined,
        };
      }
    } catch {
      // A stray quote inside a field: read the fields by where they end instead.
    }
    const body = raw.slice(open, close + 1);
    const summary = body.match(/"summary"\s*:\s*"([\s\S]*)"\s*(?:,\s*"(?:keywords|boardPatch|title)"|}\s*$)/);
    if (summary && summary[1].trim()) {
      const unquote = (v: string) => v.replace(/\\n/g, "\n").replace(/\\(["\\/])/g, "$1").trim();
      const title = body.match(/"title"\s*:\s*"([^\n]*?)"\s*,\s*"/);
      return {
        title: (title ? unquote(title[1]) : `${fallbackName}와의 기억`).slice(0, 80),
        summary: unquote(summary[1].replace(/"\s*,\s*"(?:keywords|boardPatch|title)"[\s\S]*$/, "")),
        keywords: [fallbackName],
      };
    }
  }
  // The JSON never closed, or closed without a summary: the reply ran out before the card did.
  return null;
}
