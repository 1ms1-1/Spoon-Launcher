import crypto from "node:crypto";
import { Hono } from "hono";
import {
  characterCreateSchema,
  lorebookCreateSchema,
  personaCreateSchema,
  presetCreateSchema,
  uiComponentCreateSchema,
  type Character,
} from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";
import { getAppSettings } from "../core/settings.js";
import { translateCharacterCard } from "../services/hub.js";
import { recordLedger } from "../services/memory.js";
import { listRegexRules } from "../services/regex.js";
import { resolveModelConfig, streamCompletion } from "../services/providers.js";
import {
  buildConsultMemory,
  clearConsultSession,
  consultKeyForCharacter,
  copyConsultSession,
  getConsultSession,
  isConsultSessionKey,
  readConsultSaveOp,
  saveConsultQuestion,
  saveConsultReply,
  saveConsultSession,
  type ConsultReplyVersion,
  type ConsultTurn,
} from "../services/studio-consult.js";

export const libraryRoutes = new Hono();

function rowToCharacter(r: Record<string, unknown>): Character {
  return {
    id: String(r.id),
    name: String(r.name),
    tagline: String(r.tagline || ""),
    description: String(r.description || ""),
    personality: String(r.personality || ""),
    scenario: String(r.scenario || ""),
    firstMessage: String(r.first_message || ""),
    alternateGreetings: JSON.parse(String(r.alternate_greetings || "[]")),
    exampleDialogue: String(r.example_dialogue || ""),
    systemPrompt: String(r.system_prompt || ""),
    creatorNotes: String(r.creator_notes || ""),
    appearance: String(r.appearance || ""),
    tags: JSON.parse(String(r.tags || "[]")),
    avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
    accentColor: String(r.accent_color || "#355070"),
    defaultMode: r.default_mode === "talk" ? "talk" : "rp",
    favorite: Boolean(r.favorite),
    translatedName: r.translated_name ? String(r.translated_name) : null,
    translatedTagline: r.translated_tagline ? String(r.translated_tagline) : null,
    translatedDescription: r.translated_description ? String(r.translated_description) : null,
    translatedFirstMessage: r.translated_first_message ? String(r.translated_first_message) : null,
    useTranslation: Boolean(r.use_translation),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

// Characters
libraryRoutes.get("/characters", (c) => {
  const rows = getDb()
    .prepare("SELECT * FROM characters WHERE archived = 0 ORDER BY favorite DESC, updated_at DESC")
    .all() as Array<Record<string, unknown>>;
  return c.json({ ok: true, data: rows.map(rowToCharacter) });
});

libraryRoutes.get("/characters/:id", (c) => {
  const row = getDb().prepare("SELECT * FROM characters WHERE id = ?").get(c.req.param("id")) as
    | Record<string, unknown>
    | undefined;
  if (!row) return c.json({ ok: false, error: "캐릭터를 찾을 수 없습니다." }, 404);
  return c.json({ ok: true, data: rowToCharacter(row) });
});

libraryRoutes.post("/characters", async (c) => {
  const input = characterCreateSchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO characters (
        id, name, tagline, description, personality, scenario, first_message, alternate_greetings,
        example_dialogue, system_prompt, creator_notes, tags, avatar_url, accent_color, default_mode,
        favorite, use_translation, created_at, updated_at, appearance
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.name,
      input.tagline,
      input.description,
      input.personality,
      input.scenario,
      input.firstMessage,
      JSON.stringify(input.alternateGreetings),
      input.exampleDialogue,
      input.systemPrompt,
      input.creatorNotes,
      JSON.stringify(input.tags),
      input.avatarUrl,
      input.accentColor,
      input.defaultMode,
      input.useTranslation ? 1 : 0,
      now,
      now,
      input.appearance
    );
  const created = getDb().prepare("SELECT * FROM characters WHERE id = ?").get(id) as Record<string, unknown>;
  return c.json({ ok: true, data: rowToCharacter(created) });
});

libraryRoutes.patch("/characters/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const existing = db.prepare("SELECT * FROM characters WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!existing) return c.json({ ok: false, error: "캐릭터를 찾을 수 없습니다." }, 404);

  const cur = rowToCharacter(existing);
  const next = {
    name: body.name ?? cur.name,
    tagline: body.tagline ?? cur.tagline,
    description: body.description ?? cur.description,
    personality: body.personality ?? cur.personality,
    scenario: body.scenario ?? cur.scenario,
    firstMessage: body.firstMessage ?? cur.firstMessage,
    alternateGreetings: body.alternateGreetings ?? cur.alternateGreetings,
    exampleDialogue: body.exampleDialogue ?? cur.exampleDialogue,
    systemPrompt: body.systemPrompt ?? cur.systemPrompt,
    creatorNotes: body.creatorNotes ?? cur.creatorNotes,
    appearance: typeof body.appearance === "string" ? body.appearance.slice(0, 2000) : cur.appearance,
    tags: body.tags ?? cur.tags,
    avatarUrl: body.avatarUrl !== undefined ? body.avatarUrl : cur.avatarUrl,
    accentColor: body.accentColor ?? cur.accentColor,
    defaultMode: body.defaultMode ?? cur.defaultMode,
    favorite: body.favorite !== undefined ? Boolean(body.favorite) : cur.favorite,
    useTranslation: body.useTranslation !== undefined ? Boolean(body.useTranslation) : cur.useTranslation,
  };

  db.prepare(
    `UPDATE characters SET
      name = ?, tagline = ?, description = ?, personality = ?, scenario = ?, first_message = ?,
      alternate_greetings = ?, example_dialogue = ?, system_prompt = ?, creator_notes = ?,
      tags = ?, avatar_url = ?, accent_color = ?, default_mode = ?, favorite = ?, use_translation = ?, updated_at = ?,
      appearance = ?
     WHERE id = ?`
  ).run(
    next.name,
    next.tagline,
    next.description,
    next.personality,
    next.scenario,
    next.firstMessage,
    JSON.stringify(next.alternateGreetings),
    next.exampleDialogue,
    next.systemPrompt,
    next.creatorNotes,
    JSON.stringify(next.tags),
    next.avatarUrl,
    next.accentColor,
    next.defaultMode,
    next.favorite ? 1 : 0,
    next.useTranslation ? 1 : 0,
    nowIso(),
    next.appearance,
    id
  );
  const updated = db.prepare("SELECT * FROM characters WHERE id = ?").get(id) as Record<string, unknown>;
  return c.json({ ok: true, data: rowToCharacter(updated) });
});

libraryRoutes.delete("/characters/:id", (c) => {
  const id = c.req.param("id");
  const db = getDb();
  const chatCount = Number(
    (db.prepare("SELECT COUNT(*) as c FROM chats WHERE character_id = ?").get(id) as { c: number } | undefined)?.c ?? 0
  );
  if (chatCount > 0) {
    // Preserve all existing chat rooms, messages, memories, and avatars!
    db.prepare("UPDATE characters SET archived = 1, updated_at = ? WHERE id = ?").run(nowIso(), id);
  } else {
    db.prepare("DELETE FROM characters WHERE id = ?").run(id);
    clearConsultSession(consultKeyForCharacter(id));
  }
  return c.json({ ok: true, data: { preservedChats: chatCount } });
});

libraryRoutes.post("/characters/:id/translate", async (c) => {
  try {
    const res = await translateCharacterCard(c.req.param("id"));
    return c.json({ ok: true, data: res });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : "번역 실패" }, 500);
  }
});

export function parseStudioDraft(raw: string, fallbackIdea: string): {
  name: string;
  tagline: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  tags: string[];
} {
  const cleaned = raw.replace(/^```(?:json|xml)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

  // 1. Structured XML tag format (immune to Korean dialogue double-quotes & newlines!)
  const grabTag = (tag: string): string | null => {
    const m = cleaned.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
    return m ? m[1].trim() : null;
  };
  const xmlName = grabTag("name");
  const xmlDesc = grabTag("description");
  const xmlFirst = grabTag("firstMessage");
  if (xmlName || xmlDesc || xmlFirst) {
    const tagsRaw = grabTag("tags") || "";
    const tags = tagsRaw
      .split(/[,\n#]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
    return {
      name: xmlName || "새 캐릭터",
      tagline: (grabTag("tagline") || fallbackIdea).slice(0, 80),
      description: xmlDesc || "",
      personality: grabTag("personality") || "",
      scenario: grabTag("scenario") || "",
      firstMessage: xmlFirst || `"안녕, {{user}}."`,
      tags: tags.length > 0 ? tags : ["창작"],
    };
  }

  // 2. Standard JSON.parse
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      return {
        name: String(obj.name || "새 캐릭터"),
        tagline: String(obj.tagline || fallbackIdea).slice(0, 80),
        description: String(obj.description || ""),
        personality: String(obj.personality || ""),
        scenario: String(obj.scenario || ""),
        firstMessage: String(obj.firstMessage || obj.first_mes || `"안녕, {{user}}."`),
        tags: Array.isArray(obj.tags) ? obj.tags.map(String).filter(Boolean) : ["창작"],
      };
    } catch {
      // 3. Resilient extractor for broken JSON with unescaped Korean dialogue quotes / raw newlines
      const src = jsonMatch[0];
      const keys = ["name", "tagline", "description", "personality", "scenario", "firstMessage", "tags"];
      const keyPositions: Array<{ key: string; idx: number; valStart: number }> = [];
      for (const k of keys) {
        const re = new RegExp(`"${k}"\\s*:\\s*`, "g");
        const m = re.exec(src);
        if (m) keyPositions.push({ key: k, idx: m.index, valStart: m.index + m[0].length });
      }
      keyPositions.sort((a, b) => a.idx - b.idx);
      if (keyPositions.length >= 2) {
        const extracted: Record<string, string> = {};
        for (let i = 0; i < keyPositions.length; i++) {
          const cur = keyPositions[i];
          const next = keyPositions[i + 1];
          let slice = src.slice(cur.valStart, next ? next.idx : src.lastIndexOf("}")).trim();
          slice = slice.replace(/,\s*$/, "").trim();
          if (cur.key === "tags") {
            extracted[cur.key] = slice;
          } else {
            if (slice.startsWith('"')) slice = slice.slice(1);
            if (slice.endsWith('"')) slice = slice.slice(0, -1);
            extracted[cur.key] = slice.replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
          }
        }
        let tags: string[] = ["창작"];
        if (extracted.tags) {
          try {
            const parsedTags = JSON.parse(extracted.tags);
            if (Array.isArray(parsedTags)) tags = parsedTags.map(String).filter(Boolean);
          } catch {
            tags = extracted.tags
              .replace(/[\[\]"]/g, "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
          }
        }
        if (extracted.name || extracted.description || extracted.firstMessage) {
          return {
            name: extracted.name || "새 캐릭터",
            tagline: (extracted.tagline || fallbackIdea).slice(0, 80),
            description: extracted.description || "",
            personality: extracted.personality || "",
            scenario: extracted.scenario || "",
            firstMessage: extracted.firstMessage || `"안녕, {{user}}."`,
            tags: tags.length > 0 ? tags : ["창작"],
          };
        }
      }
    }
  }

  return {
    name: "새 캐릭터",
    tagline: fallbackIdea.slice(0, 60),
    description: cleaned,
    personality: "",
    scenario: "",
    firstMessage: `"안녕, {{user}}."`,
    tags: ["창작"],
  };
}

// Mini Studio AI Draft
libraryRoutes.post("/studio/draft", async (c) => {
  const body = await c.req.json();
  const idea = String(body.idea || "").trim();
  const mode = body.mode === "talk" ? "talk" : "rp";
  if (!idea) return c.json({ ok: false, error: "어떤 캐릭터를 만들고 싶은지 한 줄만 적어주세요!" }, 400);

  const model = resolveModelConfig(body.modelConfigId || null);
  const res = await streamCompletion({
    model,
    messages: [
      {
        role: "system",
        content: `당신은 한국어 AI 롤플레이 봇카드 작가입니다. 사용자의 아이디어를 바탕으로 매력적인 캐릭터 카드 초안을 반드시 아래 태그 형식으로만 작성해 주세요(코드블록 없이 태그만 출력).
<name>캐릭터 이름</name>
<tagline>한 줄 소개(40자 이내)</tagline>
<description>외모·배경·말투·관계 설정</description>
<personality>성격 키워드(쉼표 구분)</personality>
<scenario>대화가 시작되는 현재 상황</scenario>
<firstMessage>{{user}}를 부르는 몰입감 있는 첫인사(${mode === "talk" ? "메신저 톡 스타일로 빈 줄로 2~3개 말풍선 나누기" : "소설형 지문과 큰따옴표 대사"})</firstMessage>
<tags>태그1, 태그2, 태그3</tags>`,
      },
      { role: "user", content: idea },
    ],
    temperature: 0.9,
    maxTokens: 1600,
    demoMeta: { charName: "이시안", userName: "유저", mode, purpose: "studio" },
  });

  recordLedger({
    purpose: "studio",
    modelName: res.modelName,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    reasoningTokens: res.reasoningTokens,
    costUsd: res.costUsd,
  });

  return c.json({ ok: true, data: parseStudioDraft(res.content, idea) });
});

// Studio AI Consult: a collaborative card coach (it never roleplays!)
// No output cap of our own: reasoning models can spend a lot thinking, and a card (with its
// lorebook) can be long enough that a full rewrite needs many tokens.
const CONSULT_MAX_TOKENS = null;
const CONSULT_CONTINUE_NUDGE =
  "방금 답변이 길이 제한에 걸려 중간에 끊겼어요. 끊긴 지점 바로 다음 글자부터 이어서 마저 써 주세요. 앞 내용을 반복하거나 다시 인사하지 마세요.";

function readConsultTurns(raw: unknown): ConsultTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (h): h is { role: "user" | "assistant"; content: string } =>
        !!h &&
        typeof h === "object" &&
        ((h as { role?: unknown }).role === "user" || (h as { role?: unknown }).role === "assistant") &&
        typeof (h as { content?: unknown }).content === "string"
    )
    .map((h) => ({ role: h.role, content: h.content }))
    .slice(-400);
}

/** Pulls the optional ```json {"patch": ...}``` block off the end of a consult reply. */
function splitConsultPatch(text: string): { reply: string; patch: { field: string; label: string; value: string } | null } {
  const jsonBlock = text.match(/```json\s*([\s\S]*?)```/i);
  if (!jsonBlock) return { reply: text, patch: null };
  try {
    const parsed = JSON.parse(jsonBlock[1]);
    if (parsed?.patch?.field && typeof parsed.patch.value === "string") {
      return {
        reply: text.replace(jsonBlock[0], "").trim(),
        patch: {
          field: String(parsed.patch.field),
          label: String(parsed.patch.label || "수정안 제안"),
          value: String(parsed.patch.value),
        },
      };
    }
  } catch {
    // keep the raw reply
  }
  return { reply: text, patch: null };
}

libraryRoutes.post("/studio/consult", async (c) => {
  const body = await c.req.json();
  const card = (body.card ?? {}) as Record<string, unknown>;
  const history = readConsultTurns(body.history);
  const isContinue = body.mode === "continue";
  const partial = isContinue ? String(body.partial || "") : "";
  const userMessage = String(body.message || "").trim();
  if (!isContinue && !userMessage) return c.json({ ok: false, error: "상담 내용을 입력해 주세요." }, 400);
  if (isContinue && !partial.trim()) return c.json({ ok: false, error: "이어 쓸 답변이 없어요." }, 400);
  const sessionKey = isConsultSessionKey(body.sessionKey) ? body.sessionKey : undefined;
  // With message ids from the page, the server keeps its own copy of the question and the answer.
  const saveOp = sessionKey ? readConsultSaveOp(body.save) : null;
  if (sessionKey && saveOp?.kind === "ask" && !isContinue) saveConsultQuestion(sessionKey, saveOp.userId, userMessage);
  const keepReply = (v: ConsultReplyVersion) => {
    if (!sessionKey || !saveOp) return;
    try {
      saveConsultReply(sessionKey, saveOp, v);
    } catch {
      // the page still saves it
    }
  };
  const memoryTurns = Math.min(
    60,
    Math.max(2, Math.round(Number(body.memoryTurns) || getAppSettings().studioConsultMemoryTurns))
  );

  const model = resolveModelConfig(body.modelConfigId || null);
  const cardSnapshot = JSON.stringify(
    {
      name: card.name || "",
      tagline: card.tagline || "",
      defaultMode: card.defaultMode || "rp",
      description: card.description || "",
      personality: card.personality || "",
      scenario: card.scenario || "",
      firstMessage: card.firstMessage || "",
      alternateGreetings: Array.isArray(card.alternateGreetings) ? card.alternateGreetings : [],
      tags: Array.isArray(card.tags) ? card.tags : [],
    },
    null,
    2
  );

  // The new message counts as part of the conversation when deciding what falls out of memory.
  const fullHistory: ConsultTurn[] = isContinue ? history : [...history, { role: "user", content: userMessage }];
  const memory = await buildConsultMemory({ sessionKey, history: fullHistory, memoryTurns });
  const memoryInfo = {
    memoryTurns,
    summarizedCount: memory.summarizedCount,
    rawCount: memory.recent.length,
    summaryFailed: memory.summaryFailed,
  };

  const systemPrompt = `당신은 스푼 런처의 AI 봇카드 제작 상담역(공동 작가)입니다.
규칙:
1. 절대 캐릭터를 연기하거나 소설체로 대답하지 마세요. 작가와 의견을 나누는 친절하고 명쾌한 편집자 말투(한국어)로 답하세요.
2. 아래 <current_card>는 작가가 지금 편집 중인 최신 봇카드입니다. 이전 상담 내용과 카드가 다르면 카드가 최신입니다.
3. 애매한 부분은 되묻고, 더 나은 방향이 있으면 솔직히 제안하세요.
4. 답변은 핵심 위주로 간결하게 쓰되, 작가가 길게 요청하면 끝까지 완성해서 쓰세요.
5. 작가가 특정 칸의 수정안이나 새 대체 첫인사를 원하거나 합의했을 때만, 답변 맨 마지막에 아래 JSON 블록을 하나 덧붙여 주세요(원치 않을 때는 생략):
\`\`\`json
{"patch":{"field":"description|personality|scenario|firstMessage|tagline|addAlternateGreeting","label":"수정안 한 줄 요약","value":"반영할 텍스트"}}
\`\`\`
${
  memory.summary
    ? `
<earlier_consult_summary>
(최근 ${memoryTurns}턴보다 오래된 상담을 요약한 것입니다. 이미 합의한 내용은 다시 묻지 마세요.)
${memory.summary}
</earlier_consult_summary>
`
    : ""
}
<current_card>
${cardSnapshot}
</current_card>`;

  if (model.provider === "demo") {
    if (isContinue) {
      const data = {
        reply: `${partial}\n\n(연습 모드에서는 이어 쓰기 대신 여기서 마무리할게요. API 키를 연결하면 끊긴 곳부터 이어서 받아요.)`,
        patch: null,
        modelName: model.displayName,
        costUsd: 0,
        truncated: false,
      };
      keepReply({ content: data.reply, patch: data.patch, modelName: data.modelName, costUsd: data.costUsd, truncated: data.truncated });
      return c.json({ ok: true, data: { ...data, memory: memoryInfo } });
    }
    const missing: string[] = [];
    if (!String(card.tagline || "").trim()) missing.push("한 줄 소개");
    if (!String(card.personality || "").trim()) missing.push("성격 키워드");
    if (!String(card.scenario || "").trim()) missing.push("배경/시나리오");
    const alts = Array.isArray(card.alternateGreetings) ? card.alternateGreetings : [];
    const wantsAlt = /대체|첫인사|그리팅/.test(userMessage);
    const charName = String(card.name || "캐릭터");
    const demoReply = wantsAlt
      ? `지금 연습 모드(무료)로 상담 중이에요! "${charName}"의 분위기를 살린 대체 첫인사 예시를 하나 제안해 볼게요. API 키를 연결하면 현재 카드 설정에 딱 맞춘 정교한 수정안을 실시간으로 티키타카하며 만들 수 있어요.`
      : `지금 연습 모드(무료)로 카드를 점검해 봤어요!\n${missing.length > 0 ? `- 아직 비어 있는 칸: **${missing.join(", ")}** (채워두면 캐릭터 일관성이 훨씬 좋아져요)\n` : "- 주요 칸이 고르게 채워져 있어요!\n"}- 현재 대체 첫인사는 **${alts.length}개** 등록되어 있어요.\n- 설정에서 API 키를 연결하면 AI 편집자와 자유롭게 티키타카하며 문체·설정·첫인사를 다듬을 수 있어요!`;
    const demoPatch = wantsAlt
      ? {
          field: "addAlternateGreeting",
          label: `${charName}의 새 대체 첫인사 초안`,
          value: `창밖으로 빗방울이 천천히 흘러내리고 있었다. ${charName}은(는) 한동안 말없이 {{user}}를 바라보다가, 나지막한 목소리로 먼저 입을 열었다.\n\n"그렇게 서 있지 말고 이리 와. 오늘따라 할 말이 많아 보이는데."`,
        }
      : null;
    keepReply({ content: demoReply, patch: demoPatch, modelName: model.displayName, costUsd: 0, truncated: false });
    return c.json({
      ok: true,
      data: { reply: demoReply, patch: demoPatch, modelName: model.displayName, costUsd: 0, truncated: false, memory: memoryInfo },
    });
  }

  const messages = [
    { role: "system" as const, content: systemPrompt },
    ...memory.recent.map((h) => ({ role: h.role, content: h.content })),
    ...(isContinue
      ? [
          { role: "assistant" as const, content: partial },
          { role: "user" as const, content: CONSULT_CONTINUE_NUDGE },
        ]
      : []),
  ];
  const res = await streamCompletion({
    model,
    messages,
    temperature: 0.75,
    maxTokens: CONSULT_MAX_TOKENS,
    demoMeta: { charName: String(card.name || "캐릭터"), userName: "작가", mode: "rp", purpose: "chat" },
  });

  recordLedger({
    purpose: "studio_consult",
    modelName: res.modelName,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    reasoningTokens: res.reasoningTokens,
    costUsd: res.costUsd,
  });

  // A continued reply is returned whole, so a patch block split across the two parts still parses.
  const fullText = isContinue ? `${partial}${res.content}` : res.content;
  const { reply, patch } = splitConsultPatch(fullText);
  if (!reply.trim() && !patch) {
    return c.json(
      {
        ok: false,
        error: res.truncated
          ? "AI가 생각하는 데 길이 제한을 다 써서 답을 못 했어요. 다시 받기를 눌러 주세요."
          : "AI가 빈 답을 보냈어요. 다시 받기를 눌러 주세요.",
      },
      502
    );
  }

  const data = {
    reply: reply || "수정안을 준비했어요! 아래 초록 상자에서 바로 반영해 보세요.",
    patch,
    modelName: res.modelName,
    costUsd: res.costUsd,
    truncated: Boolean(res.truncated),
  };
  keepReply({ content: data.reply, patch: data.patch, modelName: data.modelName, costUsd: data.costUsd, truncated: data.truncated });
  return c.json({ ok: true, data: { ...data, memory: memoryInfo } });
});

// Saved consult conversations (one per card; "new" for a card that isn't saved yet).
libraryRoutes.get("/studio/consult-sessions/:key", (c) => {
  const key = c.req.param("key");
  if (!isConsultSessionKey(key)) return c.json({ ok: false, error: "잘못된 상담 기록 이름이에요." }, 400);
  return c.json({ ok: true, data: getConsultSession(key) });
});

libraryRoutes.put("/studio/consult-sessions/:key", async (c) => {
  const key = c.req.param("key");
  if (!isConsultSessionKey(key)) return c.json({ ok: false, error: "잘못된 상담 기록 이름이에요." }, 400);
  const body = await c.req.json().catch(() => ({}));
  const messages = (body as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return c.json({ ok: false, error: "messages 배열이 필요해요." }, 400);
  if (JSON.stringify(messages).length > 3_000_000) return c.json({ ok: false, error: "상담 기록이 너무 커요." }, 413);
  saveConsultSession(key, messages);
  return c.json({ ok: true });
});

/** A new card's conversation follows it once the card is saved. */
libraryRoutes.post("/studio/consult-sessions/:key/copy", async (c) => {
  const key = c.req.param("key");
  const body = (await c.req.json().catch(() => ({}))) as { to?: unknown };
  if (!isConsultSessionKey(key) || !isConsultSessionKey(body.to)) {
    return c.json({ ok: false, error: "잘못된 상담 기록 이름이에요." }, 400);
  }
  copyConsultSession(key, body.to);
  return c.json({ ok: true });
});

libraryRoutes.delete("/studio/consult-sessions/:key", (c) => {
  const key = c.req.param("key");
  if (!isConsultSessionKey(key)) return c.json({ ok: false, error: "잘못된 상담 기록 이름이에요." }, 400);
  clearConsultSession(key);
  return c.json({ ok: true });
});

// Personas
libraryRoutes.get("/personas", (c) => {
  const rows = getDb()
    .prepare("SELECT * FROM personas ORDER BY is_default DESC, created_at ASC")
    .all() as Array<Record<string, unknown>>;
  return c.json({
    ok: true,
    data: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description || ""),
      appearance: String(r.appearance || ""),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
      isDefault: Boolean(r.is_default),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
});

libraryRoutes.post("/personas", async (c) => {
  const input = personaCreateSchema.parse(await c.req.json());
  const db = getDb();
  const id = crypto.randomUUID();
  const now = nowIso();
  if (input.isDefault) db.prepare("UPDATE personas SET is_default = 0").run();
  db.prepare(
    "INSERT INTO personas (id, name, description, appearance, avatar_url, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(id, input.name, input.description, input.appearance, input.avatarUrl, input.isDefault ? 1 : 0, now, now);
  return c.json({ ok: true, data: { id } });
});

libraryRoutes.patch("/personas/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  if (body.isDefault) db.prepare("UPDATE personas SET is_default = 0").run();
  const row = db.prepare("SELECT * FROM personas WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return c.json({ ok: false, error: "페르소나를 찾을 수 없습니다." }, 404);
  db.prepare(
    "UPDATE personas SET name = ?, description = ?, appearance = ?, avatar_url = ?, is_default = ?, updated_at = ? WHERE id = ?"
  ).run(
    String(body.name ?? row.name),
    String(body.description ?? row.description ?? ""),
    typeof body.appearance === "string" ? body.appearance.slice(0, 2000) : String(row.appearance ?? ""),
    body.avatarUrl !== undefined ? (body.avatarUrl ? String(body.avatarUrl) : null) : (row.avatar_url as string | null),
    body.isDefault !== undefined ? (body.isDefault ? 1 : 0) : Number(row.is_default || 0),
    nowIso(),
    id
  );
  return c.json({ ok: true });
});

libraryRoutes.delete("/personas/:id", (c) => {
  getDb().prepare("DELETE FROM personas WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

// Lorebooks
libraryRoutes.get("/lorebooks", (c) => {
  const db = getDb();
  const books = db.prepare("SELECT * FROM lorebooks ORDER BY updated_at DESC").all() as Array<Record<string, unknown>>;
  const data = books.map((b) => {
    const entries = db
      .prepare("SELECT * FROM lorebook_entries WHERE lorebook_id = ? ORDER BY sort_order ASC")
      .all(b.id as string) as Array<Record<string, unknown>>;
    return {
      id: String(b.id),
      name: String(b.name),
      description: String(b.description || ""),
      characterId: b.character_id ? String(b.character_id) : null,
      globalEnabled: Boolean(b.global_enabled),
      entries: entries.map((e) => ({
        id: String(e.id),
        keys: JSON.parse(String(e.keys || "[]")),
        secondaryKeys: JSON.parse(String(e.secondary_keys || "[]")),
        content: String(e.content || ""),
        comment: String(e.comment || ""),
        enabled: Boolean(e.enabled),
        constant: Boolean(e.constant),
        position: String(e.position || "after_char"),
        order: Number(e.sort_order ?? 100),
        sticky: Number(e.sticky ?? 0),
        cooldown: Number(e.cooldown ?? 0),
        delay: Number(e.delay ?? 0),
      })),
      createdAt: String(b.created_at),
      updatedAt: String(b.updated_at),
    };
  });
  return c.json({ ok: true, data });
});

libraryRoutes.post("/lorebooks", async (c) => {
  const input = lorebookCreateSchema.parse(await c.req.json());
  const db = getDb();
  const id = crypto.randomUUID();
  const now = nowIso();
  db.prepare(
    "INSERT INTO lorebooks (id, name, description, character_id, global_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(id, input.name, input.description, input.characterId, input.globalEnabled ? 1 : 0, now, now);

  const stmt = db.prepare(
    `INSERT INTO lorebook_entries (id, lorebook_id, keys, secondary_keys, content, comment, enabled, constant, position, sort_order, sticky, cooldown, delay)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const e of input.entries) {
    stmt.run(
      crypto.randomUUID(),
      id,
      JSON.stringify(e.keys),
      JSON.stringify(e.secondaryKeys),
      e.content,
      e.comment,
      e.enabled ? 1 : 0,
      e.constant ? 1 : 0,
      e.position,
      e.order,
      e.sticky,
      e.cooldown,
      e.delay
    );
  }
  return c.json({ ok: true, data: { id } });
});

libraryRoutes.patch("/lorebooks/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM lorebooks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "로어북을 찾을 수 없습니다." }, 404);

  db.prepare(
    "UPDATE lorebooks SET name = ?, description = ?, character_id = ?, global_enabled = ?, updated_at = ? WHERE id = ?"
  ).run(
    String(body.name ?? cur.name),
    String(body.description ?? cur.description ?? ""),
    body.characterId !== undefined
      ? body.characterId
        ? String(body.characterId)
        : null
      : (cur.character_id as string | null),
    body.globalEnabled !== undefined ? (body.globalEnabled ? 1 : 0) : Number(cur.global_enabled || 0),
    nowIso(),
    id
  );

  if (Array.isArray(body.entries)) {
    db.prepare("DELETE FROM lorebook_entries WHERE lorebook_id = ?").run(id);
    const stmt = db.prepare(
      `INSERT INTO lorebook_entries (id, lorebook_id, keys, secondary_keys, content, comment, enabled, constant, position, sort_order, sticky, cooldown, delay)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const e of body.entries) {
      stmt.run(
        e.id || crypto.randomUUID(),
        id,
        JSON.stringify(e.keys || []),
        JSON.stringify(e.secondaryKeys || []),
        String(e.content || ""),
        String(e.comment || ""),
        e.enabled === false ? 0 : 1,
        e.constant ? 1 : 0,
        e.position || "after_char",
        Number(e.order ?? 100),
        Number(e.sticky ?? 0),
        Number(e.cooldown ?? 0),
        Number(e.delay ?? 0)
      );
    }
  }
  return c.json({ ok: true });
});

libraryRoutes.delete("/lorebooks/:id", (c) => {
  getDb().prepare("DELETE FROM lorebooks WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

// Presets
libraryRoutes.get("/presets", (c) => {
  const rows = getDb()
    .prepare("SELECT * FROM presets ORDER BY is_default DESC, created_at ASC")
    .all() as Array<Record<string, unknown>>;
  return c.json({
    ok: true,
    data: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      mode: r.mode === "talk" ? "talk" : "rp",
      temperature: Number(r.temperature ?? 0.85),
      topP: Number(r.top_p ?? 0.95),
      maxTokens: Number(r.max_tokens ?? 2048),
      contextLimit: Number(r.context_limit ?? 32768),
      blocks: JSON.parse(String(r.blocks || "[]")),
      choiceBlocks: JSON.parse(String(r.choice_blocks || "[]")),
      choiceValues: JSON.parse(String(r.choice_values || "{}")),
      isDefault: Boolean(r.is_default),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
});

libraryRoutes.post("/presets", async (c) => {
  const input = presetCreateSchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  const now = nowIso();
  const db = getDb();
  if (input.isDefault) db.prepare("UPDATE presets SET is_default = 0 WHERE mode = ?").run(input.mode);
  db.prepare(
    `INSERT INTO presets (id, name, mode, temperature, top_p, max_tokens, context_limit, blocks, choice_blocks, choice_values, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.name,
    input.mode,
    input.temperature,
    input.topP,
    input.maxTokens,
    input.contextLimit,
    JSON.stringify(input.blocks),
    JSON.stringify(input.choiceBlocks),
    JSON.stringify(input.choiceValues),
    input.isDefault ? 1 : 0,
    now,
    now
  );
  return c.json({ ok: true, data: { id } });
});

/**
 * 프리셋 복사: the same preset under a new name, so the original stays as it was while the copy is
 * changed. Regex groups tied to the original are copied too and tied to the copy.
 */
libraryRoutes.post("/presets/:id/duplicate", (c) => {
  const id = c.req.param("id");
  const db = getDb();
  const cur = db.prepare("SELECT * FROM presets WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "프리셋을 찾을 수 없어요." }, 404);

  // "이름 (복사본)", then "이름 (복사본 2)", "이름 (복사본 3)"...
  const free = (taken: (n: string) => boolean, base: string) => {
    if (!taken(base)) return base;
    const stem = base.replace(/\)$/, "");
    for (let i = 2; ; i++) if (!taken(`${stem} ${i})`)) return `${stem} ${i})`;
  };
  const newId = crypto.randomUUID();
  const now = nowIso();
  const name = free((n) => Boolean(db.prepare("SELECT 1 FROM presets WHERE name = ?").get(n)), `${String(cur.name)} (복사본)`);
  const copyRow = (table: string, row: Record<string, unknown>, patch: Record<string, unknown>) => {
    const next = { ...row, ...patch };
    const cols = Object.keys(next);
    db.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
      ...(cols.map((k) => next[k]) as Array<string | number | null>)
    );
  };

  const groups: string[] = [];
  db.exec("BEGIN");
  try {
    copyRow("presets", cur, { id: newId, name, is_default: 0, created_at: now, updated_at: now });
    const tied = db
      .prepare("SELECT DISTINCT group_name FROM regex_rules WHERE preset_id = ? AND group_name != ''")
      .all(id) as Array<{ group_name: string }>;
    for (const { group_name } of tied) {
      const group = free(
        (n) => Boolean(db.prepare("SELECT 1 FROM regex_rules WHERE group_name = ?").get(n)),
        `${group_name} (복사본)`
      );
      const rules = db.prepare("SELECT * FROM regex_rules WHERE group_name = ? AND preset_id = ?").all(group_name, id) as Array<
        Record<string, unknown>
      >;
      for (const r of rules) copyRow("regex_rules", r, { id: crypto.randomUUID(), group_name: group, preset_id: newId });
      groups.push(group);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return c.json({ ok: true, data: { id: newId, name, regexGroups: groups } });
});

libraryRoutes.patch("/presets/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM presets WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "프리셋을 찾을 수 없습니다." }, 404);
  const mode = body.mode ?? cur.mode;
  if (body.isDefault) db.prepare("UPDATE presets SET is_default = 0 WHERE mode = ?").run(mode);
  db.prepare(
    `UPDATE presets SET name = ?, mode = ?, temperature = ?, top_p = ?, max_tokens = ?, context_limit = ?, blocks = ?, choice_blocks = ?, choice_values = ?, is_default = ?, updated_at = ? WHERE id = ?`
  ).run(
    String(body.name ?? cur.name),
    String(mode),
    Number(body.temperature ?? cur.temperature),
    Number(body.topP ?? cur.top_p),
    Number(body.maxTokens ?? cur.max_tokens),
    Number(body.contextLimit ?? cur.context_limit),
    body.blocks ? JSON.stringify(body.blocks) : String(cur.blocks || "[]"),
    body.choiceBlocks ? JSON.stringify(body.choiceBlocks) : String(cur.choice_blocks || "[]"),
    body.choiceValues ? JSON.stringify(body.choiceValues) : String(cur.choice_values || "{}"),
    body.isDefault !== undefined ? (body.isDefault ? 1 : 0) : Number(cur.is_default || 0),
    nowIso(),
    id
  );
  return c.json({ ok: true });
});

libraryRoutes.delete("/presets/:id", (c) => {
  const db = getDb();
  db.prepare("DELETE FROM presets WHERE id = ?").run(c.req.param("id"));
  // Regex groups tied to it go back to every room rather than to none.
  db.prepare("UPDATE regex_rules SET preset_id = NULL WHERE preset_id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

// Global User Notes
libraryRoutes.get("/user-notes", (c) => {
  const rows = getDb().prepare("SELECT * FROM user_notes ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
  return c.json({
    ok: true,
    data: rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      content: String(r.content || ""),
      globalEnabled: Boolean(r.global_enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
});

libraryRoutes.post("/user-notes", async (c) => {
  const body = await c.req.json();
  const id = crypto.randomUUID();
  const now = nowIso();
  getDb()
    .prepare("INSERT INTO user_notes (id, title, content, global_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, String(body.title || "새 유저노트"), String(body.content || ""), body.globalEnabled === false ? 0 : 1, now, now);
  return c.json({ ok: true, data: { id } });
});

libraryRoutes.patch("/user-notes/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const cur = getDb().prepare("SELECT * FROM user_notes WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "노트를 찾을 수 없습니다." }, 404);
  getDb()
    .prepare("UPDATE user_notes SET title = ?, content = ?, global_enabled = ?, updated_at = ? WHERE id = ?")
    .run(
      String(body.title ?? cur.title),
      String(body.content ?? cur.content ?? ""),
      body.globalEnabled !== undefined ? (body.globalEnabled ? 1 : 0) : Number(cur.global_enabled || 0),
      nowIso(),
      id
    );
  return c.json({ ok: true });
});

libraryRoutes.delete("/user-notes/:id", (c) => {
  getDb().prepare("DELETE FROM user_notes WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

// Regex Rules
const regexDepth = (v: unknown): number | null =>
  v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v)));
const regexPlacement = (v: unknown): string => (v === "ai" || v === "user" ? v : "all");
const regexScope = (v: unknown): string => (v === "prompt" || v === "both" ? v : "display");

libraryRoutes.get("/regex", (c) => c.json({ ok: true, data: listRegexRules() }));

libraryRoutes.post("/regex", async (c) => {
  const body = await c.req.json();
  const id = crypto.randomUUID();
  getDb()
    .prepare(
      `INSERT INTO regex_rules (id, name, pattern, replacement, flags, scope, enabled, created_at,
         group_name, preset_id, placement, min_depth, max_depth)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      String(body.name || "규칙"),
      String(body.pattern || ""),
      String(body.replacement || ""),
      String(body.flags || "g"),
      regexScope(body.scope),
      body.enabled === false ? 0 : 1,
      nowIso(),
      String(body.group || ""),
      body.presetId ? String(body.presetId) : null,
      regexPlacement(body.placement),
      regexDepth(body.minDepth),
      regexDepth(body.maxDepth)
    );
  return c.json({ ok: true, data: { id } });
});

libraryRoutes.patch("/regex/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM regex_rules WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "정규식 규칙을 찾을 수 없습니다." }, 404);
  db.prepare(
    `UPDATE regex_rules SET name = ?, pattern = ?, replacement = ?, flags = ?, scope = ?, enabled = ?,
       placement = ?, min_depth = ?, max_depth = ? WHERE id = ?`
  ).run(
    String(body.name ?? cur.name),
    String(body.pattern ?? cur.pattern),
    String(body.replacement ?? cur.replacement ?? ""),
    String(body.flags ?? cur.flags ?? "g"),
    regexScope(body.scope ?? cur.scope),
    body.enabled !== undefined ? (body.enabled ? 1 : 0) : Number(cur.enabled || 0),
    regexPlacement(body.placement ?? cur.placement),
    "minDepth" in body ? regexDepth(body.minDepth) : regexDepth(cur.min_depth),
    "maxDepth" in body ? regexDepth(body.maxDepth) : regexDepth(cur.max_depth),
    id
  );
  return c.json({ ok: true });
});

libraryRoutes.delete("/regex/:id", (c) => {
  getDb().prepare("DELETE FROM regex_rules WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

/** A whole group at once: rename it, tie it to a preset (null = every room), or turn all on/off. */
libraryRoutes.patch("/regex-groups", async (c) => {
  const body = await c.req.json();
  const group = String(body.group ?? "");
  if (!group) return c.json({ ok: false, error: "묶음 이름이 없어요." }, 400);
  const db = getDb();
  if ("presetId" in body) {
    const presetId = body.presetId ? String(body.presetId) : null;
    if (presetId && !db.prepare("SELECT 1 FROM presets WHERE id = ?").get(presetId)) {
      return c.json({ ok: false, error: "프리셋을 찾을 수 없어요." }, 404);
    }
    db.prepare("UPDATE regex_rules SET preset_id = ? WHERE group_name = ?").run(presetId, group);
  }
  if (typeof body.enabled === "boolean") {
    db.prepare("UPDATE regex_rules SET enabled = ? WHERE group_name = ?").run(body.enabled ? 1 : 0, group);
  }
  if (typeof body.rename === "string" && body.rename.trim() && body.rename.trim() !== group) {
    const next = body.rename.trim().slice(0, 80);
    if (db.prepare("SELECT 1 FROM regex_rules WHERE group_name = ?").get(next)) {
      return c.json({ ok: false, error: "같은 이름의 묶음이 이미 있어요." }, 409);
    }
    db.prepare("UPDATE regex_rules SET group_name = ? WHERE group_name = ?").run(next, group);
  }
  return c.json({ ok: true });
});

libraryRoutes.delete("/regex-groups", (c) => {
  const group = c.req.query("group") || "";
  if (!group) return c.json({ ok: false, error: "묶음 이름이 없어요." }, 400);
  const res = getDb().prepare("DELETE FROM regex_rules WHERE group_name = ?").run(group);
  return c.json({ ok: true, data: { deleted: Number(res.changes) } });
});

// UI Components (JSX & HTML sandbox components)
libraryRoutes.get("/ui-components", (c) => {
  const rows = getDb()
    .prepare("SELECT * FROM ui_components ORDER BY created_at ASC")
    .all() as Array<Record<string, unknown>>;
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
    })),
  });
});

libraryRoutes.post("/ui-components", async (c) => {
  const input = uiComponentCreateSchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO ui_components (id, name, tag_name, kind, description, prompt_guide, template_code, global_enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.name,
      input.tagName,
      input.kind,
      input.description,
      input.promptGuide,
      input.templateCode,
      input.globalEnabled ? 1 : 0,
      now,
      now
    );
  return c.json({ ok: true, data: { id } });
});

libraryRoutes.patch("/ui-components/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const db = getDb();
  const cur = db.prepare("SELECT * FROM ui_components WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!cur) return c.json({ ok: false, error: "컴포넌트를 찾을 수 없습니다." }, 404);
  db.prepare(
    `UPDATE ui_components SET
      name = ?, tag_name = ?, kind = ?, description = ?, prompt_guide = ?, template_code = ?, global_enabled = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    String(body.name ?? cur.name),
    String(body.tagName ?? cur.tag_name),
    body.kind === "jsx" || body.kind === "html" ? body.kind : String(cur.kind || "html"),
    String(body.description ?? cur.description ?? ""),
    String(body.promptGuide ?? cur.prompt_guide ?? ""),
    String(body.templateCode ?? cur.template_code ?? ""),
    body.globalEnabled !== undefined ? (body.globalEnabled ? 1 : 0) : Number(cur.global_enabled || 0),
    nowIso(),
    id
  );
  return c.json({ ok: true });
});

libraryRoutes.delete("/ui-components/:id", (c) => {
  getDb().prepare("DELETE FROM ui_components WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});
