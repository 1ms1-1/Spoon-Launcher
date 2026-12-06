import {
  applyRegexRules,
  estimateTokens,
  expandMacros,
  regexRulesFor,
  renderTemplate,
  type ChatMode,
  type LorebookEntry,
  type PresetChoiceBlock,
  type PromptBlock,
  type TemplateEnv,
} from "@spoon/shared";
import { getDb } from "../core/db.js";
import { parseIdList } from "../core/id-list.js";
import { getAppSettings } from "../core/settings.js";
import { outputLanguageRule } from "./output-language.js";
import { listRegexRules } from "./regex.js";
import type { LlmMessage } from "./providers.js";
import { formatSceneBoardForPrompt, parseSceneBoard } from "./scene-board.js";

export interface PromptTokenBreakdown {
  systemAndCharTokens: number;
  memoryAndNoteTokens: number;
  historyTokens: number;
  userBufferTokens: number;
  avgOutputTokens: number;
  maxOutputTokens: number;
}

export interface AssembledPrompt {
  messages: LlmMessage[];
  temperature: number;
  topP: number;
  maxTokens: number;
  charName: string;
  userName: string;
  mode: ChatMode;
  estimatedTokens: number;
  breakdown: PromptTokenBreakdown;
  activeMemoryIds: string[];
  activeLorebookCount: number;
}

/**
 * Opens the UI component rules. Many presets say "prose only, no meta or notes"; without these lines
 * the model reads the tags as meta and drops them, so they say plainly that the tags are part of the reply.
 */
const UI_RULES_HEADER = [
  "[UI 컴포넌트 출력 규칙]",
  "아래 태그는 메모나 메타 설명이 아니라, 화면에서 그림으로 바뀌는 답변의 일부입니다.",
  "태그는 본문 바깥에 붙는 화면 부품이라 '첫 단어부터 본문', '메타·메모·구분선 금지' 같은 지시와 부딪히지 않습니다.",
  "그런 지시가 있어도 태그는 아래 규칙이 정한 때와 위치, 형식 그대로 출력하세요.",
].join("\n");

export function assembleChatPrompt(opts: {
  chatId: string;
  beforeSeq?: number;
  modeOverride?: ChatMode;
  action?: "chat" | "continue" | "impersonate" | "proactive";
  instruction?: string;
  continuePrefix?: string;
  /** The model that will answer, when it is not the room's own. */
  modelConfigId?: string | null;
}): AssembledPrompt {
  const db = getDb();
  const chat = db
    .prepare("SELECT * FROM chats WHERE id = ?")
    .get(opts.chatId) as Record<string, unknown> | undefined;
  if (!chat) throw new Error("채팅방을 찾을 수 없습니다.");

  const char = db
    .prepare("SELECT * FROM characters WHERE id = ?")
    .get(chat.character_id as string) as Record<string, unknown> | undefined;
  if (!char) throw new Error("캐릭터를 찾을 수 없습니다.");

  const persona = chat.persona_id
    ? (db.prepare("SELECT * FROM personas WHERE id = ?").get(chat.persona_id as string) as
        | Record<string, unknown>
        | undefined)
    : (db.prepare("SELECT * FROM personas WHERE is_default = 1 LIMIT 1").get() as
        | Record<string, unknown>
        | undefined);

  const mode = (opts.modeOverride ?? chat.mode ?? "rp") as ChatMode;
  const useTrans = Boolean(char.use_translation);
  const charName = String((useTrans && char.translated_name) || char.name);
  const charDesc = String((useTrans && char.translated_description) || char.description || "");
  const userName = String(persona?.name || "유저");
  const personaDesc = String(persona?.description || "");
  const macroCtx = { char: charName, user: userName };

  // Preset
  let preset = chat.preset_id
    ? (db.prepare("SELECT * FROM presets WHERE id = ?").get(chat.preset_id as string) as
        | Record<string, unknown>
        | undefined)
    : undefined;
  if (!preset) {
    preset = db
      .prepare("SELECT * FROM presets WHERE mode = ? AND is_default = 1 LIMIT 1")
      .get(mode) as Record<string, unknown> | undefined;
  }
  const blocks: PromptBlock[] = preset ? JSON.parse(String(preset.blocks || "[]")) : [];
  const choiceBlocks: PresetChoiceBlock[] = preset ? JSON.parse(String(preset.choice_blocks || "[]")) : [];
  const choiceValues: Record<string, string | string[]> = preset ? JSON.parse(String(preset.choice_values || "{}")) : {};

  // What the user picked in the preset's choices, as the option values ({{variableName}}, `var:name`).
  // Picks are stored as option ids; presets from files may hold the option value or label instead.
  const choices: Record<string, string> = {};
  for (const cb of choiceBlocks) {
    const chosen = choiceValues[cb.variableName];
    const picks = Array.isArray(chosen) ? chosen : chosen ? [chosen] : cb.options[0] ? [cb.options[0].id] : [];
    choices[cb.variableName] = picks
      .map((p) => cb.options.find((o) => o.id === p || o.value === p || o.label === p)?.value ?? "")
      .filter(Boolean)
      .join(cb.separator || "\n");
  }

  // The model that will answer, for `{{#if model contains "gemini"}}` in presets.
  const modelRow = (db
    .prepare("SELECT model_id FROM model_configs WHERE id = ?")
    .get(String(opts.modelConfigId ?? chat.model_config_id ?? "")) ??
    db.prepare("SELECT model_id FROM model_configs WHERE is_default_chat = 1 LIMIT 1").get()) as
    | { model_id: string }
    | undefined;

  // Memory can be placed by a preset's {{summary}} as well as by its memory slot; whichever comes
  // first gets it, so it is never sent twice.
  let memoryForPrompt = "";
  let memoryUsed = false;
  const takeMemory = () => {
    if (memoryUsed) return "";
    memoryUsed = true;
    return memoryForPrompt;
  };

  // One template state for the whole prompt: {{setvar}} in one block is read by {{getvar}} in a later one.
  const tplEnv: TemplateEnv = {
    char: charName,
    user: userName,
    model: modelRow?.model_id ?? "",
    choices,
    vars: new Map(),
    values: {
      description: expandMacros(charDesc, macroCtx),
      personality: expandMacros(String(char.personality || ""), macroCtx),
      scenario: expandMacros(String(char.scenario || ""), macroCtx),
      persona: expandMacros(personaDesc, macroCtx),
      mesexamples: expandMacros(String(char.example_dialogue || ""), macroCtx),
      mesexamplesraw: expandMacros(String(char.example_dialogue || ""), macroCtx),
      summary: takeMemory,
    },
  };
  const tpl = (text: string) => renderTemplate(text, tplEnv);
  const temperature = Number(preset?.temperature ?? 0.85);
  const topP = Number(preset?.top_p ?? 0.95);
  const baseMaxTokens = Number(preset?.max_tokens ?? (mode === "talk" ? 1024 : 2048));
  const maxTokens = chat.max_output_boost ? Math.min(8192, Math.round(baseMaxTokens * 1.6)) : baseMaxTokens;
  const contextLimit = Number(preset?.context_limit ?? 32768);

  // Prompt regex rules: those for every room and those tied to this room's preset.
  const promptRegex = regexRulesFor(listRegexRules(), { use: "prompt", presetId: preset ? String(preset.id) : null });

  // Fetch visible messages (up to beforeSeq if regenerating)
  const msgSql = opts.beforeSeq !== undefined
    ? `SELECT m.seq, m.role, m.sender_name, s.content
       FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
       WHERE m.chat_id = ? AND m.hidden = 0 AND m.seq < ?
         AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%' OR s.content LIKE '![셀카](%')
       ORDER BY m.seq ASC`
    : `SELECT m.seq, m.role, m.sender_name, s.content
       FROM messages m JOIN swipes s ON s.id = m.active_swipe_id
       WHERE m.chat_id = ? AND m.hidden = 0
         AND (s.model_name IS NULL OR s.model_name NOT LIKE 'image:%' OR s.content LIKE '![셀카](%')
       ORDER BY m.seq ASC`;

  const rawMessages = (
    (opts.beforeSeq !== undefined
      ? db.prepare(msgSql).all(opts.chatId, opts.beforeSeq)
      : db.prepare(msgSql).all(opts.chatId)) as Array<{ seq: number; role: string; sender_name: string; content: string }>
  ).map((m) =>
    // A selfie goes to the AI as a short note, so the character knows the photo was sent.
    m.content.startsWith("![셀카](") ? { ...m, content: "(방금 찍은 셀카 사진을 보냈다)" } : m
  );

  // Lorebook scan over recent 8 messages
  const recentScanText = rawMessages
    .slice(-8)
    .map((m) => m.content)
    .join("\n")
    .toLowerCase();

  const loreRows = db
    .prepare(
      `SELECT e.* FROM lorebook_entries e
       JOIN lorebooks l ON l.id = e.lorebook_id
       WHERE e.enabled = 1 AND (l.global_enabled = 1 OR l.character_id = ? OR l.id IN (SELECT value FROM json_each(?)))
       ORDER BY e.sort_order ASC`
    )
    .all(char.id as string, JSON.stringify(parseIdList(chat.lorebook_ids))) as Array<Record<string, unknown>>;

  const loreBefore: string[] = [];
  const loreAfter: string[] = [];
  let activeLorebookCount = 0;
  for (const row of loreRows) {
    const entry: LorebookEntry = {
      keys: JSON.parse(String(row.keys || "[]")),
      secondaryKeys: JSON.parse(String(row.secondary_keys || "[]")),
      content: String(row.content || ""),
      comment: String(row.comment || ""),
      enabled: Boolean(row.enabled),
      constant: Boolean(row.constant),
      position: String(row.position || "after_char") as LorebookEntry["position"],
      order: Number(row.sort_order || 100),
      sticky: Number(row.sticky || 0),
      cooldown: Number(row.cooldown || 0),
      delay: Number(row.delay || 0),
    };
    if (!entry.content.trim()) continue;
    if (entry.delay > 0 && rawMessages.length < entry.delay) continue;

    const matched =
      entry.constant ||
      entry.keys.some((k) => k.trim() && recentScanText.includes(k.trim().toLowerCase()));
    if (!matched) continue;

    activeLorebookCount++;
    const expanded = tpl(entry.content);
    if (entry.position === "before_char" || entry.position === "top") {
      loreBefore.push(expanded);
    } else {
      loreAfter.push(expanded);
    }
  }

  // Memory injection (respects archived, memoryLongEnabled, memoryRecentShortCount & memoryMaxTokens budget)
  const activeMemoryIds: string[] = [];
  let memoryText = "";
  const appSettings = getAppSettings();
  if (chat.memory_enabled) {
    const recentLimit = Math.max(1, appSettings.memoryRecentShortCount || 5);
    const maxMemTokens = Math.max(400, appSettings.memoryMaxTokens || 2500);

    const memRows = db
      .prepare("SELECT * FROM memories WHERE chat_id = ? AND archived = 0 ORDER BY kind DESC, to_seq ASC, created_at ASC")
      .all(opts.chatId) as Array<Record<string, unknown>>;
    const longCards = appSettings.memoryLongEnabled ? memRows.filter((r) => r.kind === "long") : [];
    const shortCards = memRows.filter((r) => r.kind === "short");
    const autoShorts = shortCards.filter((r) => r.source !== "manual");
    const manualShorts = shortCards.filter((r) => r.source === "manual");
    const recentAutoShort = autoShorts.slice(-recentLimit);
    const recentIds = new Set(recentAutoShort.map((r) => String(r.id)));
    const extraPinnedShort = autoShorts.filter((r) => Boolean(r.pinned) && !recentIds.has(String(r.id)));

    // Priority: long summaries -> manual & pinned short -> recent auto short, capped by memoryMaxTokens
    const ordered = [...longCards, ...manualShorts, ...extraPinnedShort, ...recentAutoShort];
    const lines: string[] = [];
    let usedMemTok = 0;
    for (const m of ordered) {
      const tag = m.kind === "long" ? "[장기 줄거리]" : "[단기 요약]";
      const line = `${tag} ${m.title}: ${m.summary}`;
      const tok = estimateTokens(line) + 2;
      if (usedMemTok + tok > maxMemTokens && lines.length > 0) continue;
      usedMemTok += tok;
      activeMemoryIds.push(String(m.id));
      lines.push(line);
    }
    if (lines.length > 0) {
      memoryText = `<memory>\n${lines.join("\n")}\n</memory>`;
    }
  }

  // Scene Board (Zero-cost memory helper: scene/date/D-Day, in-scene cast & outfit/relation, open promises)
  const sceneBoardText = formatSceneBoardForPrompt(parseSceneBoard(chat.scene_board));
  const combinedMemoryText = [sceneBoardText, memoryText].filter(Boolean).join("\n\n");
  memoryForPrompt = combinedMemoryText;

  // User notes (per-chat toggleable global notes + room note)
  const allNotes = db
    .prepare("SELECT id, title, content, global_enabled FROM user_notes ORDER BY created_at ASC")
    .all() as Array<{ id: string; title: string; content: string; global_enabled: number }>;
  const overrides = db
    .prepare("SELECT note_id, enabled FROM chat_user_notes WHERE chat_id = ?")
    .all(opts.chatId) as Array<{ note_id: string; enabled: number }>;
  const overrideMap = new Map(overrides.map((o) => [o.note_id, Boolean(o.enabled)]));

  const noteParts = allNotes
    .filter((n) => (overrideMap.has(n.id) ? overrideMap.get(n.id) : Boolean(n.global_enabled)))
    .map((n) => n.content.trim())
    .filter(Boolean)
    .map((c) => tpl(c));
  if (String(chat.user_note || "").trim()) {
    noteParts.push(tpl(String(chat.user_note)));
  }

  // Active UI Components (JSX / HTML output prompt guides attached to this chat)
  const allComps = db
    .prepare("SELECT id, name, tag_name, kind, prompt_guide, global_enabled FROM ui_components ORDER BY created_at ASC")
    .all() as Array<{
    id: string;
    name: string;
    tag_name: string;
    kind: string;
    prompt_guide: string;
    global_enabled: number;
  }>;
  const compOverrides = db
    .prepare("SELECT component_id, enabled FROM chat_ui_components WHERE chat_id = ?")
    .all(opts.chatId) as Array<{ component_id: string; enabled: number }>;
  const compOverrideMap = new Map(compOverrides.map((o) => [o.component_id, Boolean(o.enabled)]));
  // A component with no output rule tells the model nothing, so it is left out.
  const activeComps = allComps.filter(
    (cp) =>
      (compOverrideMap.has(cp.id) ? compOverrideMap.get(cp.id) : Boolean(cp.global_enabled)) &&
      cp.prompt_guide.trim() !== ""
  );
  const activeCompGuides = activeComps.map((cp) => tpl(cp.prompt_guide.trim()));
  const useCompRules = activeCompGuides.length > 0 && opts.action !== "impersonate" && opts.action !== "proactive";
  if (useCompRules) {
    noteParts.push(`${UI_RULES_HEADER}\n${activeCompGuides.join("\n\n")}`);
  }

  const userNoteText = noteParts.join("\n\n");

  // Build static system segments & history budget
  const preHistory: LlmMessage[] = [];
  const postHistory: LlmMessage[] = [];
  let seenHistory = false;
  let systemAndCharTokens = 0;
  let memoryAndNoteTokens = 0;

  const pushSystem = (content: string, bucket: "sys" | "mem" = "sys") => {
    const text = content.trim();
    if (!text) return;
    const tok = estimateTokens(text) + 4;
    if (bucket === "mem") memoryAndNoteTokens += tok;
    else systemAndCharTokens += tok;
    const msg: LlmMessage = { role: "system", content: text };
    if (seenHistory) postHistory.push(msg);
    else preHistory.push(msg);
  };

  let injectedUserNote = false;
  /** Blocks that go inside the chat history, `depth` messages up from the newest. */
  const depthBlocks: Array<{ depth: number; msg: LlmMessage }> = [];

  if (blocks.length === 0) {
    pushSystem(
      mode === "talk"
        ? `당신은 ${charName}입니다. ${userName}와 자연스러운 메신저 톡으로 대화하세요.`
        : `당신은 ${charName}입니다. ${userName}와 몰입감 있는 한국어 소설형 롤플레이를 진행하세요.`,
      "sys"
    );
    if (charDesc) pushSystem(`[캐릭터 설정]\n${tpl(charDesc)}`, "sys");
    if (combinedMemoryText) pushSystem(combinedMemoryText, "mem");
    if (userNoteText) {
      pushSystem(`[유저노트]\n${userNoteText}`, "mem");
      injectedUserNote = true;
    }
  } else {
    // Presets from other apps often have fewer slots than this one: one slot for all of the lore, one
    // for the whole character, none for memory. What has no slot of its own goes with its nearest
    // relative, or just above the chat history, instead of being left out. A slot that is there but
    // switched off counts as there: the user turned it off on purpose.
    const hasSlot = (m: PromptBlock["marker"]) => blocks.some((b) => b.marker === m);
    const hasNoteSlot = blocks.some((b) => b.enabled && b.marker === "user_note");
    const hasLoreBefore = hasSlot("lorebook_before");
    const hasLoreAfter = hasSlot("lorebook_after");
    const hasPersonality = hasSlot("char_personality");
    const hasScenario = hasSlot("scenario");
    const hasMemory = hasSlot("memory");
    let loreSent = false;
    const personalityText = String(char.personality || "").trim();
    const scenarioText = String(char.scenario || "").trim();

    for (const b of blocks) {
      if (!b.enabled) continue;
      // A preset with no user-note slot gets the note right after its own instructions, before the
      // first slot (character, lore, history...). Placed after the last turn instead, models often
      // skipped it; next to the other writing rules they follow it (seen with UI component tags).
      if (b.marker !== "none" && userNoteText && !hasNoteSlot && !injectedUserNote) {
        pushSystem(`[유저노트]\n${userNoteText}`, "mem");
        injectedUserNote = true;
      }
      switch (b.marker) {
        case "none":
          if (b.content.trim()) {
            const expanded = tpl(b.content).trim();
            if (expanded) {
              systemAndCharTokens += estimateTokens(expanded) + 4;
              const msg: LlmMessage = { role: b.role, content: expanded };
              if (typeof b.depth === "number") depthBlocks.push({ depth: b.depth, msg });
              else if (seenHistory) postHistory.push(msg);
              else preHistory.push(msg);
            }
          }
          break;
        case "persona":
          if (personaDesc.trim()) {
            pushSystem(`[사용자 페르소나: ${userName}]\n${tpl(personaDesc)}`, "sys");
          }
          break;
        case "lorebook_before": {
          const lore = hasLoreAfter ? loreBefore : [...loreBefore, ...loreAfter];
          if (lore.length) pushSystem(`[세계관 설정]\n${lore.join("\n\n")}`, "mem");
          loreSent = true;
          break;
        }
        case "char_description":
          if (charDesc.trim()) pushSystem(`[캐릭터: ${charName}]\n${tpl(charDesc)}`, "sys");
          if (String(char.system_prompt || "").trim()) {
            pushSystem(tpl(String(char.system_prompt)), "sys");
          }
          if (!hasPersonality && personalityText) pushSystem(`[성격]\n${tpl(personalityText)}`, "sys");
          if (!hasScenario && scenarioText) pushSystem(`[배경/시나리오]\n${tpl(scenarioText)}`, "sys");
          break;
        case "char_personality":
          if (personalityText) {
            pushSystem(`[성격]\n${tpl(personalityText)}`, "sys");
          }
          break;
        case "scenario":
          if (scenarioText) {
            pushSystem(`[배경/시나리오]\n${tpl(scenarioText)}`, "sys");
          }
          break;
        case "lorebook_after": {
          const lore = hasLoreBefore ? loreAfter : [...loreBefore, ...loreAfter];
          if (lore.length) pushSystem(`[추가 설정]\n${lore.join("\n\n")}`, "mem");
          loreSent = true;
          break;
        }
        case "memory": {
          const mem = takeMemory();
          if (mem) pushSystem(mem, "mem");
          break;
        }
        case "user_note":
          if (userNoteText) {
            pushSystem(`[유저노트]\n${userNoteText}`, "mem");
            injectedUserNote = true;
          }
          break;
        case "examples":
          if (String(char.example_dialogue || "").trim()) {
            pushSystem(`[말투 예시]\n${tpl(String(char.example_dialogue))}`, "sys");
          }
          break;
        case "chat_history":
          if (!loreSent && !hasLoreBefore && !hasLoreAfter) {
            const lore = [...loreBefore, ...loreAfter];
            if (lore.length) pushSystem(`[세계관 설정]\n${lore.join("\n\n")}`, "mem");
            loreSent = true;
          }
          // No memory slot, and no {{summary}} so far: memory goes just above the chat history.
          if (!hasMemory) {
            const mem = takeMemory();
            if (mem) pushSystem(mem, "mem");
          }
          seenHistory = true;
          break;
      }
    }
    if (userNoteText && !injectedUserNote) {
      pushSystem(`[유저노트]\n${userNoteText}`, "mem");
    }
  }

  // Action-specific instructions
  if (chat.choice_mode && opts.action !== "impersonate" && opts.action !== "proactive") {
    postHistory.push({
      role: "system",
      content:
        `[선택지 모드] 답변 맨 마지막에 구분선(---) 아래로 ${userName}가 이어서 고를 수 있는 자연스러운 행동/대사 선택지 3가지를 번호(1. 2. 3.)로 짧게 제시해 주세요.`,
    });
  }

  if (opts.instruction?.trim()) {
    postHistory.push({
      role: "system",
      content: `[이번 턴 특별 지시]\n${tpl(opts.instruction)}`,
    });
  }

  // Foreign-language room: the reply comes in that language; the screen shows a Korean translation.
  if (opts.action !== "impersonate") {
    const langRule = outputLanguageRule(String(chat.output_lang || ""), [charName, userName]);
    if (langRule) postHistory.push({ role: "system", content: langRule });
  }

  if (opts.action === "proactive") {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    postHistory.push({
      role: "user",
      content: `(시스템 안내: 지금 시각은 ${hh}:${mm}입니다. ${userName}가 한동안 답장이 없거나 조용한 상태입니다. ${charName}의 성격에 맞게 먼저 가볍게 안부나 일상 톡을 1~3개의 짧은 말풍선[빈 줄 구분]으로 자연스럽게 먼저 보내세요. 시스템 안내에 대한 언급은 하지 마세요.)`,
    });
  } else if (opts.action === "impersonate") {
    postHistory.push({
      role: "user",
      content: `(시스템 안내: 이번 턴은 ${charName}가 아니라 ${userName}의 시점에서 자연스러운 다음 대사/행동을 대신 작성해 주세요. 본문만 출력하세요.)`,
    });
  } else if (opts.action === "continue" && opts.continuePrefix) {
    postHistory.push({
      role: "user",
      content: `(시스템 안내: 직전 ${charName}의 답변이 끝나지 않았습니다. 앞 문장을 반복하지 말고 바로 뒤에서 자연스럽게 이어 써 주세요.)`,
    });
  }

  // Trim history to fit contextLimit - maxTokens - staticTokens
  const staticTokens = [...preHistory, ...postHistory, ...depthBlocks.map((d) => d.msg)].reduce(
    (s, m) => s + estimateTokens(m.content) + 4,
    0
  );
  const historyBudget = Math.max(2000, contextLimit - maxTokens - staticTokens - 256);

  const historyMessages: LlmMessage[] = [];
  let used = 0;
  const rawLimit = appSettings.memoryRecentRawLogs ?? 0;
  const rawWindow = rawLimit > 0 ? rawMessages.slice(-rawLimit) : rawMessages;
  for (let i = rawWindow.length - 1; i >= 0; i--) {
    const m = rawWindow[i];
    const role = m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user";
    const clean = applyRegexRules(
      expandMacros(m.content, macroCtx),
      regexRulesFor(promptRegex, { use: "prompt", role, depth: rawWindow.length - 1 - i })
    );
    const t = estimateTokens(clean) + 4;
    if (used + t > historyBudget && historyMessages.length >= 2) break;
    used += t;
    historyMessages.unshift({
      role: m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user",
      content: clean,
    });
  }

  // Blocks with a depth go inside the history: depth 0 after the newest message, 1 just before it,
  // and so on. Deeper than the history reaches means before the first message. Same depth: preset order.
  let history = historyMessages;
  if (depthBlocks.length > 0) {
    const n = historyMessages.length;
    history = [];
    for (let i = 0; i <= n; i++) {
      for (const d of depthBlocks) if (Math.min(d.depth, n) === n - i) history.push(d.msg);
      if (i < n) history.push(historyMessages[i]);
    }
  }

  const finalMessages = [...preHistory, ...history, ...postHistory];

  return {
    messages: finalMessages,
    temperature,
    topP,
    maxTokens,
    charName,
    userName,
    mode,
    estimatedTokens: staticTokens + used,
    breakdown: {
      systemAndCharTokens,
      memoryAndNoteTokens,
      historyTokens: used,
      userBufferTokens: 100,
      avgOutputTokens: mode === "talk" ? 260 : 900,
      maxOutputTokens: maxTokens,
    },
    activeMemoryIds,
    activeLorebookCount,
  };
}
