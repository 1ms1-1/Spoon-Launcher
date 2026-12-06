import crypto from "node:crypto";
import type { MemoryCard } from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";
import { emitEvent } from "../core/events.js";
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

function buildShortSystemPrompt(includeBoardSync = false): { system: string; maxTokens: number } {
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
  return {
    system: `당신은 대화 기억 정리 도우미입니다. 아래 대화를 읽고 JSON 형식으로만 답하세요: {"title": "장면 제목(20자 이내)", "summary": "${lenRule}", "keywords": ["키워드1", "키워드2", "키워드3"]}${boardRule}${extraGuide}`,
    maxTokens: settings.memorySummaryLength === "normal" ? (includeBoardSync ? 1100 : 800) : includeBoardSync ? 800 : 500,
  };
}

function buildLongSystemPrompt(): string {
  const settings = getAppSettings();
  const extraGuide = settings.memoryCustomInstruction?.trim()
    ? `\n추가 사용자 요약 지침: ${settings.memoryCustomInstruction.trim()}`
    : "";
  return `여러 단기 장면 요약을 하나의 장기 줄거리 단락으로 압축해 주세요. 중요한 사건·관계 변화·약속·떡밥을 빠뜨리지 말고 간결하게 정리하세요. JSON으로만 답하세요: {"title": "장기 줄거리 제목(20자 이내)", "summary": "핵심 관계·사건 압축(4~7문장)", "keywords": ["핵심키워드"]}${extraGuide}`;
}

export async function maybeAutoSummarize(chatId: string): Promise<MemoryCard | null> {
  const db = getDb();
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as Record<string, unknown> | undefined;
  if (!chat || !chat.memory_enabled) return null;

  const settings = getAppSettings();
  const interval = Math.max(2, settings.memoryIntervalTurns || 10);

  const lastMem = db
    .prepare("SELECT MAX(to_seq) as max_seq FROM memories WHERE chat_id = ? AND kind = 'short'")
    .get(chatId) as { max_seq: number | null };
  const fromAfter = Number(lastMem?.max_seq ?? 0);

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
  const lastMem = db
    .prepare("SELECT MAX(to_seq) as max_seq FROM memories WHERE chat_id = ? AND kind = 'short'")
    .get(chatId) as { max_seq: number | null };
  const fromAfter = Number(lastMem?.max_seq ?? 0);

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

    const transcript = msgs
      .map((m) => `${m.sender_name}: ${m.content.replace(/\s+/g, " ").slice(0, 700)}`)
      .join("\n");

    const currentBoard = parseSceneBoard(chat.scene_board);
    const shouldSyncBoard = currentBoard.enabled && currentBoard.autoSyncWithSummary;
    const { system, maxTokens } = buildShortSystemPrompt(shouldSyncBoard);
    const model = resolveModelConfig(getAppSettings().memoryModelConfigId || null, true);
    const res = await streamCompletion({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: transcript },
      ],
      temperature: 0.3,
      maxTokens,
      demoMeta: {
        charName: String(chat.char_name),
        userName: "유저",
        mode: "rp",
        purpose: "memory",
      },
    });

    recordLedger({
      chatId,
      purpose: "memory",
      modelName: res.modelName,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      reasoningTokens: res.reasoningTokens,
      costUsd: res.costUsd,
    });

    const parsed = parseJsonLoose(res.content, String(chat.char_name));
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

    // Auto-fold active short summaries into a long-term summary once threshold is reached
    if (getAppSettings().memoryLongEnabled) {
      await maybeFoldLongTerm(chatId, String(chat.char_name), false);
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

  const shorts = db
    .prepare("SELECT * FROM memories WHERE chat_id = ? AND kind = 'short' AND archived = 0 ORDER BY to_seq ASC, created_at ASC")
    .all(chatId) as Array<Record<string, unknown>>;

  if (!force && shorts.length < foldCount) return null;
  if (force && shorts.length === 0) return null;

  const toFold = shorts.slice(0, Math.min(shorts.length, foldCount));
  const combined = toFold
    .map((m) => `[메시지 ${m.from_seq}-${m.to_seq}] ${m.title}: ${m.summary}`)
    .join("\n");

  const model = resolveModelConfig(settings.memoryModelConfigId || null, true);
  const res = await streamCompletion({
    model,
    messages: [
      { role: "system", content: buildLongSystemPrompt() },
      { role: "user", content: combined },
    ],
    temperature: 0.25,
    maxTokens: 700,
    demoMeta: { charName, userName: "유저", mode: "rp", purpose: "memory" },
  });

  recordLedger({
    chatId,
    purpose: "memory_fold",
    modelName: res.modelName,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    reasoningTokens: res.reasoningTokens,
    costUsd: res.costUsd,
  });

  const parsed = parseJsonLoose(res.content, charName);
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

  const model = resolveModelConfig(getAppSettings().memoryModelConfigId || null, true);
  let systemPrompt = "";
  let userContent = "";
  let maxTokens = 650;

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
      userContent = msgs
        .map((m) => `${m.sender_name}: ${m.content.replace(/\s+/g, " ").slice(0, 700)}`)
        .join("\n");
    }
    const built = buildShortSystemPrompt();
    systemPrompt = built.system;
    maxTokens = built.maxTokens;
  } else {
    const childShorts = db
      .prepare(
        `SELECT from_seq, to_seq, title, summary FROM memories
         WHERE chat_id = ? AND kind = 'short' AND from_seq >= ? AND to_seq <= ?
         ORDER BY to_seq ASC`
      )
      .all(chatId, fromSeq, toSeq) as Array<{ from_seq: number; to_seq: number; title: string; summary: string }>;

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
          ? msgs.map((m) => `${m.sender_name}: ${m.content.replace(/\s+/g, " ").slice(0, 500)}`).join("\n")
          : `${cur.title}: ${cur.summary}`;
    }
    systemPrompt = buildLongSystemPrompt();
    maxTokens = 750;
  }

  const res = await streamCompletion({
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userContent },
    ],
    temperature: 0.3,
    maxTokens,
    demoMeta: { charName, userName: "유저", mode: "rp", purpose: "memory" },
  });

  recordLedger({
    chatId,
    purpose: "memory_regen",
    modelName: res.modelName,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    reasoningTokens: res.reasoningTokens,
    costUsd: res.costUsd,
  });

  const parsed = parseJsonLoose(res.content, charName);
  db.prepare("UPDATE memories SET title = ?, summary = ?, keywords = ? WHERE id = ?").run(
    parsed.title,
    parsed.summary,
    JSON.stringify(parsed.keywords),
    memoryId
  );

  const updated = db.prepare("SELECT * FROM memories WHERE id = ?").get(memoryId) as Record<string, unknown>;
  return rowToMemory(updated);
}

function parseJsonLoose(
  raw: string,
  fallbackName: string
): { title: string; summary: string; keywords: string[]; boardPatch?: BoardPatchPayload } {
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const obj = JSON.parse(match[0]);
      return {
        title: String(obj.title || `${fallbackName}와의 기억`).slice(0, 80),
        summary: String(obj.summary || raw.slice(0, 300)),
        keywords: Array.isArray(obj.keywords) ? obj.keywords.map(String).slice(0, 8) : [],
        boardPatch: obj.boardPatch && typeof obj.boardPatch === "object" ? (obj.boardPatch as BoardPatchPayload) : undefined,
      };
    } catch {
      // fall through
    }
  }
  return {
    title: `${fallbackName}와의 장면 기록`,
    summary: raw.trim().slice(0, 320),
    keywords: [fallbackName],
  };
}
