import crypto from "node:crypto";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  chatCreateSchema,
  estimateCostUsd,
  expandMacros,
  isOutputLanguage,
  sceneBoardSchema,
  stripHtmlComments,
  type Chat,
  type ChatCostEstimate,
  type Message,
} from "@spoon/shared";
import { scrubSecretsInText } from "../core/crypto.js";
import { getDb, nowIso } from "../core/db.js";
import { emitEvent } from "../core/events.js";
import { pushServerLog } from "../core/logger.js";
import { getAppSettings } from "../core/settings.js";
import {
  forceFoldLongNow,
  forceSummarizeNow,
  listMemories,
  maybeAutoSummarize,
  recordLedger,
  regenerateMemory,
} from "../services/memory.js";
import { getIllustrationStatus, maybeStartAutoIllustration } from "../services/auto-illustration.js";
import {
  followJob,
  getRunningJob,
  startGenerationJob,
  stopGenerationJob,
  takeUnseenOutcome,
  emitJobEvent,
  type GenerationAction,
  type GenerationJob,
  type JobEvent,
} from "../services/generation-jobs.js";
import { resolveModelPrice } from "../services/pricing-catalog.js";
import { getProactiveStatus, onUserMessageSent, triggerProactiveNow, updateProactiveSettings } from "../services/proactive.js";
import { assembleChatPrompt } from "../services/prompt.js";
import { resolveModelConfig, streamCompletion } from "../services/providers.js";
import { parseSceneBoard } from "../services/scene-board.js";
import { parseIdList } from "../core/id-list.js";
import { parseTranslation, translateSwipe } from "../services/translate.js";
import {
  assetNamesOfChat,
  emptyTrash,
  listTrash,
  purgeTrash,
  removeUnreferencedAssets,
  restoreTrash,
  trashMessages,
  trashSwipe,
} from "../services/message-trash.js";

export const chatRoutes = new Hono();

function rowToChat(r: Record<string, unknown>): Chat {
  return {
    id: String(r.id),
    characterId: String(r.character_id),
    characterName: String(r.char_name || ""),
    characterAvatar: r.char_avatar ? String(r.char_avatar) : null,
    characterAccent: String(r.char_accent || "#355070"),
    title: String(r.title),
    mode: r.mode === "talk" ? "talk" : "rp",
    pinned: Boolean(r.pinned_at),
    personaId: r.persona_id ? String(r.persona_id) : null,
    presetId: r.preset_id ? String(r.preset_id) : null,
    modelConfigId: r.model_config_id ? String(r.model_config_id) : null,
    userNote: String(r.user_note || ""),
    memoryEnabled: Boolean(r.memory_enabled),
    maxOutputBoost: Boolean(r.max_output_boost),
    choiceMode: Boolean(r.choice_mode),
    outputLang: isOutputLanguage(r.output_lang) ? r.output_lang : "",
    lorebookIds: parseIdList(r.lorebook_ids),
    sceneBoard: parseSceneBoard(r.scene_board),
    draft: String(r.draft || ""),
    parentChatId: r.parent_chat_id ? String(r.parent_chat_id) : null,
    branchFromSeq: r.branch_from_seq !== null && r.branch_from_seq !== undefined ? Number(r.branch_from_seq) : null,
    unreadCount: Number(r.unread_count || 0),
    messageCount: Number(r.message_count || 0),
    lastMessagePreview: String(r.last_message_preview || ""),
    lastMessageAt: String(r.last_message_at),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function hydrateMessages(chatId: string, limit = 80, beforeSeq?: number): { messages: Message[]; hasMore: boolean } {
  const db = getDb();
  const rows = (
    beforeSeq !== undefined
      ? db
          .prepare("SELECT * FROM messages WHERE chat_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?")
          .all(chatId, beforeSeq, limit + 1)
      : db.prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT ?").all(chatId, limit + 1)
  ) as Array<Record<string, unknown>>;

  const hasMore = rows.length > limit;
  const slice = rows.slice(0, limit).reverse();

  const swipeStmt = db.prepare(
    `SELECT id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at,
            length(reasoning) > 0 as has_reasoning, translation
     FROM swipes WHERE message_id = ? ORDER BY created_at ASC`
  );
  const messages: Message[] = slice.map((m) => {
    const swipes = (swipeStmt.all(m.id as string) as Array<Record<string, unknown>>).map((s) => ({
      id: String(s.id),
      content: String(s.content || ""),
      modelName: s.model_name ? String(s.model_name) : null,
      inputTokens: Number(s.input_tokens || 0),
      outputTokens: Number(s.output_tokens || 0),
      reasoningTokens: Number(s.reasoning_tokens || 0),
      costUsd: Number(s.cost_usd || 0),
      hasReasoning: Boolean(s.has_reasoning),
      translation: parseTranslation(s.translation),
      createdAt: String(s.created_at),
    }));
    const active = swipes.find((s) => s.id === m.active_swipe_id) ?? swipes[0];
    return {
      id: String(m.id),
      chatId: String(m.chat_id),
      seq: Number(m.seq),
      role: (m.role === "user" || m.role === "system" ? m.role : "assistant") as Message["role"],
      senderName: String(m.sender_name),
      content: active?.content ?? "",
      activeSwipeId: active?.id ?? String(m.active_swipe_id),
      swipes,
      replyToId: m.reply_to_id ? String(m.reply_to_id) : null,
      reactions: JSON.parse(String(m.reactions || "[]")),
      bookmarked: Boolean(m.bookmarked),
      hidden: Boolean(m.hidden),
      isProactive: Boolean(m.is_proactive),
      createdAt: String(m.created_at),
      updatedAt: String(m.updated_at),
    };
  });
  return { messages, hasMore };
}

function refreshChatSummary(chatId: string): void {
  const db = getDb();
  const cnt = Number(
    (db.prepare("SELECT COUNT(*) as c FROM messages WHERE chat_id = ?").get(chatId) as { c: number }).c
  );
  const last = db
    .prepare(
      `SELECT m.created_at, s.content FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
       WHERE m.chat_id = ? ORDER BY m.seq DESC LIMIT 1`
    )
    .get(chatId) as { created_at: string; content: string } | undefined;
  const now = nowIso();
  db.prepare("UPDATE chats SET message_count = ?, last_message_preview = ?, last_message_at = ?, updated_at = ? WHERE id = ?").run(
    cnt,
    last ? stripHtmlComments(last.content).replace(/\s+/g, " ").trim().slice(0, 120) : "",
    last ? last.created_at : now,
    now,
    chatId
  );
}

// Chats CRUD
chatRoutes.get("/chats", (c) => {
  const rows = getDb()
    .prepare(
      `SELECT c.*, ch.name as char_name, ch.avatar_url as char_avatar, ch.accent_color as char_accent
       FROM chats c JOIN characters ch ON ch.id = c.character_id
       ORDER BY CASE WHEN c.pinned_at IS NULL THEN 1 ELSE 0 END, c.last_message_at DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return c.json({ ok: true, data: rows.map(rowToChat) });
});

chatRoutes.post("/chats", async (c) => {
  const input = chatCreateSchema.parse(await c.req.json());
  const db = getDb();
  const char = db.prepare("SELECT * FROM characters WHERE id = ?").get(input.characterId) as
    | Record<string, unknown>
    | undefined;
  if (!char) return c.json({ ok: false, error: "캐릭터를 찾을 수 없습니다." }, 404);

  // Apply default RoomSetup template for this mode if one exists
  const defaultSetup = db
    .prepare("SELECT * FROM room_setups WHERE mode = ? AND is_default = 1 LIMIT 1")
    .get(input.mode) as Record<string, unknown> | undefined;

  const personaIdTarget = input.personaId ?? (defaultSetup?.persona_id ? String(defaultSetup.persona_id) : null);
  const presetIdTarget = input.presetId ?? (defaultSetup?.preset_id ? String(defaultSetup.preset_id) : null);
  const modelIdTarget = input.modelConfigId ?? (defaultSetup?.model_config_id ? String(defaultSetup.model_config_id) : null);

  const persona = personaIdTarget
    ? (db.prepare("SELECT * FROM personas WHERE id = ?").get(personaIdTarget) as Record<string, unknown> | undefined)
    : (db.prepare("SELECT * FROM personas WHERE is_default = 1 LIMIT 1").get() as Record<string, unknown> | undefined);

  const preset = presetIdTarget
    ? (db.prepare("SELECT id FROM presets WHERE id = ?").get(presetIdTarget) as { id: string } | undefined)
    : (db.prepare("SELECT id FROM presets WHERE mode = ? AND is_default = 1 LIMIT 1").get(input.mode) as
        | { id: string }
        | undefined);

  const defaultModel = modelIdTarget
    ? { id: modelIdTarget }
    : (db.prepare("SELECT id FROM model_configs WHERE is_default_chat = 1 LIMIT 1").get() as
        | { id: string }
        | undefined);

  const id = crypto.randomUUID();
  const now = nowIso();
  const useTrans = Boolean(char.use_translation);
  const charName = String((useTrans && char.translated_name) || char.name);
  const title = input.title?.trim() || `${charName} · ${input.mode === "talk" ? "톡방" : "새 이야기"}`;

  db.prepare(
    `INSERT INTO chats (
      id, character_id, title, mode, persona_id, preset_id, model_config_id,
      user_note, memory_enabled, max_output_boost, choice_mode, draft, unread_count,
      message_count, last_message_preview, last_message_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, 0, '', ?, ?, ?)`
  ).run(
    id,
    input.characterId,
    title,
    input.mode,
    persona?.id ? String(persona.id) : null,
    preset?.id ? String(preset.id) : null,
    defaultModel?.id ? String(defaultModel.id) : null,
    String(defaultSetup?.user_note || ""),
    defaultSetup ? Number(defaultSetup.memory_enabled ?? 1) : 1,
    defaultSetup ? Number(defaultSetup.max_output_boost ?? 0) : 0,
    defaultSetup ? Number(defaultSetup.choice_mode ?? 0) : 0,
    now,
    now,
    now
  );

  // If setup specifies exact global user notes, apply per-chat note bindings
  if (defaultSetup) {
    const enabledIds = new Set<string>(JSON.parse(String(defaultSetup.enabled_note_ids || "[]")));
    const allNotes = db.prepare("SELECT id FROM user_notes").all() as Array<{ id: string }>;
    const stmt = db.prepare(
      "INSERT OR REPLACE INTO chat_user_notes (chat_id, note_id, enabled) VALUES (?, ?, ?)"
    );
    for (const n of allNotes) {
      stmt.run(id, n.id, enabledIds.has(n.id) ? 1 : 0);
    }
  }

  // Add first greeting message if present
  const primaryFirst = String((useTrans && char.translated_first_message) || char.first_message || "");
  const altGreetings: string[] = JSON.parse(String(char.alternate_greetings || "[]"));
  const greetings = [primaryFirst, ...altGreetings].filter((g) => g.trim());

  // Talk rooms start empty: the greeting is usually an RP scene opener. A character made for talk
  // (default mode "talk") keeps its greeting, since that was written as a chat message.
  const useGreeting = input.mode !== "talk" || char.default_mode === "talk";
  if (useGreeting && greetings.length > 0) {
    const msgId = crypto.randomUUID();
    const userName = String(persona?.name || "유저");
    const swipeIds = greetings.map(() => crypto.randomUUID());
    const chosenIdx = Math.min(swipeIds.length - 1, Math.max(0, input.greetingIndex));
    db.prepare(
      `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
       VALUES (?, ?, 1, 'assistant', ?, ?, '[]', 0, 0, 0, ?, ?)`
    ).run(msgId, id, charName, swipeIds[chosenIdx], now, now);

    greetings.forEach((g, idx) => {
      db.prepare(
        "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at) VALUES (?, ?, ?, NULL, 0, 0, 0, 0, ?)"
      ).run(swipeIds[idx], msgId, expandMacros(g, { char: charName, user: userName }), now);
    });
    refreshChatSummary(id);
  }

  if (input.mode === "talk") {
    const pEnabled = defaultSetup ? Number(defaultSetup.proactive_enabled ?? 0) : 0;
    const pWait = defaultSetup ? Number(defaultSetup.proactive_wait_minutes ?? 30) : 30;
    const pNextAt = pEnabled ? new Date(Date.now() + pWait * 60_000).toISOString() : null;
    db.prepare(
      `INSERT OR IGNORE INTO proactive_rooms (chat_id, enabled, wait_minutes, daily_cap, quiet_start_hour, quiet_end_hour, max_unanswered, next_at, updated_at)
       VALUES (?, ?, ?, 3, 23, 8, 2, ?, ?)`
    ).run(id, pEnabled, pWait, pNextAt, now);
  }

  const row = db
    .prepare(
      `SELECT c.*, ch.name as char_name, ch.avatar_url as char_avatar, ch.accent_color as char_accent
       FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?`
    )
    .get(id) as Record<string, unknown>;
  return c.json({ ok: true, data: rowToChat(row) });
});

chatRoutes.get("/chats/:id", (c) => {
  const id = c.req.param("id");
  const db = getDb();
  const row = db
    .prepare(
      `SELECT c.*, ch.name as char_name, ch.avatar_url as char_avatar, ch.accent_color as char_accent
       FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);
  // Mark read on open
  if (Number(row.unread_count || 0) > 0) {
    db.prepare("UPDATE chats SET unread_count = 0 WHERE id = ?").run(id);
    row.unread_count = 0;
  }
  const beforeSeq = c.req.query("beforeSeq") ? Number(c.req.query("beforeSeq")) : undefined;
  const limit = Math.min(200, Math.max(20, Number(c.req.query("limit") || 80)));
  const { messages, hasMore } = hydrateMessages(id, limit, beforeSeq);
  return c.json({ ok: true, data: { chat: rowToChat(row), messages, hasMore } });
});

chatRoutes.patch("/chats/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM chats WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);

  const nextBoardJson =
    body.sceneBoard !== undefined
      ? JSON.stringify(sceneBoardSchema.parse(body.sceneBoard))
      : String(cur.scene_board || "{}");

  let nextTitle = String(cur.title);
  if (body.title !== undefined) {
    nextTitle = String(body.title).replace(/\s+/g, " ").trim().slice(0, 160);
    if (!nextTitle) return c.json({ ok: false, error: "방 제목을 입력해 주세요." }, 400);
  }
  const nextPinnedAt =
    body.pinned !== undefined ? (body.pinned ? String(cur.pinned_at || "") || nowIso() : null) : (cur.pinned_at as string | null);
  const nextOutputLang =
    body.outputLang !== undefined ? (isOutputLanguage(body.outputLang) ? body.outputLang : "") : String(cur.output_lang || "");
  const nextLorebookIds =
    body.lorebookIds !== undefined
      ? JSON.stringify(parseIdList(Array.isArray(body.lorebookIds) ? body.lorebookIds : []))
      : String(cur.lorebook_ids || "[]");

  db.prepare(
    `UPDATE chats SET
      title = ?, persona_id = ?, preset_id = ?, model_config_id = ?,
      user_note = ?, memory_enabled = ?, max_output_boost = ?, choice_mode = ?, scene_board = ?, draft = ?, pinned_at = ?,
      output_lang = ?, lorebook_ids = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextTitle,
    body.personaId !== undefined ? (body.personaId ? String(body.personaId) : null) : (cur.persona_id as string | null),
    body.presetId !== undefined ? (body.presetId ? String(body.presetId) : null) : (cur.preset_id as string | null),
    body.modelConfigId !== undefined
      ? body.modelConfigId
        ? String(body.modelConfigId)
        : null
      : (cur.model_config_id as string | null),
    body.userNote !== undefined ? String(body.userNote) : String(cur.user_note || ""),
    body.memoryEnabled !== undefined ? (body.memoryEnabled ? 1 : 0) : Number(cur.memory_enabled || 0),
    body.maxOutputBoost !== undefined ? (body.maxOutputBoost ? 1 : 0) : Number(cur.max_output_boost || 0),
    body.choiceMode !== undefined ? (body.choiceMode ? 1 : 0) : Number(cur.choice_mode || 0),
    nextBoardJson,
    body.draft !== undefined ? String(body.draft) : String(cur.draft || ""),
    nextPinnedAt,
    nextOutputLang,
    nextLorebookIds,
    nowIso(),
    id
  );
  return c.json({ ok: true });
});

chatRoutes.delete("/chats/:id", (c) => {
  const id = c.req.param("id");
  // The room's pictures (illustrations, selfies, attached photos) go with it, unless something else still uses them.
  const assetNames = assetNamesOfChat(id);
  getDb().prepare("DELETE FROM chats WHERE id = ?").run(id);
  removeUnreferencedAssets(assetNames);
  return c.json({ ok: true });
});

// Branching from a message seq
chatRoutes.post("/chats/:id/branch", async (c) => {
  const parentId = c.req.param("id");
  const body = await c.req.json();
  const upToSeq = Number(body.upToSeq || 999999);
  const db = getDb();
  const parent = db.prepare("SELECT * FROM chats WHERE id = ?").get(parentId) as Record<string, unknown> | undefined;
  if (!parent) return c.json({ ok: false, error: "원본 채팅방을 찾을 수 없습니다." }, 404);

  const newChatId = crypto.randomUUID();
  const now = nowIso();
  const newTitle = String(body.title || `${parent.title} (분기)`);
  db.prepare(
    `INSERT INTO chats (
      id, character_id, title, mode, persona_id, preset_id, model_config_id,
      user_note, memory_enabled, max_output_boost, choice_mode, output_lang, lorebook_ids, scene_board, draft, parent_chat_id, branch_from_seq,
      unread_count, message_count, last_message_preview, last_message_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, 0, '', ?, ?, ?)`
  ).run(
    newChatId,
    String(parent.character_id),
    newTitle,
    String(parent.mode),
    parent.persona_id as string | null,
    parent.preset_id as string | null,
    parent.model_config_id as string | null,
    String(parent.user_note || ""),
    Number(parent.memory_enabled || 0),
    Number(parent.max_output_boost || 0),
    Number(parent.choice_mode || 0),
    String(parent.output_lang || ""),
    String(parent.lorebook_ids || "[]"),
    String(parent.scene_board || "{}"),
    parentId,
    upToSeq,
    now,
    now,
    now
  );

  // Copy messages & active swipes up to upToSeq
  const msgs = db
    .prepare("SELECT * FROM messages WHERE chat_id = ? AND seq <= ? ORDER BY seq ASC")
    .all(parentId, upToSeq) as Array<Record<string, unknown>>;
  for (const m of msgs) {
    const newMsgId = crypto.randomUUID();
    const swipes = db.prepare("SELECT * FROM swipes WHERE message_id = ? ORDER BY created_at ASC").all(m.id as string) as Array<
      Record<string, unknown>
    >;
    const mappedSwipes = swipes.map((s) => ({ s, sid: crypto.randomUUID() }));
    const activePair = mappedSwipes.find((x) => x.s.id === m.active_swipe_id) ?? mappedSwipes[0];
    const newActiveId = activePair?.sid ?? crypto.randomUUID();

    db.prepare(
      `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newMsgId,
      newChatId,
      Number(m.seq),
      String(m.role),
      String(m.sender_name),
      newActiveId,
      String(m.reactions || "[]"),
      Number(m.bookmarked || 0),
      Number(m.hidden || 0),
      Number(m.is_proactive || 0),
      String(m.created_at),
      String(m.updated_at)
    );

    for (const { s, sid } of mappedSwipes) {
      db.prepare(
        "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, reasoning, translation, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        sid,
        newMsgId,
        String(s.content || ""),
        (s.model_name as string | null) ?? null,
        Number(s.input_tokens || 0),
        Number(s.output_tokens || 0),
        Number(s.reasoning_tokens || 0),
        Number(s.cost_usd || 0),
        String(s.reasoning || ""),
        (s.translation as string | null) ?? null,
        String(s.created_at)
      );
    }
  }

  // Copy memories up to upToSeq
  const mems = db
    .prepare("SELECT * FROM memories WHERE chat_id = ? AND to_seq <= ?")
    .all(parentId, upToSeq) as Array<Record<string, unknown>>;
  for (const mem of mems) {
    db.prepare(
      "INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      crypto.randomUUID(),
      newChatId,
      String(mem.kind),
      Number(mem.from_seq || 0),
      Number(mem.to_seq || 0),
      String(mem.title || ""),
      String(mem.summary || ""),
      String(mem.keywords || "[]"),
      Number(mem.pinned || 0),
      Number(mem.archived || 0),
      String(mem.source || "auto"),
      String(mem.created_at)
    );
  }

  refreshChatSummary(newChatId);
  return c.json({ ok: true, data: { id: newChatId, title: newTitle } });
});

// Messages CRUD (create user message, edit, swipe switch, reaction, bookmark, delete)
chatRoutes.post("/chats/:id/messages", async (c) => {
  const chatId = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as Record<string, unknown> | undefined;
  if (!chat) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);

  const role = body.role === "assistant" || body.role === "system" ? body.role : "user";
  let senderName = String(body.senderName || "");
  if (!senderName) {
    if (role === "user") {
      const p = chat.persona_id
        ? (db.prepare("SELECT name FROM personas WHERE id = ?").get(chat.persona_id as string) as { name: string } | undefined)
        : undefined;
      senderName = p?.name || "유저";
    } else {
      const ch = db.prepare("SELECT name FROM characters WHERE id = ?").get(chat.character_id as string) as
        | { name: string }
        | undefined;
      senderName = ch?.name || "캐릭터";
    }
  }

  const nextSeq =
    Number(
      (db.prepare("SELECT COALESCE(MAX(seq), 0) as m FROM messages WHERE chat_id = ?").get(chatId) as { m: number }).m
    ) + 1;
  const now = nowIso();
  const msgId = crypto.randomUUID();
  const swipeId = crypto.randomUUID();
  const content = String(body.content || "");

  db.prepare(
    `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reply_to_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, 0, 0, ?, ?)`
  ).run(msgId, chatId, nextSeq, role, senderName, swipeId, body.replyToId ?? null, now, now);

  db.prepare(
    "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at) VALUES (?, ?, ?, NULL, 0, 0, 0, 0, ?)"
  ).run(swipeId, msgId, content, now);

  // Clear draft & reset proactive unanswered timer on user send
  if (role === "user") {
    db.prepare("UPDATE chats SET draft = '' WHERE id = ?").run(chatId);
    onUserMessageSent(chatId);
  }
  refreshChatSummary(chatId);
  return c.json({ ok: true, data: { id: msgId, seq: nextSeq, activeSwipeId: swipeId } });
});

chatRoutes.patch("/messages/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!msg) return c.json({ ok: false, error: "메시지를 찾을 수 없습니다." }, 404);

  if (body.content !== undefined) {
    // An edited reply's old translation no longer matches it.
    db.prepare("UPDATE swipes SET content = ?, translation = NULL WHERE id = ?").run(String(body.content), msg.active_swipe_id as string);
  }
  // "번역만 고치기": only the Korean shown on screen changes; the original the AI reads stays as it is.
  if (typeof body.translationText === "string" && body.content === undefined) {
    const sw = db.prepare("SELECT translation FROM swipes WHERE id = ?").get(msg.active_swipe_id as string) as
      | { translation: string | null }
      | undefined;
    const prev = parseTranslation(sw?.translation);
    const next = { from: prev?.from ?? "", model: prev?.model, text: body.translationText, at: nowIso() };
    db.prepare("UPDATE swipes SET translation = ? WHERE id = ?").run(JSON.stringify(next), msg.active_swipe_id as string);
  }
  if (body.activeSwipeId) {
    db.prepare("UPDATE messages SET active_swipe_id = ?, updated_at = ? WHERE id = ?").run(
      String(body.activeSwipeId),
      nowIso(),
      id
    );
  }
  if (body.bookmarked !== undefined) {
    db.prepare("UPDATE messages SET bookmarked = ? WHERE id = ?").run(body.bookmarked ? 1 : 0, id);
  }
  if (body.hidden !== undefined) {
    db.prepare("UPDATE messages SET hidden = ? WHERE id = ?").run(body.hidden ? 1 : 0, id);
  }
  if (Array.isArray(body.reactions)) {
    db.prepare("UPDATE messages SET reactions = ? WHERE id = ?").run(JSON.stringify(body.reactions), id);
  }
  refreshChatSummary(String(msg.chat_id));
  return c.json({ ok: true });
});

/** Translates the shown reply into Korean (again). The AI keeps getting the original. */
chatRoutes.post("/messages/:id/translate", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { from?: unknown };
  const msg = getDb().prepare("SELECT active_swipe_id, role FROM messages WHERE id = ?").get(id) as
    | { active_swipe_id: string; role: string }
    | undefined;
  if (!msg) return c.json({ ok: false, error: "메시지를 찾을 수 없습니다." }, 404);
  const t = await translateSwipe({ swipeId: msg.active_swipe_id, from: typeof body.from === "string" ? body.from : undefined });
  if (!t) return c.json({ ok: false, error: "번역할 내용이 없어요." }, 400);
  if (t.error) return c.json({ ok: false, error: `번역하지 못했어요: ${t.error}`, data: { translation: t } }, 502);
  return c.json({ ok: true, data: { translation: t } });
});

// Deleted messages go to the room's trash for 30 days. `cascade=true` takes every later message too.
// `discard=true` skips the trash: the text went back into the input box, so nothing is lost.
chatRoutes.delete("/messages/:id", (c) => {
  const id = c.req.param("id");
  const db = getDb();
  const msg = db.prepare("SELECT chat_id, seq FROM messages WHERE id = ?").get(id) as
    | { chat_id: string; seq: number }
    | undefined;
  if (!msg) return c.json({ ok: false, error: "메시지를 찾을 수 없습니다." }, 404);
  let deleted = 1;
  if (c.req.query("discard") === "true") {
    db.prepare("DELETE FROM messages WHERE id = ?").run(id);
  } else {
    const ids =
      c.req.query("cascade") === "true"
        ? (db.prepare("SELECT id FROM messages WHERE chat_id = ? AND seq >= ?").all(msg.chat_id, msg.seq) as Array<{ id: string }>).map(
            (r) => r.id
          )
        : [id];
    deleted = trashMessages(msg.chat_id, ids);
  }
  refreshChatSummary(msg.chat_id);
  return c.json({ ok: true, data: { deleted } });
});

// "이 답만 삭제": one swipe of a reply that has several. The reply shows a neighbouring swipe after.
chatRoutes.delete("/swipes/:id", (c) => {
  const res = trashSwipe(c.req.param("id"));
  if ("error" in res) return c.json({ ok: false, error: res.error }, 400);
  refreshChatSummary(res.chatId);
  return c.json({ ok: true, data: res });
});

// The room's trash: what was deleted in the last 30 days, newest first.
chatRoutes.get("/chats/:id/trash", (c) => c.json({ ok: true, data: listTrash(c.req.param("id")) }));

chatRoutes.post("/trash/:id/restore", (c) => {
  const res = restoreTrash(c.req.param("id"));
  if ("error" in res) return c.json({ ok: false, error: res.error }, 400);
  refreshChatSummary(res.chatId);
  return c.json({ ok: true, data: res });
});

chatRoutes.delete("/trash/:id", (c) => {
  if (!purgeTrash(c.req.param("id"))) return c.json({ ok: false, error: "휴지통에서 찾을 수 없어요." }, 404);
  return c.json({ ok: true });
});

chatRoutes.delete("/chats/:id/trash", (c) => c.json({ ok: true, data: { removed: emptyTrash(c.req.param("id")) } }));

// Delete several messages of one chat at once ("선택 삭제"). Ids from other chats are ignored.
chatRoutes.post("/chats/:id/messages/delete", async (c) => {
  const chatId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string"))] : [];
  if (ids.length === 0) return c.json({ ok: false, error: "삭제할 메시지를 골라 주세요." }, 400);
  if (ids.length > 5000) return c.json({ ok: false, error: "한 번에 5000개까지만 지울 수 있어요." }, 400);
  const db = getDb();
  const chat = db.prepare("SELECT id FROM chats WHERE id = ?").get(chatId);
  if (!chat) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);
  const deleted = trashMessages(chatId, ids);
  refreshChatSummary(chatId);
  return c.json({ ok: true, data: { deleted } });
});

// Generation (SSE Streaming: new reply, regenerate swipe, continue, impersonate)
// The reply is generated by a server-side job, so it keeps going when the browser leaves the
// chat or loses the connection. The browser follows it with SSE and can re-attach later.

type SseStream = Parameters<Parameters<typeof streamSSE>[1]>[0];

/** Writes job events to one SSE connection in order; a closed connection is ignored. */
function sseSender(stream: SseStream) {
  let chain: Promise<unknown> = Promise.resolve();
  const send = (e: JobEvent) => {
    const payload =
      e.type === "start"
        ? { modelName: e.modelName, estimatedTokens: e.estimatedTokens, action: e.action }
        : e.type === "delta" || e.type === "thinking" || e.type === "status"
          ? { text: e.text }
          : e.type === "done"
            ? e.data
            : e.type === "error"
              ? { error: e.error }
              : {};
    chain = chain.then(() => stream.writeSSE({ event: e.type, data: JSON.stringify(payload) })).catch(() => {});
  };
  return { send, flush: () => chain };
}

function followOverSse(stream: SseStream, job: GenerationJob): Promise<void> {
  const { send, flush } = sseSender(stream);
  // Closing the connection only stops following; the job itself keeps running.
  return followJob(job, send, {
    replay: true,
    onClosed: (cb) => {
      stream.onAbort(cb);
      // Already gone before we started listening: onAbort would never fire.
      if (stream.aborted) cb();
    },
  }).then(() => flush().then(() => undefined));
}

interface GenerationRequest {
  chatId: string;
  action: GenerationAction;
  targetMessageId?: string;
  instruction?: string;
  modelConfigId?: string | null;
  beforeSeq?: number;
  continuePrefix: string;
}

async function runGeneration(job: GenerationJob, req: GenerationRequest): Promise<void> {
  const { chatId, action, targetMessageId, instruction } = req;
  const db = getDb();
  let modelLabel = "";
  // What was sent (no prompt text), so a rejected request (400 etc.) can be diagnosed from the server log.
  let requestSummary = "";
  try {
    const assembled = assembleChatPrompt({
      chatId,
      beforeSeq: req.beforeSeq,
      action: action === "regenerate" ? "chat" : action,
      instruction,
      continuePrefix: req.continuePrefix,
      modelConfigId: req.modelConfigId,
    });
    const model = resolveModelConfig(req.modelConfigId ?? null);
    const reasoningLevel = getAppSettings().reasoningLevel;
    modelLabel = model.displayName;
    const roleCounts = assembled.messages.reduce<Record<string, number>>((acc, m) => {
      acc[m.role] = (acc[m.role] ?? 0) + 1;
      return acc;
    }, {});
    requestSummary = `보낸 설정: 모델 ${model.modelId} (${model.provider}) · temperature ${assembled.temperature} · top_p ${assembled.topP} · 최대 ${assembled.maxTokens}토큰 · 추론 ${reasoningLevel} · 약 ${assembled.estimatedTokens}토큰 · 메시지 ${assembled.messages.length}개 (${Object.entries(roleCounts)
      .map(([r, n]) => `${r} ${n}`)
      .join(", ")})`;

    emitJobEvent(job, { type: "start", modelName: model.displayName, estimatedTokens: assembled.estimatedTokens, action });

    const result = await streamCompletion({
      model,
      messages: assembled.messages,
      temperature: assembled.temperature,
      topP: assembled.topP,
      maxTokens: assembled.maxTokens,
      reasoningLevel,
      signal: job.controller.signal,
      callbacks: {
        onDelta: (delta) => emitJobEvent(job, { type: "delta", text: delta }),
        onThinking: (t) => emitJobEvent(job, { type: "thinking", text: t }),
      },
      demoMeta: {
        charName: assembled.charName,
        userName: assembled.userName,
        mode: assembled.mode,
      },
    });
    // Stopped (or replaced by a newer request) while finishing: keep nothing.
    if (job.controller.signal.aborted) return;
    const reasoning = (result.reasoning ?? "").trim();

    if (action === "impersonate") {
      recordLedger({
        chatId,
        purpose: "impersonate",
        modelName: result.modelName,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        reasoningTokens: result.reasoningTokens,
        costUsd: result.costUsd,
      });
      emitJobEvent(job, { type: "done", data: { impersonateText: result.content, usage: result } });
      return;
    }

    const now = nowIso();
    let savedMessageId = targetMessageId || "";
    let savedSwipeId = "";
    let newReplySeq: number | null = null;

    if (action === "regenerate" && targetMessageId) {
      savedSwipeId = crypto.randomUUID();
      db.prepare(
        "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, reasoning, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        savedSwipeId,
        targetMessageId,
        result.content,
        result.modelName,
        result.inputTokens,
        result.outputTokens,
        result.reasoningTokens,
        result.costUsd,
        reasoning,
        now
      );
      db.prepare("UPDATE messages SET active_swipe_id = ?, updated_at = ? WHERE id = ?").run(savedSwipeId, now, targetMessageId);
    } else if (action === "continue" && targetMessageId) {
      const target = db.prepare("SELECT active_swipe_id FROM messages WHERE id = ?").get(targetMessageId) as
        | { active_swipe_id: string }
        | undefined;
      if (target) {
        savedSwipeId = target.active_swipe_id;
        const prefix = req.continuePrefix;
        const merged = `${prefix}${prefix.endsWith("\n") ? "" : " "}${result.content}`;
        db.prepare(
          `UPDATE swipes SET content = ?, translation = NULL, output_tokens = output_tokens + ?, cost_usd = cost_usd + ?,
             reasoning = CASE WHEN ? = '' THEN reasoning WHEN reasoning = '' THEN ? ELSE reasoning || char(10) || char(10) || ? END
           WHERE id = ?`
        ).run(merged, result.outputTokens, result.costUsd, reasoning, reasoning, reasoning, savedSwipeId);
      }
    } else {
      savedMessageId = crypto.randomUUID();
      savedSwipeId = crypto.randomUUID();
      const nextSeq =
        Number((db.prepare("SELECT COALESCE(MAX(seq), 0) as m FROM messages WHERE chat_id = ?").get(chatId) as { m: number }).m) + 1;
      newReplySeq = nextSeq;
      db.prepare(
        `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
         VALUES (?, ?, ?, 'assistant', ?, ?, '[]', 0, 0, 0, ?, ?)`
      ).run(savedMessageId, chatId, nextSeq, assembled.charName, savedSwipeId, now, now);

      db.prepare(
        "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, reasoning, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        savedSwipeId,
        savedMessageId,
        result.content,
        result.modelName,
        result.inputTokens,
        result.outputTokens,
        result.reasoningTokens,
        result.costUsd,
        reasoning,
        now
      );
    }

    refreshChatSummary(chatId);
    recordLedger({
      chatId,
      messageId: savedMessageId,
      purpose: action,
      modelName: result.modelName,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      reasoningTokens: result.reasoningTokens,
      costUsd: result.costUsd,
    });

    // Foreign-language room: put the Korean translation next to the reply before it is shown.
    const roomLang = (db.prepare("SELECT output_lang FROM chats WHERE id = ?").get(chatId) as { output_lang?: string } | undefined)
      ?.output_lang;
    if (savedSwipeId && isOutputLanguage(roomLang)) {
      emitJobEvent(job, { type: "status", text: "translating" });
      await translateSwipe({ swipeId: savedSwipeId, from: roomLang, signal: job.controller.signal });
      if (job.controller.signal.aborted) return;
    }

    // "자동 삽화": draw the new scene in the background (RP rooms, when switched on).
    const illustrating = action === "chat" && newReplySeq !== null ? maybeStartAutoIllustration(chatId, newReplySeq) : false;

    const watched = emitJobEvent(job, {
      type: "done",
      data: { messageId: savedMessageId, swipeId: savedSwipeId, usage: result, illustrating },
    });
    if (!watched) {
      // Nobody was looking at this chat: count it as unread and tell the app.
      db.prepare("UPDATE chats SET unread_count = unread_count + 1 WHERE id = ?").run(chatId);
      emitEvent({
        type: "reply_ready",
        chatId,
        characterName: assembled.charName,
        preview: stripHtmlComments(result.content).replace(/\s+/g, " ").trim().slice(0, 80),
      });
    }

    // Trigger background auto-memory summarization without blocking response
    void maybeAutoSummarize(chatId).catch((e) => {
      pushServerLog("error", "memory", `자동 기억 요약 실패: ${e instanceof Error ? e.message : String(e)}`);
    });
  } catch (err) {
    if (job.controller.signal.aborted) return;
    const msg = err instanceof Error ? err.message : String(err);
    pushServerLog(
      "error",
      "generation",
      `AI 응답 생성 실패 (${action}${modelLabel ? `, ${modelLabel}` : ""}): ${msg}`,
      [requestSummary, err instanceof Error ? err.stack : ""].filter(Boolean).join("\n") || undefined
    );
    // Node's bare "fetch failed" means the AI server couldn't be reached at all.
    const friendly =
      msg === "fetch failed" ? "AI 서버에 연결하지 못했어요. 인터넷 연결이나 API 주소를 확인해 주세요." : scrubSecretsInText(msg);
    const watched = emitJobEvent(job, { type: "error", error: friendly });
    if (!watched) emitEvent({ type: "reply_failed", chatId, error: friendly });
  } finally {
    // A job must always end, even if something above returned early without a final event.
    if (!job.finished) emitJobEvent(job, { type: "stopped" });
  }
}

chatRoutes.post("/generation/stream", async (c) => {
  const body = await c.req.json();
  const chatId = String(body.chatId || "");
  const rawAction = String(body.action || "chat");
  const action: GenerationAction =
    rawAction === "regenerate" || rawAction === "continue" || rawAction === "impersonate" ? rawAction : "chat";
  const targetMessageId = body.targetMessageId ? String(body.targetMessageId) : undefined;
  const instruction = body.instruction ? String(body.instruction) : undefined;

  const db = getDb();
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as Record<string, unknown> | undefined;
  if (!chat) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);

  let beforeSeq: number | undefined;
  let continuePrefix = "";
  if (action === "regenerate" && targetMessageId) {
    const target = db.prepare("SELECT seq FROM messages WHERE id = ?").get(targetMessageId) as { seq: number } | undefined;
    if (target) beforeSeq = target.seq;
  } else if (action === "continue" && targetMessageId) {
    const target = db
      .prepare("SELECT s.content FROM messages m JOIN swipes s ON s.id = m.active_swipe_id WHERE m.id = ?")
      .get(targetMessageId) as { content: string } | undefined;
    continuePrefix = target?.content ?? "";
  }

  // A newer request for the same chat replaces any reply still being written there.
  const job = startGenerationJob(chatId, action);
  void runGeneration(job, {
    chatId,
    action,
    targetMessageId,
    instruction,
    modelConfigId: body.modelConfigId ? String(body.modelConfigId) : ((chat.model_config_id as string | null) ?? null),
    beforeSeq,
    continuePrefix,
  });

  return streamSSE(c, (stream) => followOverSse(stream, job));
});

// Come back to a chat: follow the reply still being written there, or hear how the last one ended.
chatRoutes.post("/generation/attach", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { chatId?: unknown };
  const chatId = String(body.chatId || "");
  const job = getRunningJob(chatId);
  return streamSSE(c, async (stream) => {
    if (job) {
      await followOverSse(stream, job);
      return;
    }
    const outcome = takeUnseenOutcome(chatId);
    await stream
      .writeSSE({ event: "idle", data: JSON.stringify({ outcome }) })
      .catch(() => undefined);
  });
});

chatRoutes.post("/generation/stop", async (c) => {
  const { chatId } = await c.req.json();
  const stopped = stopGenerationJob(String(chatId));
  return c.json({ ok: true, data: { stopped } });
});

// Is a reply still being written in this chat? (for the chat list / header)
chatRoutes.get("/generation/status/:chatId", (c) => {
  const job = getRunningJob(c.req.param("chatId"));
  return c.json({
    ok: true,
    data: job ? { running: true, action: job.action, startedAt: new Date(job.startedAt).toISOString() } : { running: false },
  });
});

// Auto illustration state of a chat (to show "그리는 중" after coming back).
chatRoutes.get("/chats/:id/illustration", (c) => {
  return c.json({ ok: true, data: getIllustrationStatus(c.req.param("id")) });
});

// The model's thinking for one reply (shown only when "추론 보기" is switched on).
chatRoutes.get("/swipes/:id/reasoning", (c) => {
  const row = getDb().prepare("SELECT reasoning FROM swipes WHERE id = ?").get(c.req.param("id")) as
    | { reasoning: string }
    | undefined;
  if (!row) return c.json({ ok: false, error: "메시지를 찾을 수 없습니다." }, 404);
  return c.json({ ok: true, data: { reasoning: String(row.reasoning || "") } });
});

chatRoutes.get("/generation/preview/:chatId", (c) => {
  const assembled = assembleChatPrompt({ chatId: c.req.param("chatId") });
  return c.json({ ok: true, data: assembled });
});

// Real-time cost estimate based on actual assembled prompt tokens of this chat
chatRoutes.get("/chats/:id/cost-estimate", (c) => {
  const chatId = c.req.param("id");
  const modelIdParam = c.req.query("modelConfigId") || null;
  const db = getDb();
  const chat = db.prepare("SELECT model_config_id FROM chats WHERE id = ?").get(chatId) as
    | { model_config_id: string | null }
    | undefined;
  if (!chat) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);

  const assembled = assembleChatPrompt({ chatId });
  const rate = getAppSettings().exchangeRateKrw || 1400;
  const bd = assembled.breakdown;
  const totalInput = bd.systemAndCharTokens + bd.memoryAndNoteTokens + bd.historyTokens + bd.userBufferTokens;

  const activeModel = resolveModelConfig(modelIdParam || chat.model_config_id);
  // Read the prices the user typed in (if any) from the row itself: activeModel already holds the
  // resolved price, which would make every model look like "지정 단가".
  const activeRow = db
    .prepare("SELECT input_price_per_m, output_price_per_m FROM model_configs WHERE id = ?")
    .get(activeModel.modelConfigId ?? "") as { input_price_per_m: number; output_price_per_m: number } | undefined;
  const activePrice = resolveModelPrice({
    provider: activeModel.provider,
    modelId: activeModel.modelId,
    storedInput: Number(activeRow?.input_price_per_m || 0),
    storedOutput: Number(activeRow?.output_price_per_m || 0),
    baseUrl: activeModel.baseUrl,
  });

  const toKrw1 = (usd: number) => Math.round(usd * rate * 10) / 10;
  const sysKrw = toKrw1(estimateCostUsd(bd.systemAndCharTokens, 0, activePrice.inputPricePerM, 0));
  const memKrw = toKrw1(estimateCostUsd(bd.memoryAndNoteTokens, 0, activePrice.inputPricePerM, 0));
  const histKrw = toKrw1(estimateCostUsd(bd.historyTokens + bd.userBufferTokens, 0, activePrice.inputPricePerM, 0));
  const avgOutKrw = toKrw1(estimateCostUsd(0, bd.avgOutputTokens, 0, activePrice.outputPricePerM));
  const maxOutKrw = toKrw1(estimateCostUsd(0, bd.maxOutputTokens, 0, activePrice.outputPricePerM));

  const avgTotalUsd = estimateCostUsd(totalInput, bd.avgOutputTokens, activePrice.inputPricePerM, activePrice.outputPricePerM);
  const maxTotalUsd = estimateCostUsd(totalInput, bd.maxOutputTokens, activePrice.inputPricePerM, activePrice.outputPricePerM);

  const allModels = db
    .prepare("SELECT m.*, c.base_url as conn_base_url FROM model_configs m LEFT JOIN connections c ON c.id = m.connection_id")
    .all() as Array<Record<string, unknown>>;
  const byModel: ChatCostEstimate["byModel"] = {};
  for (const m of allModels) {
    const p = resolveModelPrice({
      provider: String(m.provider),
      modelId: String(m.model_id),
      storedInput: Number(m.input_price_per_m || 0),
      storedOutput: Number(m.output_price_per_m || 0),
      baseUrl: m.conn_base_url ? String(m.conn_base_url) : undefined,
    });
    const mAvgUsd = estimateCostUsd(totalInput, bd.avgOutputTokens, p.inputPricePerM, p.outputPricePerM);
    const mMaxUsd = estimateCostUsd(totalInput, bd.maxOutputTokens, p.inputPricePerM, p.outputPricePerM);
    byModel[String(m.id)] = {
      avgKrw: toKrw1(mAvgUsd),
      maxKrw: toKrw1(mMaxUsd),
      priceSource: p.source,
      inputPricePerM: p.inputPricePerM,
      outputPricePerM: p.outputPricePerM,
    };
  }

  const estimate: ChatCostEstimate = {
    chatId,
    modelId: activeModel.modelConfigId,
    modelName: activeModel.displayName,
    priceSource: activePrice.source,
    priceLabel: activePrice.label,
    exchangeRate: rate,
    breakdown: {
      systemAndCharTokens: bd.systemAndCharTokens,
      systemAndCharKrw: sysKrw,
      memoryAndNoteTokens: bd.memoryAndNoteTokens,
      memoryAndNoteKrw: memKrw,
      historyTokens: bd.historyTokens + bd.userBufferTokens,
      historyKrw: histKrw,
      avgOutputTokens: bd.avgOutputTokens,
      avgOutputKrw: avgOutKrw,
      maxOutputTokens: bd.maxOutputTokens,
      maxOutputKrw: maxOutKrw,
      userBufferTokens: bd.userBufferTokens,
    },
    context: {
      usedTokens: assembled.estimatedTokens,
      limitTokens: assembled.inputLimitTokens,
      droppedMessages: assembled.droppedMessages,
    },
    avgTotalKrw: toKrw1(avgTotalUsd),
    maxTotalKrw: toKrw1(maxTotalUsd),
    avgTotalUsd,
    maxTotalUsd,
    byModel,
  };

  return c.json({ ok: true, data: estimate });
});

// Manual Memory Add + Summarize
chatRoutes.get("/chats/:id/memories", (c) => c.json({ ok: true, data: listMemories(c.req.param("id")) }));

chatRoutes.post("/chats/:id/memories", async (c) => {
  const chatId = c.req.param("id");
  const body = await c.req.json();
  const id = crypto.randomUUID();
  const now = nowIso();
  const maxSeq = Number(
    (getDb().prepare("SELECT COALESCE(MAX(seq), 0) as m FROM messages WHERE chat_id = ?").get(chatId) as { m: number }).m
  );
  getDb()
    .prepare(
      `INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'manual', ?)`
    )
    .run(
      id,
      chatId,
      body.kind === "long" ? "long" : "short",
      Number(body.fromSeq ?? maxSeq),
      Number(body.toSeq ?? maxSeq),
      String(body.title || "직접 적은 기억"),
      String(body.summary || ""),
      JSON.stringify(Array.isArray(body.keywords) ? body.keywords.map(String) : []),
      body.pinned ? 1 : 0,
      now
    );
  return c.json({ ok: true, data: { id } });
});

// Per-chat Global User Notes (attach / detach)
chatRoutes.get("/chats/:id/user-notes", (c) => {
  const chatId = c.req.param("id");
  const db = getDb();
  const notes = db
    .prepare("SELECT id, title, content, global_enabled FROM user_notes ORDER BY created_at DESC")
    .all() as Array<{ id: string; title: string; content: string; global_enabled: number }>;
  const overrides = db
    .prepare("SELECT note_id, enabled FROM chat_user_notes WHERE chat_id = ?")
    .all(chatId) as Array<{ note_id: string; enabled: number }>;
  const map = new Map(overrides.map((o) => [o.note_id, Boolean(o.enabled)]));
  return c.json({
    ok: true,
    data: notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      globalEnabled: Boolean(n.global_enabled),
      attached: map.has(n.id) ? Boolean(map.get(n.id)) : Boolean(n.global_enabled),
    })),
  });
});

chatRoutes.put("/chats/:id/user-notes/:noteId", async (c) => {
  const chatId = c.req.param("id");
  const noteId = c.req.param("noteId");
  const body = await c.req.json();
  getDb()
    .prepare("INSERT OR REPLACE INTO chat_user_notes (chat_id, note_id, enabled) VALUES (?, ?, ?)")
    .run(chatId, noteId, body.attached ? 1 : 0);
  return c.json({ ok: true });
});

// Per-chat UI Components (JSX / HTML attach & detach)
chatRoutes.get("/chats/:id/ui-components", (c) => {
  const chatId = c.req.param("id");
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM ui_components ORDER BY created_at ASC")
    .all() as Array<Record<string, unknown>>;
  const overrides = db
    .prepare("SELECT component_id, enabled FROM chat_ui_components WHERE chat_id = ?")
    .all(chatId) as Array<{ component_id: string; enabled: number }>;
  const map = new Map(overrides.map((o) => [o.component_id, Boolean(o.enabled)]));
  return c.json({
    ok: true,
    data: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      tagName: String(r.tag_name),
      kind: r.kind === "jsx" ? "jsx" : "html",
      description: String(r.description || ""),
      promptGuide: String(r.prompt_guide || ""),
      templateCode: String(r.template_code || ""),
      globalEnabled: Boolean(r.global_enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      attached: map.has(String(r.id)) ? Boolean(map.get(String(r.id))) : Boolean(r.global_enabled),
    })),
  });
});

chatRoutes.put("/chats/:id/ui-components/:compId", async (c) => {
  const chatId = c.req.param("id");
  const compId = c.req.param("compId");
  const body = await c.req.json();
  const isOn = body.attached !== undefined ? Boolean(body.attached) : Boolean(body.enabled);
  getDb()
    .prepare("INSERT OR REPLACE INTO chat_ui_components (chat_id, component_id, enabled) VALUES (?, ?, ?)")
    .run(chatId, compId, isOn ? 1 : 0);
  return c.json({ ok: true });
});

// Room Setup Presets (Save all room settings & reuse on every new room!)
chatRoutes.get("/room-setups", (c) => {
  const rows = getDb()
    .prepare("SELECT * FROM room_setups ORDER BY is_default DESC, updated_at DESC")
    .all() as Array<Record<string, unknown>>;
  return c.json({
    ok: true,
    data: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      mode: r.mode === "talk" ? "talk" : "rp",
      isDefault: Boolean(r.is_default),
      personaId: r.persona_id ? String(r.persona_id) : null,
      presetId: r.preset_id ? String(r.preset_id) : null,
      modelConfigId: r.model_config_id ? String(r.model_config_id) : null,
      enabledNoteIds: JSON.parse(String(r.enabled_note_ids || "[]")),
      userNote: String(r.user_note || ""),
      memoryEnabled: Boolean(r.memory_enabled),
      maxOutputBoost: Boolean(r.max_output_boost),
      choiceMode: Boolean(r.choice_mode),
      proactiveEnabled: Boolean(r.proactive_enabled),
      proactiveWaitMinutes: Number(r.proactive_wait_minutes ?? 30),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
});

chatRoutes.post("/room-setups/from-chat/:chatId", async (c) => {
  const chatId = c.req.param("chatId");
  const body = await c.req.json();
  const db = getDb();
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as Record<string, unknown> | undefined;
  if (!chat) return c.json({ ok: false, error: "채팅방을 찾을 수 없습니다." }, 404);

  const notes = db.prepare("SELECT id, global_enabled FROM user_notes").all() as Array<{ id: string; global_enabled: number }>;
  const overrides = db
    .prepare("SELECT note_id, enabled FROM chat_user_notes WHERE chat_id = ?")
    .all(chatId) as Array<{ note_id: string; enabled: number }>;
  const map = new Map(overrides.map((o) => [o.note_id, Boolean(o.enabled)]));
  const enabledNoteIds = notes
    .filter((n) => (map.has(n.id) ? map.get(n.id) : Boolean(n.global_enabled)))
    .map((n) => n.id);

  const pro = getProactiveStatus(chatId);
  const id = crypto.randomUUID();
  const now = nowIso();
  const mode = String(chat.mode || "rp");
  const isDefault = Boolean(body.isDefault);
  if (isDefault) db.prepare("UPDATE room_setups SET is_default = 0 WHERE mode = ?").run(mode);

  db.prepare(
    `INSERT INTO room_setups (
      id, name, mode, is_default, persona_id, preset_id, model_config_id, enabled_note_ids,
      user_note, memory_enabled, max_output_boost, choice_mode, proactive_enabled, proactive_wait_minutes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    String(body.name || `${mode === "talk" ? "톡" : "롤플"} 내 기본 세팅`),
    mode,
    isDefault ? 1 : 0,
    chat.persona_id as string | null,
    chat.preset_id as string | null,
    chat.model_config_id as string | null,
    JSON.stringify(enabledNoteIds),
    String(chat.user_note || ""),
    Number(chat.memory_enabled || 0),
    Number(chat.max_output_boost || 0),
    Number(chat.choice_mode || 0),
    pro.enabled ? 1 : 0,
    pro.waitMinutes,
    now,
    now
  );
  return c.json({ ok: true, data: { id } });
});

chatRoutes.post("/chats/:id/apply-setup/:setupId", (c) => {
  const chatId = c.req.param("id");
  const setupId = c.req.param("setupId");
  const db = getDb();
  const setup = db.prepare("SELECT * FROM room_setups WHERE id = ?").get(setupId) as Record<string, unknown> | undefined;
  if (!setup) return c.json({ ok: false, error: "세팅 프리셋을 찾을 수 없습니다." }, 404);

  db.prepare(
    `UPDATE chats SET
      persona_id = ?, preset_id = ?, model_config_id = ?, user_note = ?,
      memory_enabled = ?, max_output_boost = ?, choice_mode = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    setup.persona_id as string | null,
    setup.preset_id as string | null,
    setup.model_config_id as string | null,
    String(setup.user_note || ""),
    Number(setup.memory_enabled || 0),
    Number(setup.max_output_boost || 0),
    Number(setup.choice_mode || 0),
    nowIso(),
    chatId
  );

  const enabledIds = new Set<string>(JSON.parse(String(setup.enabled_note_ids || "[]")));
  const allNotes = db.prepare("SELECT id FROM user_notes").all() as Array<{ id: string }>;
  const stmt = db.prepare("INSERT OR REPLACE INTO chat_user_notes (chat_id, note_id, enabled) VALUES (?, ?, ?)");
  for (const n of allNotes) stmt.run(chatId, n.id, enabledIds.has(n.id) ? 1 : 0);

  return c.json({ ok: true });
});

chatRoutes.patch("/room-setups/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM room_setups WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "세팅 프리셋을 찾을 수 없습니다." }, 404);
  if (body.isDefault) {
    db.prepare("UPDATE room_setups SET is_default = 0 WHERE mode = ?").run(String(cur.mode));
  }
  db.prepare("UPDATE room_setups SET name = ?, is_default = ?, updated_at = ? WHERE id = ?").run(
    String(body.name ?? cur.name),
    body.isDefault !== undefined ? (body.isDefault ? 1 : 0) : Number(cur.is_default || 0),
    nowIso(),
    id
  );
  return c.json({ ok: true });
});

chatRoutes.delete("/room-setups/:id", (c) => {
  getDb().prepare("DELETE FROM room_setups WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

chatRoutes.post("/chats/:id/memories/summarize", async (c) => {
  const card = await forceSummarizeNow(c.req.param("id"));
  return c.json({ ok: true, data: card });
});

chatRoutes.post("/chats/:id/memories/fold", async (c) => {
  const card = await forceFoldLongNow(c.req.param("id"));
  return c.json({ ok: true, data: card });
});

chatRoutes.post("/memories/:id/regenerate", async (c) => {
  const card = await regenerateMemory(c.req.param("id"));
  if (!card) return c.json({ ok: false, error: "기억을 찾을 수 없습니다." }, 404);
  return c.json({ ok: true, data: card });
});

chatRoutes.patch("/memories/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "기억을 찾을 수 없습니다." }, 404);
  db.prepare(
    "UPDATE memories SET kind = ?, title = ?, summary = ?, keywords = ?, pinned = ?, archived = ? WHERE id = ?"
  ).run(
    body.kind === "long" || body.kind === "short" ? body.kind : String(cur.kind || "short"),
    String(body.title ?? cur.title),
    String(body.summary ?? cur.summary),
    body.keywords ? JSON.stringify(body.keywords) : String(cur.keywords || "[]"),
    body.pinned !== undefined ? (body.pinned ? 1 : 0) : Number(cur.pinned || 0),
    body.archived !== undefined ? (body.archived ? 1 : 0) : Number(cur.archived || 0),
    id
  );
  return c.json({ ok: true });
});

chatRoutes.delete("/memories/:id", (c) => {
  getDb().prepare("DELETE FROM memories WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

// Proactive (Talk room)
chatRoutes.get("/chats/:id/proactive", (c) => {
  return c.json({ ok: true, data: getProactiveStatus(c.req.param("id")) });
});

chatRoutes.patch("/chats/:id/proactive", async (c) => {
  const body = await c.req.json();
  const updated = updateProactiveSettings(c.req.param("id"), body);
  return c.json({ ok: true, data: updated });
});

chatRoutes.post("/chats/:id/proactive/trigger", async (c) => {
  const res = await triggerProactiveNow(c.req.param("id"), true);
  if (!res.ok) return c.json({ ok: false, error: res.reason }, 400);
  return c.json({ ok: true, data: res });
});

// Search messages
chatRoutes.get("/search", (c) => {
  const q = (c.req.query("q") || "").trim();
  const chatId = c.req.query("chatId");
  if (!q) return c.json({ ok: true, data: [] });
  const like = `%${q}%`;
  const db = getDb();
  const rows = (
    chatId
      ? db
          .prepare(
            `SELECT m.id, m.chat_id, m.seq, m.sender_name, s.content, m.created_at, c.title as chat_title
             FROM messages m JOIN swipes s ON s.id = m.active_swipe_id JOIN chats c ON c.id = m.chat_id
             WHERE m.chat_id = ? AND s.content LIKE ? ORDER BY m.seq DESC LIMIT 40`
          )
          .all(chatId, like)
      : db
          .prepare(
            `SELECT m.id, m.chat_id, m.seq, m.sender_name, s.content, m.created_at, c.title as chat_title
             FROM messages m JOIN swipes s ON s.id = m.active_swipe_id JOIN chats c ON c.id = m.chat_id
             WHERE s.content LIKE ? ORDER BY m.created_at DESC LIMIT 40`
          )
          .all(like)
  ) as Array<Record<string, unknown>>;
  return c.json({ ok: true, data: rows });
});
