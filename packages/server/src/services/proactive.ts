import crypto from "node:crypto";
import { isOutputLanguage, proactiveSettingsSchema, stripHtmlComments, type ProactiveSettings, type ProactiveStatus } from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";
import { emitEvent } from "../core/events.js";
import { getAppSettings } from "../core/settings.js";
import { recordLedger } from "./memory.js";
import { assembleChatPrompt } from "./prompt.js";
import { resolveModelConfig, streamCompletion } from "./providers.js";
import { translateSwipe } from "./translate.js";

const TICK_MS = 60_000;
let timer: NodeJS.Timeout | null = null;
let busy = false;

function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function inQuietHours(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export function getProactiveStatus(chatId: string): ProactiveStatus {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM proactive_rooms WHERE chat_id = ?")
    .get(chatId) as Record<string, unknown> | undefined;

  if (!row) {
    return {
      chatId,
      ...proactiveSettingsSchema.parse({}),
      nextAt: null,
      dayCount: 0,
      unanswered: 0,
      lastSentAt: null,
      lastError: null,
    };
  }
  return {
    chatId,
    enabled: Boolean(row.enabled),
    waitMinutes: Number(row.wait_minutes ?? 30),
    dailyCap: Number(row.daily_cap ?? 3),
    quietStartHour: Number(row.quiet_start_hour ?? 23),
    quietEndHour: Number(row.quiet_end_hour ?? 8),
    maxUnanswered: Number(row.max_unanswered ?? 2),
    nextAt: row.next_at ? String(row.next_at) : null,
    dayCount: row.day_key === todayKey() ? Number(row.day_count ?? 0) : 0,
    unanswered: Number(row.unanswered ?? 0),
    lastSentAt: row.last_sent_at ? String(row.last_sent_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
  };
}

export function updateProactiveSettings(chatId: string, patch: Partial<ProactiveSettings>): ProactiveStatus {
  const current = getProactiveStatus(chatId);
  const next = proactiveSettingsSchema.parse({ ...current, ...patch });
  const nextAt = next.enabled ? new Date(Date.now() + next.waitMinutes * 60_000).toISOString() : null;
  const now = nowIso();

  getDb()
    .prepare(
      `INSERT INTO proactive_rooms (
        chat_id, enabled, wait_minutes, daily_cap, quiet_start_hour, quiet_end_hour, max_unanswered, next_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET
        enabled = excluded.enabled,
        wait_minutes = excluded.wait_minutes,
        daily_cap = excluded.daily_cap,
        quiet_start_hour = excluded.quiet_start_hour,
        quiet_end_hour = excluded.quiet_end_hour,
        max_unanswered = excluded.max_unanswered,
        next_at = excluded.next_at,
        last_error = NULL,
        updated_at = excluded.updated_at`
    )
    .run(
      chatId,
      next.enabled ? 1 : 0,
      next.waitMinutes,
      next.dailyCap,
      next.quietStartHour,
      next.quietEndHour,
      next.maxUnanswered,
      nextAt,
      now
    );

  return getProactiveStatus(chatId);
}

export function onUserMessageSent(chatId: string): void {
  const db = getDb();
  const row = db
    .prepare("SELECT enabled, wait_minutes FROM proactive_rooms WHERE chat_id = ?")
    .get(chatId) as { enabled: number; wait_minutes: number } | undefined;
  if (!row || !row.enabled) return;

  const nextAt = new Date(Date.now() + row.wait_minutes * 60_000).toISOString();
  db.prepare(
    "UPDATE proactive_rooms SET unanswered = 0, next_at = ?, last_error = NULL, updated_at = ? WHERE chat_id = ?"
  ).run(nextAt, nowIso(), chatId);
}

export async function triggerProactiveNow(chatId: string, manual = false): Promise<{
  ok: boolean;
  messageId?: string;
  content?: string;
  reason?: string;
}> {
  const db = getDb();
  const chat = db
    .prepare("SELECT c.*, ch.name as char_name FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?")
    .get(chatId) as Record<string, unknown> | undefined;
  if (!chat) return { ok: false, reason: "채팅방을 찾을 수 없습니다." };
  if (chat.mode !== "talk" && !manual) return { ok: false, reason: "선톡은 톡 방에서만 동작합니다." };

  const status = getProactiveStatus(chatId);
  if (!manual) {
    if (!getAppSettings().globalProactiveEnabled) return { ok: false, reason: "전역 선톡이 꺼져 있어요." };
    if (!status.enabled) return { ok: false, reason: "이 방의 선톡이 꺼져 있어요." };
    if (status.unanswered >= status.maxUnanswered) return { ok: false, reason: "답장이 올 때까지 쉬고 있어요." };
    if (status.dayCount >= status.dailyCap) return { ok: false, reason: "오늘 선톡 상한에 도달했어요." };
    const hour = new Date().getHours();
    if (inQuietHours(hour, status.quietStartHour, status.quietEndHour)) {
      return { ok: false, reason: "방해 금지 시간대예요." };
    }
  }

  try {
    const assembled = assembleChatPrompt({ chatId, action: "proactive", modeOverride: "talk" });
    const model = resolveModelConfig(chat.model_config_id as string | null);
    const result = await streamCompletion({
      model,
      messages: assembled.messages,
      temperature: Math.min(1, assembled.temperature + 0.05),
      topP: assembled.topP,
      maxTokens: 600,
      reasoningLevel: getAppSettings().reasoningLevel,
      demoMeta: {
        charName: assembled.charName,
        userName: assembled.userName,
        mode: "talk",
        isProactive: true,
      },
    });

    const content = result.content.trim();
    if (!content) return { ok: false, reason: "빈 응답이 반환되었어요." };

    const now = nowIso();
    const msgId = crypto.randomUUID();
    const swipeId = crypto.randomUUID();
    const nextSeq =
      Number(
        (db.prepare("SELECT COALESCE(MAX(seq), 0) as m FROM messages WHERE chat_id = ?").get(chatId) as { m: number }).m
      ) + 1;

    db.prepare(
      `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, '[]', 0, 0, 1, ?, ?)`
    ).run(msgId, chatId, nextSeq, assembled.charName, swipeId, now, now);

    db.prepare(
      `INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      swipeId,
      msgId,
      content,
      result.modelName,
      result.inputTokens,
      result.outputTokens,
      result.reasoningTokens,
      result.costUsd,
      now
    );

    const preview = stripHtmlComments(content).replace(/\s+/g, " ").trim().slice(0, 120);
    db.prepare(
      `UPDATE chats SET message_count = message_count + 1, unread_count = unread_count + 1,
       last_message_preview = ?, last_message_at = ?, updated_at = ? WHERE id = ?`
    ).run(preview, now, now, chatId);

    recordLedger({
      chatId,
      messageId: msgId,
      purpose: "proactive",
      modelName: result.modelName,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      reasoningTokens: result.reasoningTokens,
      costUsd: result.costUsd,
    });

    // Foreign-language room: the Korean translation is ready before the message pops up.
    const roomLang = (db.prepare("SELECT output_lang FROM chats WHERE id = ?").get(chatId) as { output_lang?: string } | undefined)
      ?.output_lang;
    if (isOutputLanguage(roomLang)) await translateSwipe({ swipeId, from: roomLang });

    const newDayCount = status.dayCount + 1;
    const newUnanswered = status.unanswered + 1;
    // Gradually space out unanswered follow-ups
    const nextWait = status.waitMinutes * Math.max(1, newUnanswered);
    const nextAt = new Date(Date.now() + nextWait * 60_000).toISOString();

    db.prepare(
      `INSERT INTO proactive_rooms (
        chat_id, enabled, wait_minutes, daily_cap, quiet_start_hour, quiet_end_hour, max_unanswered,
        next_at, day_key, day_count, unanswered, last_sent_at, last_error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      ON CONFLICT(chat_id) DO UPDATE SET
        next_at = excluded.next_at,
        day_key = excluded.day_key,
        day_count = excluded.day_count,
        unanswered = excluded.unanswered,
        last_sent_at = excluded.last_sent_at,
        last_error = NULL,
        updated_at = excluded.updated_at`
    ).run(
      chatId,
      status.enabled ? 1 : 0,
      status.waitMinutes,
      status.dailyCap,
      status.quietStartHour,
      status.quietEndHour,
      status.maxUnanswered,
      status.enabled ? nextAt : null,
      todayKey(),
      newDayCount,
      newUnanswered,
      now,
      now
    );

    emitEvent({
      type: "proactive_message",
      chatId,
      characterName: assembled.charName,
      preview,
    });

    return { ok: true, messageId: msgId, content };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare("UPDATE proactive_rooms SET last_error = ?, updated_at = ? WHERE chat_id = ?").run(
      msg.slice(0, 200),
      nowIso(),
      chatId
    );
    return { ok: false, reason: msg };
  }
}

async function schedulerTick(): Promise<void> {
  if (busy) return;
  if (!getAppSettings().globalProactiveEnabled) return;
  busy = true;
  try {
    const db = getDb();
    const now = nowIso();
    const due = db
      .prepare(
        `SELECT p.chat_id FROM proactive_rooms p
         JOIN chats c ON c.id = p.chat_id
         WHERE p.enabled = 1 AND c.mode = 'talk' AND p.next_at IS NOT NULL AND p.next_at <= ?
         ORDER BY p.next_at ASC LIMIT 3`
      )
      .all(now) as Array<{ chat_id: string }>;

    for (const row of due) {
      const res = await triggerProactiveNow(row.chat_id, false);
      if (res.ok) break; // At most 1 proactive LLM call per tick
      // Push next_at forward by 15 min if skipped due to quiet hours / cap
      db.prepare("UPDATE proactive_rooms SET next_at = ? WHERE chat_id = ?").run(
        new Date(Date.now() + 15 * 60_000).toISOString(),
        row.chat_id
      );
    }
  } finally {
    busy = false;
  }
}

export function startProactiveScheduler(): void {
  if (timer) return;
  timer = setInterval(() => {
    void schedulerTick();
  }, TICK_MS);
  timer.unref();
}

export function stopProactiveScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
