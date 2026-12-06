import { OUTPUT_LANGUAGES, isOutputLanguage, stripHtmlComments, type SwipeTranslation } from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";
import { pushServerLog } from "../core/logger.js";
import { getAppSettings } from "../core/settings.js";
import { recordLedger } from "./memory.js";
import { resolveModelConfig, streamCompletion } from "./providers.js";

/**
 * Foreign-language replies ("외국어로 받기").
 * - A room can ask the AI to write in English, Japanese or Chinese (rule in output-language.ts).
 * - Each such reply gets a Korean translation, saved on the reply itself.
 * - The AI is always sent the original text, never the translation.
 */

function langOf(id: string) {
  return OUTPUT_LANGUAGES.find((l) => l.id === id);
}

function translatorSystem(from: string, names: string[]): string {
  const source = langOf(from)?.english;
  const nameList = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  return [
    `You translate roleplay fiction${source ? ` from ${source}` : ""} into natural, fluent Korean, the way a skilled Korean web-novel translator would.`,
    "Rules:",
    "- Translate only the text inside <source>. <context> is earlier story text, given so names, tone and speech levels stay consistent. Never translate or repeat it.",
    "- Keep the paragraph breaks, markdown, *asterisks*, quotation marks, HTML tags and their attributes exactly where they are. Translate only the human-readable words.",
    "- Keep each character's voice and keep speech levels (반말/존댓말) consistent with their relationship.",
    nameList.length ? `- Write these names in Korean exactly like this: ${nameList.join(", ")}.` : "",
    "- Do not add, drop, explain, soften or summarize anything.",
    "- Reply with the Korean translation only: no notes, no quotes around it, no tags.",
  ]
    .filter(Boolean)
    .join("\n");
}

function cleanTranslation(text: string): string {
  let out = text.trim();
  out = out.replace(/^```[a-z]*\n([\s\S]*?)\n```$/i, "$1").trim();
  out = out.replace(/^<source>\s*([\s\S]*?)\s*<\/source>$/i, "$1").trim();
  return out;
}

interface SwipeRow {
  swipe_id: string;
  content: string;
  message_id: string;
  seq: number;
  chat_id: string;
  output_lang: string;
  model_config_id: string | null;
  persona_id: string | null;
  char_name: string;
  translated_name: string | null;
  use_translation: number;
}

function saveTranslation(swipeId: string, t: SwipeTranslation): void {
  getDb().prepare("UPDATE swipes SET translation = ? WHERE id = ?").run(JSON.stringify(t), swipeId);
}

export function parseTranslation(raw: unknown): SwipeTranslation | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const t = JSON.parse(raw) as SwipeTranslation;
    return t && typeof t === "object" && (typeof t.text === "string" || typeof t.error === "string") ? t : null;
  } catch {
    return null;
  }
}

/**
 * Translates one reply (a swipe) into Korean and saves the result on it. Never throws: a failure
 * is saved as `{error}` so the screen can offer "번역 다시".
 */
export async function translateSwipe(opts: {
  swipeId: string;
  /** Language of the original; defaults to the room's output language. */
  from?: string;
  signal?: AbortSignal;
}): Promise<SwipeTranslation | null> {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT s.id as swipe_id, s.content, m.id as message_id, m.seq, m.chat_id,
              ch.output_lang, ch.model_config_id, ch.persona_id,
              c.name as char_name, c.translated_name, c.use_translation
       FROM swipes s
       JOIN messages m ON m.id = s.message_id
       JOIN chats ch ON ch.id = m.chat_id
       JOIN characters c ON c.id = ch.character_id
       WHERE s.id = ?`
    )
    .get(opts.swipeId) as SwipeRow | undefined;
  if (!row) return null;

  const from = isOutputLanguage(opts.from) ? opts.from : isOutputLanguage(row.output_lang) ? row.output_lang : "";
  const source = stripHtmlComments(row.content).trim();
  if (!source) return null;

  const persona = (
    row.persona_id
      ? db.prepare("SELECT name FROM personas WHERE id = ?").get(row.persona_id)
      : db.prepare("SELECT name FROM personas WHERE is_default = 1 LIMIT 1").get()
  ) as { name?: string } | undefined;
  const names = [String((row.use_translation && row.translated_name) || row.char_name || ""), String(persona?.name || "")];

  // The two visible messages before this one, already in Korean where a translation exists.
  const prev = (
    db
      .prepare(
        `SELECT m.role, s.content, s.translation FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
         WHERE m.chat_id = ? AND m.seq < ? AND m.hidden = 0 ORDER BY m.seq DESC LIMIT 2`
      )
      .all(row.chat_id, row.seq) as Array<{ role: string; content: string; translation: string | null }>
  ).reverse();
  const context = prev
    .map((p) => {
      const text = (parseTranslation(p.translation)?.text ?? stripHtmlComments(p.content)).trim();
      return text ? `${p.role === "user" ? "[user]" : "[story]"}\n${text.slice(-1500)}` : "";
    })
    .filter(Boolean)
    .join("\n\n");

  const settings = getAppSettings();
  const model = resolveModelConfig(settings.translationModelConfigId || row.model_config_id || null);
  const at = nowIso();
  try {
    let text: string;
    let modelName = model.displayName;
    if (model.provider === "demo") {
      text = `(연습 모드라 번역 대신 원문을 그대로 보여 줘요. API 키를 연결하면 한국어로 옮겨 드려요.)\n\n${source}`;
    } else {
      const res = await streamCompletion({
        model,
        messages: [
          { role: "system", content: translatorSystem(from, names) },
          {
            role: "user",
            content: `${context ? `<context>\n${context}\n</context>\n\n` : ""}<source>\n${source}\n</source>`,
          },
        ],
        temperature: 0.3,
        maxTokens: null,
        signal: opts.signal,
      });
      recordLedger({
        chatId: row.chat_id,
        messageId: row.message_id,
        purpose: "translate",
        modelName: res.modelName,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        reasoningTokens: res.reasoningTokens,
        costUsd: res.costUsd,
      });
      text = cleanTranslation(res.content);
      modelName = res.modelName;
      if (!text) throw new Error(res.truncated ? "번역이 길이 제한에 걸려 비어 있어요." : "AI가 빈 번역을 보냈어요.");
    }
    const t: SwipeTranslation = { text, from, model: modelName, at };
    saveTranslation(row.swipe_id, t);
    return t;
  } catch (err) {
    if (opts.signal?.aborted) return null;
    const msg = err instanceof Error ? err.message : String(err);
    pushServerLog("warn", "translate", `번역 실패 (${model.displayName}): ${msg}`);
    const t: SwipeTranslation = {
      error: msg === "fetch failed" ? "AI 서버에 연결하지 못했어요." : msg.slice(0, 300),
      from,
      at,
    };
    saveTranslation(row.swipe_id, t);
    return t;
  }
}
