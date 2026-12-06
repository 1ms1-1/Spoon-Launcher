import crypto from "node:crypto";
import { getDb, nowIso } from "../core/db.js";
import { emitEvent } from "../core/events.js";
import { pushServerLog } from "../core/logger.js";
import { getAppSettings } from "../core/settings.js";
import { generateSceneImage } from "./image-gen.js";

/**
 * "자동 삽화": after a new AI reply in an RP room, draw the scene in the background and put the
 * picture right under that reply. The browser polls the status to show "그리는 중" and any error.
 */

export interface IllustrationStatus {
  status: "running" | "done" | "error";
  error?: string;
  at: number;
}

const states = new Map<string, IllustrationStatus>();

/**
 * Add an illustration as its own message. With `afterSeq` it goes right after that message
 * (later messages move down one), otherwise at the end. Image messages are left out of prompts.
 */
export function insertIllustrationMessage(
  chatId: string,
  url: string,
  provider: string,
  afterSeq?: number,
  /** The picture's label: "삽화", or "셀카" for a talk-room selfie. */
  alt = "삽화"
): string | null {
  const db = getDb();
  const chat = db
    .prepare("SELECT ch.name as char_name FROM chats c JOIN characters ch ON ch.id = c.character_id WHERE c.id = ?")
    .get(chatId) as { char_name: string } | undefined;
  if (!chat) return null;
  const maxSeq = Number(
    (db.prepare("SELECT COALESCE(MAX(seq), 0) as m FROM messages WHERE chat_id = ?").get(chatId) as { m: number }).m
  );
  let seq = maxSeq + 1;
  if (afterSeq !== undefined && afterSeq < maxSeq) {
    db.prepare("UPDATE messages SET seq = seq + 1 WHERE chat_id = ? AND seq > ?").run(chatId, afterSeq);
    seq = afterSeq + 1;
  }
  const msgId = crypto.randomUUID();
  const swipeId = crypto.randomUUID();
  const now = nowIso();
  db.prepare(
    `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reply_to_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
     VALUES (?, ?, ?, 'assistant', ?, ?, NULL, '[]', 0, 0, 0, ?, ?)`
  ).run(msgId, chatId, seq, chat.char_name, swipeId, now, now);
  db.prepare(
    "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at) VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?)"
  ).run(swipeId, msgId, `![${alt}](${url})`, `image:${provider}`, now);
  return msgId;
}

/**
 * Start drawing for this reply if auto illustration is on. Returns true when a drawing started.
 * The result reaches the browser as an "illustration_done" / "illustration_failed" event.
 * `generate` is swappable for tests.
 */
export function maybeStartAutoIllustration(
  chatId: string,
  replySeq: number,
  generate: typeof generateSceneImage = generateSceneImage
): boolean {
  if (!getAppSettings().autoIllustration) return false;
  const chat = getDb().prepare("SELECT mode FROM chats WHERE id = ?").get(chatId) as { mode: string } | undefined;
  if (!chat || chat.mode !== "rp") return false;
  if (states.get(chatId)?.status === "running") return false;

  states.set(chatId, { status: "running", at: Date.now() });
  void (async () => {
    try {
      const res = await generate({ prompt: "", chatId });
      insertIllustrationMessage(chatId, res.url, res.provider, replySeq);
      states.set(chatId, { status: "done", at: Date.now() });
      emitEvent({ type: "illustration_done", chatId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const error = `자동 삽화를 그리지 못했어요: ${msg}`;
      states.set(chatId, { status: "error", error, at: Date.now() });
      pushServerLog("warn", "image-gen", `자동 삽화 실패: ${msg}`);
      emitEvent({ type: "illustration_failed", chatId, error });
    }
  })();
  return true;
}

export function getIllustrationStatus(chatId: string): IllustrationStatus | null {
  return states.get(chatId) ?? null;
}

export function resetAutoIllustrationForTests(): void {
  states.clear();
}
