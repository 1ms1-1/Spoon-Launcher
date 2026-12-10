import assert from "node:assert/strict";
import { describe, it, before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.js";
import { getAuthConfig, resetLoginRateLimitsForTests } from "./core/auth.js";
import { initLanAccess, resetLanAccessForTests } from "./core/lan.js";
import { getDb, resetDbForTests, runMigrations } from "./core/db.js";
import { ensureInitialSeed } from "./core/seed.js";
import { parseStudioDraft } from "./routes/library.routes.js";
import { scrubSecretsInText } from "./core/crypto.js";
import { getServerLogs, pushServerLog } from "./core/logger.js";
import {
  buildNovelaiRequestBody,
  extractPixaiModelVersionId,
  getImageGenConfig,
  getImageGenPublicConfig,
  roomLooks,
} from "./services/image-gen.js";
import { listRegexRules } from "./services/regex.js";
import {
  anthropicMaxTokensFromError,
  httpErrorHint,
  resetReasoningRefusalsForTests,
  resolveModelConfig,
  streamCompletion,
} from "./services/providers.js";
import { getAppSettings, patchAppSettings } from "./core/settings.js";
import {
  canSetReasoning,
  cleanHubTopics,
  hubTagLabel,
  hubTopicForLabel,
  pickMemoriesForPrompt,
  rawHistoryStart,
  reasoningStyle,
  regexRulesFor,
  renderTemplate,
  stripHtmlComments,
  type ReasoningLevel,
} from "@spoon/shared";
import { subscribeEvents, type SpoonServerEvent } from "./core/events.js";
import { getIllustrationStatus, insertIllustrationMessage, maybeStartAutoIllustration } from "./services/auto-illustration.js";
import { getRunningJob } from "./services/generation-jobs.js";
import { resolveModelPrice, setPriceCatalogForTests } from "./services/pricing-catalog.js";
import { forceSummarizeNow, maybeFoldStorySoFar, readSummaryReply, SUMMARY_TONE_RULE, summaryTranscript } from "./services/memory.js";
import { assembleChatPrompt, MEMORY_USE_RULE } from "./services/prompt.js";
import { mergeSceneBoardPatch } from "./services/scene-board.js";
import {
  buildCharacterCardV2,
  buildMigrationZip,
  buildStPresetObject,
  extractCardJsonFromPng,
  importUploadedFile,
} from "./services/transfer.js";

// Simulates the real TCP peer address that @hono/node-server passes as c.env.incoming.
const remoteEnv = (ip: string) => ({ incoming: { socket: { remoteAddress: ip } } });

describe("Spoon Launcher Server Integration", () => {
  const app = createApp();

  before(() => {
    const memDb = new DatabaseSync(":memory:");
    memDb.exec("PRAGMA foreign_keys = ON;");
    runMigrations(memDb);
    resetDbForTests(memDb);
    ensureInitialSeed();
  });

  it("serves health and seeded welcome characters + starter chats", async () => {
    const h = await app.request("/api/health");
    assert.equal(h.status, 200);

    const charsRes = await app.request("/api/characters");
    const chars = (await charsRes.json()) as { ok: boolean; data: Array<{ id: string; name: string }> };
    assert.equal(chars.ok, true);
    assert.ok(chars.data.length >= 3);

    const chatsRes = await app.request("/api/chats");
    const chats = (await chatsRes.json()) as { ok: boolean; data: Array<{ id: string; mode: string }> };
    assert.ok(chats.data.some((c) => c.mode === "rp"));
    assert.ok(chats.data.some((c) => c.mode === "talk"));
  });

  it("round-trips PNG V2/V3 character card and exports Marinara/Standard migration ZIPs", () => {
    const built = buildCharacterCardV2("char-toru");
    const extracted = extractCardJsonFromPng(built.png);
    assert.ok(extracted);
    assert.equal((extracted.data as { name: string }).name, "토오루");

    const imported = importUploadedFile("toru.png", built.png);
    assert.equal(imported.kind, "character");
    assert.equal(imported.name, "토오루");

    const marinaraZip = buildMigrationZip("marinara");
    assert.ok(marinaraZip.byteLength > 200);
    const stdZip = buildMigrationZip("standard");
    assert.ok(stdZip.byteLength > 200);
  });

  it("round-trips exported persona, lorebook, and preset JSONs back into Spoon", async () => {
    const pRes = await app.request("/api/transfer/persona/persona-default/json");
    assert.equal(pRes.status, 200);
    const pBuf = Buffer.from(await pRes.arrayBuffer());
    const pImported = importUploadedFile("persona.json", pBuf);
    assert.equal(pImported.kind, "persona");

    const prRes = await app.request("/api/transfer/preset/preset-rp-default/json");
    assert.equal(prRes.status, 200);
    const prText = await prRes.text();
    const prJson = JSON.parse(prText) as { prompt_order?: unknown[]; prompts?: unknown[] };
    assert.ok(Array.isArray(prJson.prompt_order) && prJson.prompt_order.length > 0);
    const prImported = importUploadedFile("preset.json", Buffer.from(prText, "utf8"));
    assert.equal(prImported.kind, "preset");

    // Create a lorebook, export as ST WorldInfo, and re-import
    const lbCreate = await app.request("/api/lorebooks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "이사 테스트 로어북",
        entries: [{ keys: ["신전"], content: "올림포스의 신전 설정", comment: "신전", enabled: true }],
      }),
    });
    const lbId = ((await lbCreate.json()) as { data: { id: string } }).data.id;
    const lbRes = await app.request(`/api/transfer/lorebook/${lbId}/json`);
    assert.equal(lbRes.status, 200);
    const lbBuf = Buffer.from(await lbRes.arrayBuffer());
    const lbImported = importUploadedFile("worldinfo.json", lbBuf);
    assert.equal(lbImported.kind, "lorebook");
  });

  it("creates new chats and branches without foreign key errors", async () => {
    const res = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    assert.equal(res.status, 200);
    const created = (await res.json()) as { ok: boolean; data: { id: string; messageCount: number } };
    assert.equal(created.ok, true);
    assert.equal(created.data.messageCount, 1);

    const branchRes = await app.request(`/api/chats/${created.data.id}/branch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ upToSeq: 1 }),
    });
    assert.equal(branchRes.status, 200);
    const branched = (await branchRes.json()) as { ok: boolean; data: { id: string } };
    assert.equal(branched.ok, true);
  });

  it("triggers proactive talk message and records ledger", async () => {
    const res = await app.request("/api/chats/chat-starter-talk/proactive/trigger", {
      method: "POST",
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as { ok: boolean; data: { content: string } };
    assert.equal(json.ok, true);
    assert.ok(json.data.content.length > 0);
  });

  it("imports Marinara v1 preset with sectionOrder and choiceBlocks and expands choice variables", async () => {
    const marinaraSample = {
      type: "marinara_preset",
      version: 1,
      exportedAt: "2026-01-01T00:00:00.000Z",
      data: {
        preset: {
          name: "테스트 마리나라 프리셋",
          temperature: 0.9,
          topP: 0.95,
          maxTokens: 4096,
          sectionOrder: JSON.stringify(["sec-1", "sec-char", "sec-hist"]),
          defaultChoices: JSON.stringify({ tone_style: "warm" }),
        },
        sections: [
          {
            id: "sec-1",
            name: "문체 지침",
            role: "system",
            content: "서술 톤: {{tone_style}} / 화자: {{char}}",
            enabled: "true",
            isMarker: "false",
            wrapInXml: "true",
            xmlTagName: "style_guide",
          },
          {
            id: "sec-char",
            name: "캐릭터",
            role: "system",
            content: "",
            enabled: "true",
            isMarker: "true",
            identifier: "character",
          },
          {
            id: "sec-hist",
            name: "대화 기록",
            role: "system",
            content: "",
            enabled: "true",
            isMarker: "true",
            identifier: "chat_history",
          },
        ],
        groups: [],
        choiceBlocks: [
          {
            id: "cb-1",
            variableName: "tone_style",
            question: "서술 톤 선택",
            multiSelect: "false",
            separator: ", ",
            options: JSON.stringify([
              { id: "warm", label: "따뜻하게", value: "포근하고 서정적인 문체" },
              { id: "noir", label: "느와르", value: "건조하고 냉소적인 문체" },
            ]),
          },
        ],
      },
    };

    const imported = importUploadedFile(
      "sample.marinara.json",
      Buffer.from(JSON.stringify(marinaraSample), "utf8")
    );
    assert.equal(imported.kind, "preset");
    assert.equal(imported.name, "테스트 마리나라 프리셋");

    const prList = (await (await app.request("/api/presets")).json()) as {
      ok: boolean;
      data: Array<{ id: string; choiceBlocks: unknown[]; choiceValues: Record<string, unknown> }>;
    };
    const found = prList.data.find((p) => p.id === imported.id);
    assert.ok(found);
    assert.equal(found.choiceBlocks.length, 1);
    assert.equal(found.choiceValues.tone_style, "warm");

    // Assign preset to starter RP chat and verify {{tone_style}} expands in prompt
    await app.request("/api/chats/chat-starter-rp", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ presetId: imported.id }),
    });
    const assembled = assembleChatPrompt({ chatId: "chat-starter-rp" });
    const sysText = assembled.messages.map((m) => m.content).join("\n");
    assert.ok(sysText.includes("포근하고 서정적인 문체"));
    assert.ok(sysText.includes("<style_guide>"));
  });

  it("handles studio AI consult endpoint cleanly", async () => {
    const res = await app.request("/api/studio/consult", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: "대체 첫인사 하나 추천해 줘",
        card: { name: "헤르메스", description: "장난기 많은 전령의 신", alternateGreetings: [] },
        history: [],
      }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as { ok: boolean; data: { reply: string; patch: { field: string } | null } };
    assert.equal(json.ok, true);
    assert.ok(json.data.reply.length > 0);
    assert.equal(json.data.patch?.field, "addAlternateGreeting");
  });

  it("runs full 2-tier memory pipeline: summarize, auto-fold into long, archive, regenerate, and raw log limit", async () => {
    // Configure tight thresholds for testing
    await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        memoryIntervalTurns: 2,
        memoryFoldShortCount: 2,
        memoryRecentRawLogs: 2,
        memoryLongEnabled: true,
        memoryCustomInstruction: "약속과 핵심 사건 위주로 정리",
      }),
    });

    const chatRes = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;

    // Add 4 turns -> summarize batch 1 (seq 1-3)
    for (let i = 1; i <= 3; i++) {
      await app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: i % 2 === 1 ? "user" : "assistant", content: `테스트 대화 내용 ${i}번` }),
      });
    }
    const sum1 = await app.request(`/api/chats/${chatId}/memories/summarize`, { method: "POST" });
    assert.equal(sum1.status, 200);

    // Add 2 more turns -> summarize batch 2 -> should auto-fold 2 shorts into 1 long & archive the 2 shorts!
    for (let i = 4; i <= 5; i++) {
      await app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: i % 2 === 1 ? "user" : "assistant", content: `후속 대화 내용 ${i}번` }),
      });
    }
    const sum2 = await app.request(`/api/chats/${chatId}/memories/summarize`, { method: "POST" });
    assert.equal(sum2.status, 200);

    const memRes = await app.request(`/api/chats/${chatId}/memories`);
    const mems = ((await memRes.json()) as {
      data: Array<{ id: string; kind: string; archived: boolean; summary: string }>;
    }).data;

    const activeLongs = mems.filter((m) => m.kind === "long" && !m.archived);
    const archivedShorts = mems.filter((m) => m.kind === "short" && m.archived);
    assert.equal(activeLongs.length, 1);
    assert.equal(archivedShorts.length, 2);

    // Regenerate the folded long-term memory (error recovery)
    const regenRes = await app.request(`/api/memories/${activeLongs[0].id}/regenerate`, { method: "POST" });
    assert.equal(regenRes.status, 200);
    const regenData = (await regenRes.json()) as { ok: boolean; data: { id: string; summary: string } };
    assert.equal(regenData.ok, true);
    assert.ok(regenData.data.summary.length > 0);

    // Assemble prompt and verify raw log limit (2) and active long memory injection (archived shorts excluded)
    const assembled = assembleChatPrompt({ chatId });
    const nonSystemHistory = assembled.messages.filter((m) => m.role !== "system");
    assert.equal(nonSystemHistory.length, 2);
    assert.ok(assembled.activeMemoryIds.includes(activeLongs[0].id));
    assert.ok(!assembled.activeMemoryIds.includes(archivedShorts[0].id));
    // Under the cards: don't make up what the memory lacks; say so or ask back.
    const sent = assembled.messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    assert.ok(sent.includes(`</memory>\n${MEMORY_USE_RULE}`), "memory cards should carry the rule on using them");
  });

  it("injects only active Scene Board sections (D-3 events, in-scene cast, open promises) and supports summary auto-sync patch", async () => {
    const chatRes = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;

    const initialBoard = {
      enabled: true,
      autoSyncWithSummary: true,
      useScene: true,
      useCalendar: true,
      useCast: true,
      usePromises: true,
      storyDate: "2026-10-10",
      timeLabel: "늦은 저녁",
      location: "낡은 다락방 서재",
      situation: "비밀 편지를 함께 해독하는 중",
      events: [
        { id: "e1", date: "2026-10-12", title: "신전 축제", done: false },
        { id: "e2", date: "2026-10-25", title: "먼 미래 일정", done: false },
      ],
      cast: [
        { id: "c1", name: "토오루", role: "주연", inScene: true, outfit: "젖은 검은 코트", condition: "왼손 붕대", relation: "티격태격하는 동료" },
        { id: "c2", name: "유령NPC", role: "조연", inScene: false, outfit: "빨간 망토", condition: "", relation: "" },
      ],
      promises: [
        { id: "p1", text: "내일 새벽 기차역에서 만나기", dueLabel: "내일 새벽", done: false },
        { id: "p2", text: "이미 끝낸 심부름", dueLabel: "", done: true },
      ],
    };

    const patchRes = await app.request(`/api/chats/${chatId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sceneBoard: initialBoard }),
    });
    assert.equal(patchRes.status, 200);

    const assembled = assembleChatPrompt({ chatId });
    const fullSys = assembled.messages.map((m) => m.content).join("\n");
    assert.ok(fullSys.includes("<scene_board>"));
    assert.ok(fullSys.includes("낡은 다락방 서재"));
    assert.ok(fullSys.includes("D-2 (2026-10-12) 신전 축제"));
    assert.ok(!fullSys.includes("먼 미래 일정"));
    assert.ok(fullSys.includes("젖은 검은 코트"));
    assert.ok(!fullSys.includes("유령NPC"));
    assert.ok(fullSys.includes("내일 새벽 기차역에서 만나기"));
    assert.ok(!fullSys.includes("이미 끝낸 심부름"));

    // Verify mergeSceneBoardPatch updates cast outfit & resolves matching promise
    const merged = mergeSceneBoardPatch(initialBoard, {
      location: "새벽 기차역 플랫폼",
      castUpdates: [{ name: "토오루", outfit: "마른 회색 셔츠" }],
      resolvedPromises: ["기차역"],
    });
    assert.equal(merged.location, "새벽 기차역 플랫폼");
    assert.equal(merged.cast[0].outfit, "마른 회색 셔츠");
    assert.equal(merged.promises[0].done, true);
  });

  it("preserves existing chats on character delete, updates card in-place on re-import, and parses broken JSON studio drafts", async () => {
    // 1. Create a character + chat, then re-import updated card with same name -> updates in-place keeping chat!
    const createdCharRes = await app.request("/api/characters", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "업데이트테스트봇", description: "버전1 설명", firstMessage: "안녕 v1" }),
    });
    const charId = ((await createdCharRes.json()) as { data: { id: string } }).data.id;

    const chatRes = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ characterId: charId, mode: "rp" }),
    });
    const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;

    // Re-import V2 JSON with same name
    const v2Updated = {
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: { name: "업데이트테스트봇", description: "버전2 업그레이드 설명", first_mes: "안녕 v2" },
    };
    const reimp = importUploadedFile("update.json", Buffer.from(JSON.stringify(v2Updated), "utf8"));
    assert.equal(reimp.id, charId);

    const charAfter = ((await (await app.request(`/api/characters/${charId}`)).json()) as { data: { description: string } }).data;
    assert.equal(charAfter.description, "버전2 업그레이드 설명");

    // 2. Delete character -> hidden from character list, but chat room & messages are preserved!
    const delRes = await app.request(`/api/characters/${charId}`, { method: "DELETE" });
    assert.equal(delRes.status, 200);
    const listAfter = ((await (await app.request("/api/characters")).json()) as { data: Array<{ id: string }> }).data;
    assert.ok(!listAfter.some((c) => c.id === charId));

    const chatStillThere = await app.request(`/api/chats/${chatId}`);
    assert.equal(chatStillThere.status, 200);

    // 3. Parse broken JSON with unescaped Korean dialogue quotes & raw newlines
    const brokenJson = `\`\`\`json
{
  "name": "다미안 로우",
  "tagline": "속을 알 수 없는 미청년",
  "description": "자유분방한 미청년.",
  "personality": "무심함, 집착",
  "scenario": "아침 햇살이 드는 침실",
  "firstMessage": "햇살이 스며들었다.\n\n"언제까지 잘 거야, {{user}}?"",
  "tags": ["미청년", "집착공"]
}
\`\`\``;
    const parsed = parseStudioDraft(brokenJson, "테스트");
    assert.equal(parsed.name, "다미안 로우");
    assert.ok(parsed.firstMessage.includes("언제까지 잘 거야"));
    assert.deepEqual(parsed.tags, ["미청년", "집착공"]);
  });

  it("saves encrypted image-gen config (PixAI/NovelAI/NanoGPT) and extracts PixAI URL version IDs", async () => {
    assert.equal(
      extractPixaiModelVersionId("https://pixai.art/model/123456-tsubaki/2024383379556065549"),
      "2024383379556065549"
    );

    const putRes = await app.request("/api/image-gen/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        config: {
          activeProvider: "pixai",
          pixai: {
            modelVersionId: "2024383379556065549",
            aspectRatio: "2:3",
            loras: [{ id: "l1", name: "수채화", modelVersionId: "1999999999999999999", weight: 0.75, enabled: true }],
          },
        },
        apiKeys: { pixai: "pixai-test-secret-key-123456" },
      }),
    });
    assert.equal(putRes.status, 200);
    const updated = ((await putRes.json()) as { data: { keys: { pixai: { hasKey: boolean; preview: string } }; pixai: { loras: unknown[] } } }).data;
    assert.equal(updated.keys.pixai.hasKey, true);
    assert.ok(!updated.keys.pixai.preview.includes("secret-key"));
    assert.equal(updated.pixai.loras.length, 1);

    const logsRes = await app.request("/api/logs");
    assert.equal(logsRes.status, 200);
  });

  it("manages JSX/HTML UI components, injects active room component prompt rules, and supports HTML intro + greetingIndex", async () => {
    // 1. Starter UI components are seeded
    const listRes = await app.request("/api/ui-components");
    assert.equal(listRes.status, 200);
    const starter = ((await listRes.json()) as { data: Array<{ id: string; tagName: string; kind: string }> }).data;
    assert.ok(starter.length >= 3);
    assert.ok(starter.some((c) => c.tagName === "Status" && c.kind === "html"));
    assert.ok(starter.some((c) => c.tagName === "MoodCard" && c.kind === "jsx"));

    // 2. Create a custom HTML component
    const createRes = await app.request("/api/ui-components", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "일기장 카드",
        tagName: "DiaryCard",
        kind: "html",
        description: "매 턴 일기 요약 HTML 카드",
        promptGuide: "매 답변 마지막에 <DiaryCard date=\"날짜\" mood=\"기분\">짧은 일기</DiaryCard>를 출력하세요.",
        templateCode: "<div class=\"diary\"><b>{{date}} ({{mood}})</b><p>{{children}}</p></div>",
        sampleMarkup: "<DiaryCard date=\"5월 1일\" mood=\"평온\">비 오는 오후</DiaryCard>",
        globalEnabled: false,
      }),
    });
    assert.equal(createRes.status, 200);
    const compId = ((await createRes.json()) as { data: { id: string } }).data.id;

    // 3. Create character with HTML creatorNotes & alternateGreetings, start chat with greetingIndex: 1
    const charRes = await app.request("/api/characters", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "HTML소개캐",
        creatorNotes: "<div class=\"intro\"><h3>특별 소개문</h3></div>",
        firstMessage: "첫 번째 도입부",
        alternateGreetings: ["두 번째 도입부 선택됨"],
      }),
    });
    assert.equal(charRes.status, 200);
    const charData = ((await charRes.json()) as { data: { id: string; creatorNotes: string } }).data;
    assert.ok(charData.creatorNotes.includes("특별 소개문"));

    const chatRes = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ characterId: charData.id, mode: "rp", greetingIndex: 1 }),
    });
    assert.equal(chatRes.status, 200);
    const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;

    const detailRes = await app.request(`/api/chats/${chatId}`);
    const detailData = ((await detailRes.json()) as { data: { messages: Array<{ content: string }> } }).data;
    assert.equal(detailData.messages[0]?.content, "두 번째 도입부 선택됨");

    // 4. Enable DiaryCard on this chat -> verify prompt assembly injects [UI 컴포넌트 출력 규칙]
    const toggleRes = await app.request(`/api/chats/${chatId}/ui-components/${compId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ attached: true }),
    });
    assert.equal(toggleRes.status, 200);

    const assembled = assembleChatPrompt({ chatId });
    const fullPrompt = assembled.messages.map((m) => m.content).join("\n");
    assert.ok(fullPrompt.includes("[UI 컴포넌트 출력 규칙]"));
    assert.ok(fullPrompt.includes("<DiaryCard"));

    // 5. A preset with no user-note slot: the rules go right after the preset's own instructions,
    //    not after the last turn, where models tended to skip them.
    const db = getDb();
    const cols = (db.prepare("PRAGMA table_info(presets)").all() as Array<{ name: string }>).map((c) => c.name);
    const base = db.prepare("SELECT * FROM presets WHERE id = 'preset-rp-default'").get() as Record<string, unknown>;
    const noSlot: Record<string, unknown> = {
      ...base,
      id: "preset-no-note-slot",
      name: "유저노트 자리 없는 프리셋",
      blocks: JSON.stringify([
        { id: "a", name: "지침", role: "system", content: "프리셋 지침", enabled: true, marker: "none" },
        { id: "b", name: "캐릭터", role: "system", content: "", enabled: true, marker: "char_description" },
        { id: "c", name: "기록", role: "system", content: "", enabled: true, marker: "chat_history" },
        { id: "d", name: "프리필", role: "user", content: "계속 써 줘", enabled: true, marker: "none" },
      ]),
    };
    if ("is_default" in noSlot) noSlot.is_default = 0;
    db.prepare(`INSERT INTO presets (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
      ...(cols.map((c) => noSlot[c] ?? null) as Array<string | number | null>)
    );
    db.prepare("UPDATE chats SET preset_id = ? WHERE id = ?").run("preset-no-note-slot", chatId);
    const placed = assembleChatPrompt({ chatId }).messages.map((m) => m.content);
    const noteAt = placed.findIndex((c) => c.startsWith("[유저노트]"));
    assert.ok(noteAt > 0, "the user note is sent");
    assert.equal(placed[noteAt - 1], "프리셋 지침");
    assert.ok(placed[noteAt].includes("<DiaryCard"));
    assert.ok(noteAt < placed.indexOf("두 번째 도입부 선택됨"), "before the chat history");
    assert.equal(placed[placed.length - 1], "계속 써 줘");
  });

  it("renders preset template syntax and imports Marinara/ST presets with depth blocks and choices", async () => {
    // 1. The template language used by preset files from other apps
    const vars = new Map<string, string>();
    const env = { char: "토루", user: "민", model: "gemini-2.5-pro", vars, choices: { pacing: "slow", tone: "dark\nquiet" } };
    assert.equal(renderTemplate("{{setvar::mood::{{pacing}}}}", env), "");
    assert.equal(renderTemplate("기분: {{getvar::mood}}", env), "기분: slow", "setvar is seen by a later block");
    assert.equal(renderTemplate('{{#if var:pacing == "slow"}}느리게{{else}}빠르게{{/if}}', env), "느리게");
    assert.equal(renderTemplate('{{#if var:pacing == "fast"}}A{{else if var:pacing == "slow"}}B{{else}}C{{/if}}', env), "B");
    assert.equal(renderTemplate('{{#if var:tone contains "QUIET"}}조용{{/if}}', env), "조용");
    assert.equal(renderTemplate('{{#if getvar::missing == ""}}비었음{{/if}}', env), "비었음");
    assert.equal(renderTemplate("{{#if getvar::mood}}있음{{/if}}{{#if getvar::missing}}없음{{/if}}", env), "있음");
    assert.equal(renderTemplate('{{#if model contains "gemini"}}G{{else}}O{{/if}}', env), "G");
    assert.equal(renderTemplate('{{#if model contains "gemini"}}G{{else}}O{{/if}}', { ...env, model: "gpt-5" }), "O");
    assert.equal(renderTemplate("{{#if model contains “claude”}}C{{else}}-{{/if}}", env), "-", "curly quotes are quotes");
    assert.equal(renderTemplate("{{#if model contains gemini}}G{{/if}}{{#if model contains claude}}C{{/if}}", env), "G");
    assert.equal(renderTemplate('{{#if var:pacing == "slow"}}{{#if var:tone contains "dark"}}둘 다{{/if}}{{/if}}', env), "둘 다");
    assert.equal(renderTemplate("앞   {{trim}}\n\n뒤{{// 메모}}", env), "앞뒤");
    assert.equal(renderTemplate("{{char}}와 {{user}} {{outlet::x}}{{agent::director}}{{unknownThing}}", env), "토루와 민 {{unknownThing}}");
    assert.equal(renderTemplate("{{summary}}", { ...env, values: { summary: () => "지난 이야기" } }), "지난 이야기");
    // A picked option's text can hold macros, even other choices; one naming itself stops.
    const nested = { ...env, choices: { greet: "{{user}}에게 {{Lang}}로", lang: "한국어", loop: "a{{loop}}" } };
    assert.equal(renderTemplate("{{greet}}", nested), "민에게 한국어로");
    assert.ok(renderTemplate("{{loop}}", nested).startsWith("aaaa"));
    assert.equal(renderTemplate('{{#if var:lang}}켜짐{{/if}}{{#if var:off}}{{/if}}', { ...env, choices: { lang: "off" } }), "", '"off" counts as unset');

    // 2. A Marinara-format preset: slot types, a depth section, a reply opener and choices saved as values
    const marinara = {
      type: "marinara_preset",
      version: 1,
      data: {
        preset: {
          name: "템플릿 호환 테스트",
          sectionOrder: JSON.stringify(["s-rules", "s-char", "s-hist", "s-depth"]),
          variableValues: JSON.stringify({}),
          defaultChoices: JSON.stringify({ pacing: "slow" }),
          parameters: JSON.stringify({ assistantPrefill: "(이어서)" }),
        },
        sections: [
          {
            id: "s-rules",
            name: "규칙",
            role: "system",
            content: '{{setvar::style::담백}}{{trim}}\n{{#if var:pacing == "slow"}}천천히 진행{{else}}빠르게 진행{{/if}}',
            enabled: "true",
            isMarker: "false",
            injectionPosition: "ordered",
          },
          { id: "s-char", name: "캐릭터", role: "system", content: "", enabled: "true", isMarker: "true", markerConfig: JSON.stringify({ type: "character" }) },
          { id: "s-hist", name: "기록", role: "system", content: "", enabled: "true", isMarker: "true", markerConfig: JSON.stringify({ type: "chat_history" }) },
          { id: "s-depth", name: "깊이", role: "system", content: "문체: {{getvar::style}}", enabled: "true", isMarker: "false", injectionPosition: "depth", injectionDepth: 1 },
        ],
        groups: [],
        choiceBlocks: [
          {
            id: "cb1",
            variableName: "pacing",
            question: "속도",
            multiSelect: "false",
            options: JSON.stringify([
              { id: "o-fast", label: "빠르게", value: "fast" },
              { id: "o-slow", label: "느리게", value: "slow" },
            ]),
          },
        ],
      },
    };
    const imp = importUploadedFile("tpl.marinara.json", Buffer.from(JSON.stringify(marinara), "utf8"));
    assert.equal(imp.kind, "preset");
    const db = getDb();
    const row = db.prepare("SELECT blocks, choice_values FROM presets WHERE id = ?").get(imp.id) as { blocks: string; choice_values: string };
    const blocks = JSON.parse(row.blocks) as Array<{ id: string; marker: string; depth?: number; role: string }>;
    assert.deepEqual(blocks.map((b) => b.marker), ["none", "char_description", "chat_history", "none", "none"]);
    assert.equal(blocks.find((b) => b.id === "s-depth")?.depth, 1);
    assert.equal(blocks[blocks.length - 1].role, "assistant", "the reply opener goes last");
    assert.deepEqual(JSON.parse(row.choice_values), { pacing: "o-slow" }, "a pick saved as a value becomes the option id");

    // 3. Assembled: branches resolved, the depth block one message up from the newest, nothing left over
    const charId = (db.prepare("SELECT character_id FROM chats WHERE id = 'chat-starter-rp'").get() as { character_id: string }).character_id;
    const chatRes = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ characterId: charId, mode: "rp" }),
    });
    const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;
    for (const [role, content] of [["user", "첫 질문"], ["assistant", "첫 답"], ["user", "둘째 질문"]]) {
      const r = await app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role, content }),
      });
      assert.equal(r.status, 200);
    }
    db.prepare("UPDATE chats SET preset_id = ? WHERE id = ?").run(imp.id, chatId);
    const msgs = assembleChatPrompt({ chatId }).messages;
    const texts = msgs.map((m) => m.content);
    assert.ok(texts.includes("천천히 진행"), "the #if branch for the picked choice");
    assert.ok(!texts.some((t) => t.includes("빠르게 진행")));
    assert.ok(!texts.some((t) => /\{\{(setvar|getvar|#if|\/if|else|trim)/.test(t)), "no template tags left");
    const depthAt = texts.indexOf("문체: 담백");
    assert.ok(depthAt > 0, "the depth block is sent with the variable from an earlier block");
    assert.ok(texts[depthAt - 1].includes("첫 답") && texts[depthAt + 1].includes("둘째 질문"), "one message up from the newest");
    assert.deepEqual(msgs[msgs.length - 1], { role: "assistant", content: "(이어서)" });

    // 4. SillyTavern presets: "in chat" prompts keep their depth, and export writes it back
    const st = {
      prompts: [
        { identifier: "main", name: "Main", role: "system", content: "기본", enabled: true },
        { identifier: "chatHistory", name: "Chat History", marker: true, enabled: true },
        { identifier: "deep", name: "깊이 지시", role: "system", content: "끝 바로 앞", enabled: true, injection_position: 1, injection_depth: 0 },
      ],
    };
    const stImp = importUploadedFile("st.json", Buffer.from(JSON.stringify(st), "utf8"));
    const stRow = db.prepare("SELECT * FROM presets WHERE id = ?").get(stImp.id) as Record<string, unknown>;
    const stBlocks = JSON.parse(String(stRow.blocks)) as Array<{ id: string; depth?: number }>;
    assert.equal(stBlocks.find((b) => b.id === "deep")?.depth, 0);
    const exported = buildStPresetObject(stRow).prompts as Array<Record<string, unknown>>;
    assert.equal(exported.find((p) => p.identifier === "deep")?.injection_depth, 0);
  });

  it("imports regex files as groups tied to a preset, and filters them by message side and depth", async () => {
    const db = getDb();
    const json = (o: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) });

    // 1. A SillyTavern-style list written with Python-style values: True/None, "[2]", slash patterns
    const ff = [
      { scriptName: "상태창 숨기기", findRegex: "/<status>[\\s\\S]*?<\\/status>/gi", replaceString: "", placement: "[2]", disabled: "False", markdownOnly: "True", promptOnly: "False", minDepth: "None", maxDepth: "None" },
      { scriptName: "강조", findRegex: "/\\*\\*(.+?)\\*\\*/g", replaceString: "<b>{{match}}</b>", placement: "[1, 2]", disabled: "True" },
      { scriptName: "슬래시 전용", findRegex: "/x/g", replaceString: "y", placement: "[3]", disabled: "False" },
      { scriptName: "깨진 규칙", findRegex: "/(/g", replaceString: "" },
    ];
    const ffImp = importUploadedFile("Story Regex 5.0.json", Buffer.from(JSON.stringify(ff), "utf8"));
    assert.equal(ffImp.kind, "regex");
    assert.equal(ffImp.name, "Story Regex 5.0");
    let ffRules = listRegexRules().filter((r) => r.group === "Story Regex 5.0");
    assert.equal(ffRules.length, 3, "the broken pattern is skipped");
    const hide = ffRules.find((r) => r.name === "상태창 숨기기")!;
    assert.equal(hide.flags, "gi");
    assert.equal(hide.scope, "display");
    assert.equal(hide.placement, "ai");
    assert.equal(hide.enabled, true);
    const bold = ffRules.find((r) => r.name === "강조")!;
    assert.equal(bold.placement, "all");
    assert.equal(bold.enabled, false, "disabled: True stays off");
    assert.equal(bold.replacement, "<b>$&</b>", "{{match}} becomes the whole match");
    assert.equal(ffRules.find((r) => r.name === "슬래시 전용")!.enabled, false, "scripts for other places are off");

    // 2. A Marinara export: apply mode, named placement, depth range and order
    const marinara = {
      kind: "marinara.regex-scripts",
      version: 1,
      regexScripts: [
        { name: "뒤", enabled: true, findRegex: "꼬리", replaceString: "", flags: "g", placement: "['ai_output']", applyMode: "prompt", order: 2, minDepth: 2, maxDepth: null },
        { name: "앞", enabled: true, findRegex: "비밀", replaceString: "[가림]", flags: "g", placement: "['user_input']", applyMode: "prompt", order: 1, minDepth: null, maxDepth: 0 },
      ],
    };
    const mImp = importUploadedFile("01_Style_v1.2_Marinara.regex.json", Buffer.from(JSON.stringify(marinara), "utf8"));
    assert.equal(mImp.kind, "regex");
    const group = "01_Style_v1.2_Marinara";
    let dem = listRegexRules().filter((r) => r.group === group);
    assert.deepEqual(dem.map((r) => r.name), ["앞", "뒤"], "kept in the file's order");
    assert.deepEqual(dem.map((r) => [r.scope, r.placement, r.minDepth, r.maxDepth]), [["prompt", "user", null, 0], ["prompt", "ai", 2, null]]);

    // 3. Tie the group to a preset; bringing the same file in again replaces its rules and keeps the link
    const presetId = (db.prepare("SELECT id FROM presets WHERE mode = 'rp' LIMIT 1").get() as { id: string }).id;
    let r = await app.request("/api/regex-groups", { ...json({ group, presetId }), method: "PATCH" });
    assert.equal(r.status, 200);
    importUploadedFile("01_Style_v1.2_Marinara.regex.json", Buffer.from(JSON.stringify(marinara), "utf8"));
    dem = listRegexRules().filter((r) => r.group === group);
    assert.equal(dem.length, 2, "replaced, not added twice");
    assert.ok(dem.every((r) => r.presetId === presetId));
    r = await app.request("/api/regex-groups", { ...json({ group, presetId: "no-such-preset" }), method: "PATCH" });
    assert.equal(r.status, 404);

    // 4. Display filtering: only the room's preset, only the right side, only within the depth range
    const all = listRegexRules();
    const forDisplay = (presetIdNow: string | null, role: "user" | "assistant", depth: number) =>
      regexRulesFor(all, { use: "display", presetId: presetIdNow, role, depth }).map((x) => x.name);
    assert.ok(forDisplay(null, "assistant", 0).includes("상태창 숨기기"));
    assert.ok(!forDisplay(null, "user", 0).includes("상태창 숨기기"), "AI-output rules skip the user's messages");
    const promptRules = (presetIdNow: string | null, role: "user" | "assistant", depth: number) =>
      regexRulesFor(all, { use: "prompt", presetId: presetIdNow, role, depth }).map((x) => x.name);
    assert.deepEqual(promptRules(null, "user", 0), [], "a preset's group stays out of rooms using other presets");
    assert.deepEqual(promptRules(presetId, "user", 0), ["앞"]);
    assert.deepEqual(promptRules(presetId, "user", 1), [], "maxDepth 0 is only the newest message");
    assert.deepEqual(promptRules(presetId, "assistant", 1), [], "minDepth 2 skips the two newest");
    assert.deepEqual(promptRules(presetId, "assistant", 2), ["뒤"]);

    // 5. In a real prompt: the user's newest message is masked, older ones are not
    const charId = (db.prepare("SELECT character_id FROM chats WHERE id = 'chat-starter-rp'").get() as { character_id: string }).character_id;
    const chatRes = await app.request("/api/chats", json({ characterId: charId, mode: "rp" }));
    const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;
    for (const [role, content] of [["user", "옛 비밀"], ["assistant", "답 꼬리"], ["user", "새 비밀"]]) {
      await app.request(`/api/chats/${chatId}/messages`, json({ role, content }));
    }
    db.prepare("UPDATE chats SET preset_id = ? WHERE id = ?").run(presetId, chatId);
    const rawLogs = getAppSettings().memoryRecentRawLogs;
    patchAppSettings({ memoryRecentRawLogs: 0 });
    const texts = assembleChatPrompt({ chatId }).messages.map((m) => m.content);
    assert.ok(texts.some((t) => t.includes("새 [가림]")), "the newest user message is masked");
    assert.ok(texts.some((t) => t.includes("옛 비밀")), "an older one is left alone");
    assert.ok(texts.some((t) => t.includes("답 꼬리")), "the AI reply is only one message up, under minDepth 2");
    const otherPreset = (db.prepare("SELECT id FROM presets WHERE id != ? LIMIT 1").get(presetId) as { id: string }).id;
    db.prepare("UPDATE chats SET preset_id = ? WHERE id = ?").run(otherPreset, chatId);
    assert.ok(assembleChatPrompt({ chatId }).messages.some((m) => m.content.includes("새 비밀")), "other presets: group not applied");
    patchAppSettings({ memoryRecentRawLogs: rawLogs });

    // 6. Group switches, rename and delete
    r = await app.request("/api/regex-groups", { ...json({ group, enabled: false }), method: "PATCH" });
    assert.ok(listRegexRules().filter((x) => x.group === group).every((x) => !x.enabled));
    r = await app.request("/api/regex-groups", { ...json({ group, rename: "Story Regex 5.0" }), method: "PATCH" });
    assert.equal(r.status, 409, "names stay unique");
    r = await app.request("/api/regex-groups", { ...json({ group, rename: "새 묶음" }), method: "PATCH" });
    assert.equal(listRegexRules().filter((x) => x.group === "새 묶음").length, 2);
    r = await app.request(`/api/regex-groups?group=${encodeURIComponent("새 묶음")}`, { method: "DELETE" });
    assert.equal(((await r.json()) as { data: { deleted: number } }).data.deleted, 2);
    await app.request(`/api/regex-groups?group=${encodeURIComponent("Story Regex 5.0")}`, { method: "DELETE" });
    ffRules = listRegexRules().filter((x) => x.group === "Story Regex 5.0");
    assert.equal(ffRules.length, 0);
  });

  it("copies a preset with the regex groups tied to it, leaving the original alone", async () => {
    const db = getDb();
    const post = (url: string, body?: unknown) =>
      app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const created = (await (await post("/api/presets", { name: "복사 테스트", mode: "rp", blocks: [] })).json()) as { data: { id: string } };
    const srcId = created.data.id;
    importUploadedFile("tie.regex.json", Buffer.from(JSON.stringify([{ scriptName: "가림", findRegex: "/a/g", replaceString: "b", placement: [2] }]), "utf8"));
    await app.request("/api/regex-groups", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ group: "tie", presetId: srcId }) });

    const res = (await (await post(`/api/presets/${srcId}/duplicate`)).json()) as { ok: boolean; data: { id: string; name: string; regexGroups: string[] } };
    assert.equal(res.ok, true);
    assert.equal(res.data.name, "복사 테스트 (복사본)");
    assert.deepEqual(res.data.regexGroups, ["tie (복사본)"]);
    const copy = db.prepare("SELECT * FROM presets WHERE id = ?").get(res.data.id) as Record<string, unknown>;
    assert.equal(copy.is_default, 0);
    const rules = listRegexRules();
    assert.ok(rules.some((r) => r.group === "tie" && r.presetId === srcId), "the original group stays tied to the original");
    assert.ok(rules.some((r) => r.group === "tie (복사본)" && r.presetId === res.data.id && r.name === "가림"));

    const again = (await (await post(`/api/presets/${srcId}/duplicate`)).json()) as { data: { name: string; regexGroups: string[] } };
    assert.equal(again.data.name, "복사 테스트 (복사본 2)");
    assert.deepEqual(again.data.regexGroups, ["tie (복사본 2)"]);
    assert.equal((await post("/api/presets/no-such/duplicate")).status, 404);
  });

  it("keeps 외형 for pictures only, sends it with cards, and lets talk rooms ask for a selfie", async () => {
    const db = getDb();
    const json = (o: unknown, method = "POST") => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(o) });

    // 1. 외형 on characters and personas
    let r = await app.request("/api/characters/char-haneul", json({ appearance: "1girl, short brown hair, green eyes" }, "PATCH"));
    assert.equal(r.status, 200);
    r = await app.request("/api/personas/persona-default", json({ appearance: "1boy, black hair" }, "PATCH"));
    assert.equal(r.status, 200);
    const looks = roomLooks("chat-starter-talk")!;
    assert.equal(looks.charLooks, "1girl, short brown hair, green eyes");
    assert.equal(looks.userLooks, "1boy, black hair");
    const persona = ((await (await app.request("/api/personas")).json()) as { data: Array<{ id: string; appearance: string }> }).data.find(
      (p) => p.id === "persona-default"
    );
    assert.equal(persona?.appearance, "1boy, black hair");

    // 2. Not sent to the chat AI
    const sent = assembleChatPrompt({ chatId: "chat-starter-talk" }).messages.map((m) => m.content).join("\n");
    assert.ok(!sent.includes("green eyes") && !sent.includes("1boy, black hair"));

    // 3. Exported in the card and read back
    const card = buildCharacterCardV2("char-haneul");
    const ext = (card.cardV2.data as { extensions: { spoon_launcher: { appearance?: string } } }).extensions.spoon_launcher;
    assert.equal(ext.appearance, "1girl, short brown hair, green eyes");
    const back = importUploadedFile("haneul.png", card.png);
    const row = db.prepare("SELECT appearance FROM characters WHERE id = ?").get(back.id) as { appearance: string };
    assert.equal(row.appearance, "1girl, short brown hair, green eyes");

    // 4. Selfies: talk rooms only; without an image service the reason comes back in words
    r = await app.request("/api/chats/chat-starter-rp/selfie", json({}));
    assert.equal(r.status, 400);
    if (!Object.values(getImageGenPublicConfig().keys).some((k) => k.hasKey)) {
      r = await app.request("/api/chats/chat-starter-talk/selfie", json({ prompt: "잠옷" }));
      assert.equal(r.status, 500);
      assert.match(((await r.json()) as { error: string }).error, /설정/);
    }

    // 5. A sent selfie shows in the room and reaches the AI as a short note
    const msgId = insertIllustrationMessage("chat-starter-talk", "/assets/selfie-test.png", "nanogpt", undefined, "셀카");
    assert.ok(msgId);
    const content = (db.prepare("SELECT s.content FROM messages m JOIN swipes s ON s.id = m.active_swipe_id WHERE m.id = ?").get(msgId) as { content: string }).content;
    assert.equal(content, "![셀카](/assets/selfie-test.png)");
    const prompt = assembleChatPrompt({ chatId: "chat-starter-talk" }).messages.map((m) => m.content).join("\n");
    assert.ok(prompt.includes("(방금 찍은 셀카 사진을 보냈다)"));
    assert.ok(!prompt.includes("selfie-test.png"));
  });

  it("enforces API key security shields: secret log scrubbing, SSRF host-swap block, Base URL key reset, CSRF/Host/tunnel guard, and brute-force lockout", async () => {
    // 1. Secret scrubber redacts URL keys, Bearer tokens, and provider key patterns in server logs
    const leakedMsg = "Gemini failed at https://generativelanguage.googleapis.com/v1?key=AIzaSyTestSecretKey1234567890 with Bearer sk-ant-api03-secretvalue99999";
    const scrubbed = scrubSecretsInText(leakedMsg);
    assert.ok(!scrubbed.includes("AIzaSyTestSecretKey1234567890"));
    assert.ok(!scrubbed.includes("sk-ant-api03-secretvalue99999"));
    pushServerLog("error", "test", leakedMsg);
    assert.ok(!getServerLogs()[0].message.includes("AIzaSyTestSecretKey1234567890"));

    // 2. Create real connection, verify /connections/test rejects host-swap SSRF & PATCH baseUrl wipes key
    const connRes = await app.request("/api/connections", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "보안테스트연결",
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant-test-super-secret-value-123456",
      }),
    });
    assert.equal(connRes.status, 200);
    const connId = ((await connRes.json()) as { data: { id: string } }).data.id;

    // Attempt to test stored key against an attacker host -> MUST be 403!
    const ssrfRes = await app.request("/api/connections/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        connectionId: connId,
        provider: "anthropic",
        baseUrl: "https://evil-attacker.example.com",
      }),
    });
    assert.equal(ssrfRes.status, 403);

    // Changing Base URL host via PATCH without new apiKey MUST wipe stored key!
    const patchUrlRes = await app.request(`/api/connections/${connId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ baseUrl: "https://other-host.example.com" }),
    });
    assert.equal(patchUrlRes.status, 200);
    const patchData = ((await patchUrlRes.json()) as { data: { keyClearedForUrlChange: boolean } }).data;
    assert.equal(patchData.keyClearedForUrlChange, true);

    // 3. Cross-Origin CSRF & DNS Rebinding & unauthenticated tunnel blocks
    const csrfRes = await app.request("/api/settings", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: "https://evil-site.example.com",
      },
      body: JSON.stringify({ fontSize: 16 }),
    });
    assert.equal(csrfRes.status, 403);

    const rebindRes = await app.request("/api/health", {
      headers: { host: "rebind.evil.example.com" },
    });
    assert.equal(rebindRes.status, 403);

    const tunnelRes = await app.request("/api/connections", {
      headers: { "cf-ray": "fake-cloudflare-ray-123" },
    });
    assert.equal(tunnelRes.status, 403);

    // 4. Security status & emergency wipe-keys endpoint
    const secRes = await app.request("/api/security/status");
    assert.equal(secRes.status, 200);
    const secJson = (await secRes.json()) as { data: { encryptionAlgorithm: string; hostOriginGuard: boolean } };
    assert.equal(secJson.data.encryptionAlgorithm, "AES-256-GCM");
    assert.equal(secJson.data.hostOriginGuard, true);

    const wipeRes = await app.request("/api/security/wipe-keys", { method: "POST" });
    assert.equal(wipeRes.status, 200);

    // 5. Login brute-force lockout & SHA-256 session hashing
    resetLoginRateLimitsForTests();
    await app.request("/api/auth/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, username: "admin", password: "correct-password-123" }),
    });

    for (let i = 0; i < 5; i++) {
      const bad = await app.request(
        "/api/auth/login",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "admin", password: "wrong-password" }),
        },
        remoteEnv("203.0.113.55")
      );
      assert.equal(bad.status, 401);
    }
    const locked = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "correct-password-123" }),
      },
      remoteEnv("203.0.113.55")
    );
    assert.equal(locked.status, 429);

    // Clean up auth for test isolation
    const goodLogin = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "correct-password-123" }),
      },
      remoteEnv("203.0.113.99")
    );
    assert.equal(goodLogin.status, 200);
    const setCookieHeader = goodLogin.headers.get("set-cookie") || "";
    const sessionRow = getDb().prepare("SELECT token FROM sessions LIMIT 1").get() as { token: string };
    assert.ok(sessionRow.token.startsWith("sha256:"));

    // Disable auth back cleanly
    await app.request("/api/auth/config", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: setCookieHeader.split(";")[0] },
      body: JSON.stringify({ enabled: false, username: "admin", password: "" }),
    });
  });

  it("locks remote access until a password is set, blocks cross-site requests, and caps login guessing", async () => {
    resetLoginRateLimitsForTests();
    const json = { "content-type": "application/json" };

    // Login is off here. This PC (loopback socket) still works as before.
    assert.equal((await app.request("/api/connections", {}, remoteEnv("127.0.0.1"))).status, 200);

    // Another machine is refused, even when it fakes "Host: 127.0.0.1" (Docker/VPS port exposed without SPOON_PASSWORD).
    const spoofed = await app.request("/api/connections", { headers: { host: "127.0.0.1:7860" } }, remoteEnv("198.51.100.7"));
    assert.equal(spoofed.status, 403);

    // ...and can't claim the instance by setting the password first.
    const claim = await app.request(
      "/api/auth/config",
      { method: "PUT", headers: json, body: JSON.stringify({ enabled: true, username: "evil", password: "attacker-pass-1" }) },
      remoteEnv("198.51.100.7")
    );
    assert.equal(claim.status, 403);
    // Same through a tunnel that reaches the server from loopback.
    const tunnelClaim = await app.request(
      "/api/auth/config",
      {
        method: "PUT",
        headers: { ...json, "cf-connecting-ip": "198.51.100.7" },
        body: JSON.stringify({ enabled: true, username: "evil", password: "attacker-pass-1" }),
      },
      remoteEnv("127.0.0.1")
    );
    assert.equal(tunnelClaim.status, 403);
    assert.equal(getAuthConfig().enabled, false);

    // The remote browser gets told to set a password instead of a broken app.
    const status = (await (await app.request("/api/auth/status", {}, remoteEnv("198.51.100.7"))).json()) as {
      data: { authenticated: boolean; setupRequired: boolean };
    };
    assert.equal(status.data.authenticated, false);
    assert.equal(status.data.setupRequired, true);

    // Other websites and sandboxed card frames can't call the API, not even with GET (e.g. paid translation).
    const crossGet = await app.request("/api/hub/search?q=x&translate=true", { headers: { "sec-fetch-site": "cross-site" } });
    assert.equal(crossGet.status, 403);
    assert.equal((await app.request("/api/connections", { headers: { "sec-fetch-site": "same-origin" } })).status, 200);
    // Card images stay loadable from sandboxed frames.
    assert.notEqual((await app.request("/api/assets/missing.png", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);

    // Passwords shorter than 8 characters are refused.
    const shortPw = await app.request("/api/auth/config", {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ enabled: true, username: "admin", password: "1234" }),
    });
    assert.equal(shortPw.status, 400);

    // Turn login on (from this PC), then a remote device with a session can use the API.
    await app.request("/api/auth/config", {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ enabled: true, username: "admin", password: "correct-password-123" }),
    });
    const login = async (ip: string, password: string, headers: Record<string, string> = {}) =>
      app.request(
        "/api/auth/login",
        { method: "POST", headers: { ...json, ...headers }, body: JSON.stringify({ username: "admin", password }) },
        remoteEnv(ip)
      );
    const remoteLogin = await login("198.51.100.7", "correct-password-123");
    assert.equal(remoteLogin.status, 200);
    const cookie = (remoteLogin.headers.get("set-cookie") || "").split(";")[0];
    assert.equal((await app.request("/api/connections", { headers: { cookie } }, remoteEnv("198.51.100.7"))).status, 200);

    // Faking a new X-Forwarded-For on every try doesn't reset the per-client lockout.
    resetLoginRateLimitsForTests();
    for (let i = 0; i < 5; i++) {
      assert.equal((await login("203.0.113.10", "wrong-password", { "x-forwarded-for": `10.0.0.${i}` })).status, 401);
    }
    assert.equal((await login("203.0.113.10", "correct-password-123", { "x-forwarded-for": "10.0.0.250" })).status, 429);

    // Rotating real addresses runs into the server-wide cap (30 failures / 10 min).
    resetLoginRateLimitsForTests();
    for (let i = 0; i < 30; i++) {
      assert.equal((await login(`192.0.2.${i + 1}`, "wrong-password")).status, 401);
    }
    assert.equal((await login("192.0.2.200", "correct-password-123")).status, 429);

    // Clean up: unlock, then turn login back off.
    resetLoginRateLimitsForTests();
    const ownerLogin = await login("127.0.0.1", "correct-password-123");
    const ownerCookie = (ownerLogin.headers.get("set-cookie") || "").split(";")[0];
    await app.request("/api/auth/config", {
      method: "PUT",
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ enabled: false, username: "admin", password: "" }),
    });
    assert.equal(getAuthConfig().enabled, false);
  });

  it("opens same-Wi-Fi access only with the login lock on, and closes it when the lock is turned off", async () => {
    resetLoginRateLimitsForTests();
    const json = { "content-type": "application/json" };
    const opened: string[] = [];
    let closed = 0;
    initLanAccess({
      fetch: app.fetch,
      getAddresses: () => ["192.168.50.10"],
      listen: ({ hostname }) => {
        opened.push(hostname);
        return { close: () => void closed++ };
      },
    });
    const phone = remoteEnv("192.168.50.77");
    const lanHost = { host: "192.168.50.10:4910" };

    // Login off -> refuse to open, and the Wi-Fi address isn't served.
    const refused = await app.request("/api/network/lan", { method: "PUT", headers: json, body: JSON.stringify({ enabled: true }) });
    assert.equal(refused.status, 400);
    assert.equal(opened.length, 0);
    assert.equal((await app.request("/api/auth/status", { headers: lanHost }, phone)).status, 403);

    // Login on -> opens a listener on the Wi-Fi address.
    const lockRes = await app.request("/api/auth/config", {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ enabled: true, username: "admin", password: "correct-password-123" }),
    });
    const cookie = (lockRes.headers.get("set-cookie") || "").split(";")[0];
    const openRes = await app.request("/api/network/lan", {
      method: "PUT",
      headers: { ...json, cookie },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(openRes.status, 200);
    const lan = ((await openRes.json()) as { data: { active: boolean; addresses: Array<{ url: string; listening: boolean }> } }).data;
    assert.equal(lan.active, true);
    assert.deepEqual(opened, ["192.168.50.10"]);
    assert.deepEqual(
      lan.addresses.filter((a) => a.listening).map((a) => a.url),
      ["http://192.168.50.10:4910"]
    );

    // The phone reaches the app via the Wi-Fi address, but still has to log in.
    assert.equal((await app.request("/api/auth/status", { headers: lanHost }, phone)).status, 200);
    assert.equal((await app.request("/api/connections", { headers: lanHost }, phone)).status, 401);
    const phoneLogin = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { ...json, ...lanHost, origin: "http://192.168.50.10:4910" },
        body: JSON.stringify({ username: "admin", password: "correct-password-123" }),
      },
      phone
    );
    assert.equal(phoneLogin.status, 200);
    const phoneCookie = (phoneLogin.headers.get("set-cookie") || "").split(";")[0];
    assert.equal((await app.request("/api/connections", { headers: { ...lanHost, cookie: phoneCookie } }, phone)).status, 200);

    // Turning the login lock off closes Wi-Fi access too.
    await app.request("/api/auth/config", {
      method: "PUT",
      headers: { ...json, cookie },
      body: JSON.stringify({ enabled: false, username: "admin", password: "" }),
    });
    assert.equal(closed, 1);
    const after = ((await (await app.request("/api/network/lan")).json()) as { data: { enabled: boolean; active: boolean } }).data;
    assert.equal(after.enabled, false);
    assert.equal(after.active, false);
    assert.equal((await app.request("/api/auth/status", { headers: lanHost }, phone)).status, 403);

    resetLanAccessForTests();
  });

  it("deletes only the chosen messages of one chat (선택 삭제)", async () => {
    const json = { "content-type": "application/json" };
    const makeChat = async () => {
      const res = await app.request("/api/chats", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
      });
      return ((await res.json()) as { data: { id: string } }).data.id;
    };
    const addMsg = async (chatId: string, content: string) => {
      const res = await app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ role: "user", content }),
      });
      return ((await res.json()) as { data: { id: string } }).data.id;
    };
    const chatA = await makeChat();
    const chatB = await makeChat();
    const a1 = await addMsg(chatA, "하나");
    const a2 = await addMsg(chatA, "둘");
    const a3 = await addMsg(chatA, "셋");
    const b1 = await addMsg(chatB, "다른 방");

    const res = await app.request(`/api/chats/${chatA}/messages/delete`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ ids: [a1, a3, b1, a1] }),
    });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { data: { deleted: number } }).data.deleted, 2);

    const left = getDb().prepare("SELECT id FROM messages WHERE id IN (?, ?, ?, ?)").all(a1, a2, a3, b1) as Array<{ id: string }>;
    assert.deepEqual(left.map((r) => r.id).sort(), [a2, b1].sort());
    // Their swipes go with them.
    assert.equal((getDb().prepare("SELECT COUNT(*) AS n FROM swipes WHERE message_id IN (?, ?)").get(a1, a3) as { n: number }).n, 0);

    const empty = await app.request(`/api/chats/${chatA}/messages/delete`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ ids: [] }),
    });
    assert.equal(empty.status, 400);
  });

  it("trash: deleted messages and single swipes can be put back, and unused pictures go when a batch is purged", async () => {
    const json = { "content-type": "application/json" };
    const db = getDb();
    const chatId = ((await (await app.request("/api/chats", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    })).json()) as { data: { id: string } }).data.id;
    const addMsg = async (content: string) =>
      ((await (await app.request(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ role: "user", content }),
      })).json()) as { data: { id: string } }).data.id;
    const seqs = () =>
      (db.prepare("SELECT seq FROM messages WHERE chat_id = ? ORDER BY seq").all(chatId) as Array<{ seq: number }>).map((r) => r.seq);
    const trash = async () =>
      ((await (await app.request(`/api/chats/${chatId}/trash`)).json()) as { data: Array<{ id: string; kind: string; count: number }> }).data;

    const before = seqs();
    const m1 = await addMsg("하나");
    await addMsg("둘");
    await addMsg("셋");
    const all = seqs();
    assert.equal(all.length, before.length + 3);

    // "이후 전부 삭제" is one batch, and comes back in its old place.
    assert.equal((await app.request(`/api/messages/${m1}?cascade=true`, { method: "DELETE" })).status, 200);
    assert.deepEqual(seqs(), before);
    let batches = await trash();
    assert.equal(batches.length, 1);
    assert.equal(batches[0]!.count, 3);
    const back = (await (await app.request(`/api/trash/${batches[0]!.id}/restore`, { method: "POST" })).json()) as {
      data: { restored: number; appended: boolean };
    };
    assert.deepEqual(back.data, { chatId, restored: 3, appended: false });
    assert.deepEqual(seqs(), all);
    assert.equal((await trash()).length, 0);

    // A second swipe can go alone; the only one left cannot.
    const first = db.prepare("SELECT active_swipe_id FROM messages WHERE id = ?").get(m1) as { active_swipe_id: string };
    db.prepare("INSERT INTO swipes (id, message_id, content, created_at) VALUES ('sw-extra', ?, '다른 답', ?)").run(m1, new Date().toISOString());
    db.prepare("UPDATE messages SET active_swipe_id = 'sw-extra' WHERE id = ?").run(m1);
    assert.equal((await app.request("/api/swipes/sw-extra", { method: "DELETE" })).status, 200);
    assert.equal((db.prepare("SELECT active_swipe_id FROM messages WHERE id = ?").get(m1) as { active_swipe_id: string }).active_swipe_id, first.active_swipe_id);
    assert.equal((await app.request(`/api/swipes/${first.active_swipe_id}`, { method: "DELETE" })).status, 400);
    batches = await trash();
    assert.equal(batches[0]!.kind, "swipe");
    assert.equal((await app.request(`/api/trash/${batches[0]!.id}/restore`, { method: "POST" })).status, 200);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM swipes WHERE message_id = ?").get(m1) as { n: number }).n, 2);

    // A picture only this message used is removed once the batch leaves the trash; one a persona also uses stays.
    const { saveAssetBuffer } = await import("./services/transfer.js");
    const { config } = await import("./core/config.js");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const fileOf = (url: string) => path.join(config.dataDir, "assets", path.basename(url));
    const lonely = saveAssetBuffer(Buffer.from("only-in-this-message"), "png");
    const shared = saveAssetBuffer(Buffer.from("also-an-avatar"), "png");
    db.prepare("UPDATE personas SET avatar_url = ? WHERE id = (SELECT id FROM personas LIMIT 1)").run(shared);
    const pic = await addMsg(`![그림](${lonely}) ![그림](${shared})`);
    await app.request(`/api/messages/${pic}`, { method: "DELETE" });
    assert.ok(fs.existsSync(fileOf(lonely)), "still restorable while in the trash");
    assert.equal((await app.request(`/api/chats/${chatId}/trash`, { method: "DELETE" })).status, 200);
    assert.ok(!fs.existsSync(fileOf(lonely)));
    assert.ok(fs.existsSync(fileOf(shared)));
    fs.rmSync(fileOf(shared));

    // "번역만 고치기" keeps the original text.
    await app.request(`/api/messages/${m1}`, { method: "PATCH", headers: json, body: JSON.stringify({ translationText: "고친 번역" }) });
    const sw = db.prepare("SELECT content, translation FROM swipes WHERE id = ?").get(first.active_swipe_id) as { content: string; translation: string };
    assert.equal(sw.content, "하나");
    assert.equal((JSON.parse(sw.translation) as { text: string }).text, "고친 번역");
  });

  it("explains a 404 from the AI service in plain words and logs which model failed", async () => {
    const { createServer } = await import("node:http");
    const fake = createServer((_req, res) => {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Resource not found", type: "not_found_error" } }));
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const port = (fake.address() as { port: number }).port;
    const json = { "content-type": "application/json" };
    try {
      const conn = await app.request("/api/connections", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: "가짜 중계", provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "" }),
      });
      const connId = ((await conn.json()) as { data: { id: string } }).data.id;
      const model = await app.request("/api/models", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ connectionId: connId, modelId: "gemini-3.7-flash", displayName: "gemini-3.7-flash", provider: "custom" }),
      });
      const modelConfigId = ((await model.json()) as { data: { id: string } }).data.id;

      const gen = await app.request("/api/generation/stream", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ chatId: "chat-starter-talk", action: "chat", modelConfigId }),
      });
      const sse = await gen.text();
      assert.match(sse, /event: error/);
      assert.match(sse, /gemini-3\.7-flash' 모델을 이 API 서비스에서 찾지 못했어요\(404\)/);

      const logged = getServerLogs().find((l) => l.source === "generation");
      assert.ok(logged, "generation failure should be in the server log");
      assert.match(logged.message, /AI 응답 생성 실패 \(chat, gemini-3\.7-flash\)/);
      assert.match(logged.details ?? "", /보낸 설정: 모델 gemini-3\.7-flash \(custom\) · temperature/);
      assert.match(httpErrorHint(400, "gemini-3.8-flash"), /거절했어요\(400\).*gemini-3\.8-flash/);
    } finally {
      fake.close();
    }
  });

  it("keeps writing a reply after the browser leaves, and lets it come back (attach)", async () => {
    const json = { "content-type": "application/json" };
    const created = await app.request("/api/chats", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    const chatId = ((await created.json()) as { data: { id: string } }).data.id;
    await app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ role: "user", content: "오늘 날씨 좋다" }),
    });
    const countAssistant = () =>
      (getDb().prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND role = 'assistant'").get(chatId) as { n: number }).n;
    const before = countAssistant();
    // Use the free practice engine (it streams slowly enough to leave midway).
    const demo = getDb().prepare("SELECT id FROM model_configs WHERE provider = 'demo' LIMIT 1").get() as { id: string } | undefined;
    await app.request(`/api/chats/${chatId}`, {
      method: "PATCH",
      headers: json,
      body: JSON.stringify({ modelConfigId: demo?.id ?? null }),
    });

    // 1) Start a reply, read a little, then "leave" (close the connection).
    const gen = await app.request("/api/generation/stream", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ chatId, action: "chat" }),
    });
    const reader = gen.body!.getReader();
    let seen = "";
    while (!seen.includes("event: delta")) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    await reader.cancel();
    assert.ok(getRunningJob(chatId), "the reply keeps going after the browser left");

    // 2) Come back: the text so far is replayed, then the rest arrives, ending with "done".
    const back = await app.request("/api/generation/attach", { method: "POST", headers: json, body: JSON.stringify({ chatId }) });
    const sse = await back.text();
    assert.match(sse, /event: start/);
    assert.match(sse, /event: delta/);
    assert.match(sse, /event: done/);
    const replayed = [...sse.matchAll(/event: delta\ndata: (.*)\n/g)].map((m) => (JSON.parse(m[1]) as { text: string }).text).join("");
    assert.equal(countAssistant(), before + 1, "the reply was saved");
    const saved = getDb()
      .prepare(
        "SELECT s.content FROM messages m JOIN swipes s ON s.id = m.active_swipe_id WHERE m.chat_id = ? ORDER BY m.seq DESC LIMIT 1"
      )
      .get(chatId) as { content: string };
    assert.equal(replayed, saved.content, "replay + live text equals the saved reply");

    // 3) Nothing running now, and the result was already shown: idle without an outcome.
    const idle = await (await app.request("/api/generation/attach", { method: "POST", headers: json, body: JSON.stringify({ chatId }) })).text();
    assert.match(idle, /event: idle\ndata: \{"outcome":null\}/);

    // 4) A reply that finishes while nobody watches: unread +1, a "reply_ready" event, and the
    //    next attach reports it once.
    const events: SpoonServerEvent[] = [];
    const unsubscribe = subscribeEvents((e) => events.push(e));
    try {
      const gen2 = await app.request("/api/generation/stream", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ chatId, action: "chat" }),
      });
      await gen2.body!.cancel();
      while (getRunningJob(chatId)) await new Promise((r) => setTimeout(r, 20));
      assert.ok(events.some((e) => e.type === "reply_ready" && e.chatId === chatId));
      const unread = (getDb().prepare("SELECT unread_count FROM chats WHERE id = ?").get(chatId) as { unread_count: number }).unread_count;
      assert.equal(unread, 1);
      const missed = await (await app.request("/api/generation/attach", { method: "POST", headers: json, body: JSON.stringify({ chatId }) })).text();
      assert.match(missed, /event: idle\ndata: \{"outcome":\{"status":"done","action":"chat"/);
      const again = await (await app.request("/api/generation/attach", { method: "POST", headers: json, body: JSON.stringify({ chatId }) })).text();
      assert.match(again, /"outcome":null/);
    } finally {
      unsubscribe();
    }

    // 5) The stop button ends a running reply with "stopped" and saves nothing.
    const countNow = countAssistant();
    const gen3 = await app.request("/api/generation/stream", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ chatId, action: "chat" }),
    });
    const stopRes = await app.request("/api/generation/stop", { method: "POST", headers: json, body: JSON.stringify({ chatId }) });
    assert.equal(((await stopRes.json()) as { data: { stopped: boolean } }).data.stopped, true);
    assert.match(await gen3.text(), /event: stopped/);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(countAssistant(), countNow);
  });

  it("saves the model's reasoning and serves it on request", async () => {
    const { createServer } = await import("node:http");
    const fake = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta: Record<string, unknown>) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
      res.write(chunk({ reasoning_content: "먼저 상황을 " }));
      res.write(chunk({ reasoning_content: "정리해 보자." }));
      res.write(chunk({ content: "안녕!" }));
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const port = (fake.address() as { port: number }).port;
    const json = { "content-type": "application/json" };
    try {
      const conn = await app.request("/api/connections", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: "추론 중계", provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "" }),
      });
      const connId = ((await conn.json()) as { data: { id: string } }).data.id;
      const model = await app.request("/api/models", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ connectionId: connId, modelId: "deepseek-reasoner", displayName: "deepseek-reasoner", provider: "custom" }),
      });
      const modelConfigId = ((await model.json()) as { data: { id: string } }).data.id;

      const sse = await (
        await app.request("/api/generation/stream", {
          method: "POST",
          headers: json,
          body: JSON.stringify({ chatId: "chat-starter-talk", action: "chat", modelConfigId }),
        })
      ).text();
      assert.match(sse, /event: thinking/);
      const done = JSON.parse(/event: done\ndata: (.*)\n/.exec(sse)![1]) as { swipeId: string };

      const detail = (await (await app.request("/api/chats/chat-starter-talk")).json()) as {
        data: { messages: Array<{ swipes: Array<{ id: string; hasReasoning: boolean }> }> };
      };
      const swipe = detail.data.messages.flatMap((m) => m.swipes).find((sw) => sw.id === done.swipeId);
      assert.equal(swipe?.hasReasoning, true);
      const r = (await (await app.request(`/api/swipes/${done.swipeId}/reasoning`)).json()) as { data: { reasoning: string } };
      assert.equal(r.data.reasoning, "먼저 상황을 정리해 보자.");
    } finally {
      fake.close();
    }
  });

  it("opens talk rooms empty unless the character was made for talk", async () => {
    const json = { "content-type": "application/json" };
    const open = async (characterId: string, mode: "rp" | "talk") => {
      const res = await app.request("/api/chats", { method: "POST", headers: json, body: JSON.stringify({ characterId, mode }) });
      const id = ((await res.json()) as { data: { id: string } }).data.id;
      return (getDb().prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?").get(id) as { n: number }).n;
    };
    assert.equal(await open("char-toru", "talk"), 0, "RP opener is not sent into a talk room");
    assert.equal(await open("char-toru", "rp"), 1, "RP rooms still get the opener");
    assert.equal(await open("char-haneul", "talk"), 1, "a talk character keeps its first message");
  });

  it("draws auto illustrations under the reply, reports failures, and keeps pictures out of prompts", async () => {
    const json = { "content-type": "application/json" };
    const created = await app.request("/api/chats", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    const chatId = ((await created.json()) as { data: { id: string } }).data.id;
    const add = async (role: string, content: string) =>
      (
        (await (
          await app.request(`/api/chats/${chatId}/messages`, { method: "POST", headers: json, body: JSON.stringify({ role, content }) })
        ).json()) as { data: { seq: number } }
      ).data.seq;
    const replySeq = await add("assistant", "창밖으로 노을이 번졌다.");
    await add("user", "예쁘다");

    // Off by default: nothing starts.
    assert.equal(maybeStartAutoIllustration(chatId, replySeq, async () => ({ url: "/x.png", provider: "test" }) as never), false);

    await app.request("/api/settings", { method: "PATCH", headers: json, body: JSON.stringify({ autoIllustration: true }) });
    const events: SpoonServerEvent[] = [];
    const unsubscribe = subscribeEvents((e) => events.push(e));
    try {
      assert.equal(
        maybeStartAutoIllustration(chatId, replySeq, async () => ({ url: "/assets/scene.png", provider: "test" }) as never),
        true
      );
      while (getIllustrationStatus(chatId)?.status === "running") await new Promise((r) => setTimeout(r, 10));
      assert.equal(getIllustrationStatus(chatId)?.status, "done");
      assert.ok(events.some((e) => e.type === "illustration_done"));
      const rows = getDb()
        .prepare("SELECT m.seq, s.content FROM messages m JOIN swipes s ON s.id = m.active_swipe_id WHERE m.chat_id = ? ORDER BY m.seq")
        .all(chatId) as Array<{ seq: number; content: string }>;
      const picIdx = rows.findIndex((r) => r.content.includes("/assets/scene.png"));
      assert.equal(rows[picIdx - 1]?.content, "창밖으로 노을이 번졌다.", "picture sits right under its reply");
      assert.equal(rows[picIdx + 1]?.content, "예쁘다", "later messages move down");

      const prompt = assembleChatPrompt({ chatId });
      assert.ok(!prompt.messages.some((m) => typeof m.content === "string" && m.content.includes("/assets/scene.png")));

      maybeStartAutoIllustration(chatId, replySeq, async () => {
        throw new Error("이미지 API 키가 없어요");
      });
      while (getIllustrationStatus(chatId)?.status === "running") await new Promise((r) => setTimeout(r, 10));
      assert.match(getIllustrationStatus(chatId)?.error ?? "", /자동 삽화를 그리지 못했어요: 이미지 API 키가 없어요/);
      assert.ok(events.some((e) => e.type === "illustration_failed" && /이미지 API 키가 없어요/.test(e.error ?? "")));

      // Talk rooms never draw.
      assert.equal(maybeStartAutoIllustration("chat-starter-talk", 1, async () => ({ url: "/y.png", provider: "test" }) as never), false);
      assert.ok(insertIllustrationMessage(chatId, "/assets/end.png", "test"));
    } finally {
      unsubscribe();
      await app.request("/api/settings", { method: "PATCH", headers: json, body: JSON.stringify({ autoIllustration: false }) });
    }
  });

  it("labels which price list a cost estimate uses", () => {
    const entry = (modelId: string, providerId: string, providerName: string, input: number) => ({
      modelId,
      providerId,
      providerName,
      name: modelId,
      input,
      output: input * 5,
    });
    setPriceCatalogForTests([
      entry("anthropic/claude-sonnet-5.5", "openrouter", "OpenRouter", 3.3),
      entry("claude-sonnet-5-5", "anthropic", "Anthropic", 3),
      entry("anthropic/claude-sonnet-4.5", "impossibl", "Impossibl", 9),
      entry("anthropic/claude-sonnet-4.5", "openrouter", "OpenRouter", 3),
    ]);
    const price = (modelId: string, baseUrl?: string) =>
      resolveModelPrice({ provider: "custom", modelId, storedInput: 0, storedOutput: 0, baseUrl });
    assert.equal(price("claude-sonnet-5-5", "https://some-relay.example/v1").label, "Anthropic 공식 가격 기준");
    assert.equal(price("claude-sonnet-5-5", "https://some-relay.example/v1").inputPricePerM, 3);
    assert.equal(price("anthropic/claude-sonnet-5.5", "https://openrouter.ai/api/v1").label, "OpenRouter 판매 가격 기준");
    assert.equal(price("claude-sonnet-5-5-20260101").label, "Anthropic 공식 가격 기준", "dated ids find the plain name");
    assert.equal(price("claude-sonnet-4-5").label, "OpenRouter 판매 가격 기준", "no maker price: OpenRouter before others");
    assert.equal(
      resolveModelPrice({ provider: "custom", modelId: "claude-sonnet-5-5", storedInput: 1, storedOutput: 2 }).label,
      "지정 단가"
    );
  });

  it("hides <!-- notes --> from previews but still sends them to the AI", async () => {
    assert.equal(stripHtmlComments("안녕<!-- 비밀 상태 -->하세요"), "안녕하세요");
    assert.equal(stripHtmlComments("a<!-- 1 -->b<!-- 2\n여러 줄 -->c"), "abc");
    assert.equal(stripHtmlComments("쓰는 중<!-- 아직 안 닫힘"), "쓰는 중");
    const json = { "content-type": "application/json" };
    const created = await app.request("/api/chats", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    const chatId = ((await created.json()) as { data: { id: string } }).data.id;
    await app.request(`/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ role: "user", content: "산책 가자<!-- 호감도: 30 -->" }),
    });
    const row = getDb().prepare("SELECT last_message_preview FROM chats WHERE id = ?").get(chatId) as { last_message_preview: string };
    assert.equal(row.last_message_preview, "산책 가자");
    const prompt = assembleChatPrompt({ chatId });
    assert.ok(prompt.messages.some((m) => typeof m.content === "string" && m.content.includes("<!-- 호감도: 30 -->")));
  });

  it("renames rooms, pins them to the top of the recent list and refuses an empty title", async () => {
    const json = { "content-type": "application/json" };
    const created = await app.request("/api/chats", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
    });
    const chatId = ((await created.json()) as { data: { id: string } }).data.id;
    // An older room so the pin has to beat the last-message order.
    getDb().prepare("UPDATE chats SET last_message_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", chatId);

    const renamed = await app.request(`/api/chats/${chatId}`, {
      method: "PATCH",
      headers: json,
      body: JSON.stringify({ title: "  토오루   2회차 루트 " }),
    });
    assert.equal(renamed.status, 200);
    const empty = await app.request(`/api/chats/${chatId}`, { method: "PATCH", headers: json, body: JSON.stringify({ title: "   " }) });
    assert.equal(empty.status, 400);

    type ListedChat = { id: string; title: string; pinned: boolean };
    const list = async () => ((await (await app.request("/api/chats")).json()) as { data: ListedChat[] }).data;
    let chats = await list();
    assert.equal(chats.find((c) => c.id === chatId)?.title, "토오루 2회차 루트");
    assert.notEqual(chats[0].id, chatId);

    await app.request(`/api/chats/${chatId}`, { method: "PATCH", headers: json, body: JSON.stringify({ pinned: true }) });
    chats = await list();
    assert.equal(chats[0].id, chatId);
    assert.equal(chats[0].pinned, true);

    // Other edits keep the pin; unpinning drops it back into last-message order.
    await app.request(`/api/chats/${chatId}`, { method: "PATCH", headers: json, body: JSON.stringify({ userNote: "메모" }) });
    assert.equal((await list())[0].id, chatId);
    await app.request(`/api/chats/${chatId}`, { method: "PATCH", headers: json, body: JSON.stringify({ pinned: false }) });
    chats = await list();
    assert.notEqual(chats[0].id, chatId);
    assert.equal(chats.find((c) => c.id === chatId)?.pinned, false);
  });

  it("hub tags: Korean names become English tags, and odd tag text is dropped", () => {
    assert.equal(hubTopicForLabel("집사"), "Butler");
    assert.equal(hubTopicForLabel("혐관→연인"), "Enemies to Lovers");
    assert.equal(hubTopicForLabel("모든 시점"), "AnyPOV");
    assert.equal(hubTopicForLabel("academy"), null);
    assert.equal(hubTagLabel("fantasy"), "판타지");
    assert.equal(hubTagLabel("Unknown Tag"), "Unknown Tag");
    assert.deepEqual(cleanHubTopics("Fantasy, fantasy ,Movies & TV,<script>,a&b=c,"), ["Fantasy", "Movies & TV"]);
    assert.equal(cleanHubTopics(Array.from({ length: 15 }, (_, i) => `t${i}`).join(",")).length, 10);
  });

  it("switches a lorebook on for one room only, and branches keep it", async () => {
    const json = { "content-type": "application/json" };
    const lbRes = await app.request("/api/lorebooks", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        name: "방 전용 설정",
        entries: [{ keys: [], content: "ROOM-ONLY-LORE: 산장 뒤편에는 얼어붙은 호수가 있다.", constant: true }],
      }),
    });
    assert.equal(lbRes.status, 200);
    const lorebookId = ((await lbRes.json()) as { data: { id: string } }).data.id;

    const mk = async () => {
      const res = await app.request("/api/chats", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
      });
      return ((await res.json()) as { data: { id: string } }).data.id;
    };
    const roomA = await mk();
    const roomB = await mk();
    const promptText = (chatId: string) =>
      assembleChatPrompt({ chatId })
        .messages.map((m) => m.content)
        .join(" ");
    assert.ok(!promptText(roomA).includes("ROOM-ONLY-LORE"));

    const patched = await app.request(`/api/chats/${roomA}`, {
      method: "PATCH",
      headers: json,
      body: JSON.stringify({ lorebookIds: [lorebookId, lorebookId, "  ", 5] }),
    });
    assert.equal(patched.status, 200);
    type ListedChat = { id: string; lorebookIds: string[] };
    const chats = ((await (await app.request("/api/chats")).json()) as { data: ListedChat[] }).data;
    assert.deepEqual(chats.find((c) => c.id === roomA)?.lorebookIds, [lorebookId]);
    assert.deepEqual(chats.find((c) => c.id === roomB)?.lorebookIds, []);
    assert.ok(promptText(roomA).includes("ROOM-ONLY-LORE"));
    assert.ok(!promptText(roomB).includes("ROOM-ONLY-LORE"));

    const branched = await app.request(`/api/chats/${roomA}/branch`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ upToSeq: 1 }),
    });
    const branchId = ((await branched.json()) as { data: { id: string } }).data.id;
    assert.ok(promptText(branchId).includes("ROOM-ONLY-LORE"));

    await app.request(`/api/chats/${roomA}`, { method: "PATCH", headers: json, body: JSON.stringify({ lorebookIds: [] }) });
    assert.ok(!promptText(roomA).includes("ROOM-ONLY-LORE"));

    // The launcher reads startedAt to spot a server that runs older code.
    const health = (await (await app.request("/api/health")).json()) as { startedAt?: string };
    assert.ok(health.startedAt && Number.isFinite(Date.parse(health.startedAt)));
  });

  it("saves studio consult conversations per card and moves a new card's one when it is saved", async () => {
    const json = { "content-type": "application/json" };
    const msgs = [{ id: "u1", role: "user", content: "점검해 줘" }, { id: "a1", role: "assistant", content: "좋아요" }];
    assert.equal((await app.request("/api/studio/consult-sessions/new", { method: "PUT", headers: json, body: JSON.stringify({ messages: msgs }) })).status, 200);
    const copied = await app.request("/api/studio/consult-sessions/new/copy", { method: "POST", headers: json, body: JSON.stringify({ to: "char:abc-1" }) });
    assert.equal(copied.status, 200);
    const got = (await (await app.request("/api/studio/consult-sessions/char:abc-1")).json()) as { data: { messages: unknown[]; summarizedCount: number } };
    assert.deepEqual(got.data.messages, msgs);
    assert.equal(got.data.summarizedCount, 0);
    await app.request("/api/studio/consult-sessions/char:abc-1", { method: "DELETE" });
    const gone = (await (await app.request("/api/studio/consult-sessions/char:abc-1")).json()) as { data: { messages: unknown[] } };
    assert.deepEqual(gone.data.messages, []);
    assert.equal((await app.request("/api/studio/consult-sessions/bad%20key")).status, 400);
    assert.equal(anthropicMaxTokensFromError("max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-opus-4"), 32000);
    assert.equal(anthropicMaxTokensFromError("prompt is too long"), null);
  });

  it("consult: no output cap, flags cut-off replies, and folds older turns into a cached summary", async () => {
    const { createServer } = await import("node:http");
    const consultBodies: Array<Record<string, unknown>> = [];
    const summaryBodies: Array<Record<string, unknown>> = [];
    const fake = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> };
        const isSummary = body.messages[0].content.includes("상담 기록을 정리하는 비서");
        (isSummary ? summaryBodies : consultBodies).push(body);
        res.writeHead(200, { "content-type": "text/event-stream" });
        const chunk = (obj: Record<string, unknown>) => `data: ${JSON.stringify(obj)}\n\n`;
        if (isSummary) {
          res.write(chunk({ choices: [{ delta: { content: `- 요약${summaryBodies.length}: 작가는 능글맞은 말투를 원함` } }] }));
          res.write(chunk({ choices: [{ delta: {}, finish_reason: "stop" }] }));
        } else {
          res.write(chunk({ choices: [{ delta: { content: "말투 수정안은 이렇게" } }] }));
          res.write(chunk({ choices: [{ delta: {}, finish_reason: "length" }] }));
        }
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const port = (fake.address() as { port: number }).port;
    const json = { "content-type": "application/json" };
    const before = getAppSettings();
    try {
      const conn = await app.request("/api/connections", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: "상담 중계", provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "" }),
      });
      const connId = ((await conn.json()) as { data: { id: string } }).data.id;
      const model = await app.request("/api/models", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ connectionId: connId, modelId: "gpt-5.4", displayName: "gpt-5.4", provider: "custom" }),
      });
      const modelConfigId = ((await model.json()) as { data: { id: string } }).data.id;
      patchAppSettings({ memoryModelConfigId: modelConfigId });

      const turns = (n: number) =>
        Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: `메시지 ${i + 1}` }));
      type Reply = { data: { reply: string; truncated: boolean; memory: { summarizedCount: number; rawCount: number; summaryFailed: boolean } } };
      const ask = async (history: Array<{ role: string; content: string }>, extra: Record<string, unknown> = {}) =>
        (await (
          await app.request("/api/studio/consult", {
            method: "POST",
            headers: json,
            body: JSON.stringify({ modelConfigId, sessionKey: "char:memtest", memoryTurns: 4, message: "더 능글맞게", history, card: { name: "토오루" }, ...extra }),
          })
        ).json()) as Reply;

      // 24 old messages + the new question = 25; the last 4 turns (8 messages) stay word for word.
      const r1 = await ask(turns(24));
      assert.equal(r1.data.truncated, true, "finish_reason length is reported");
      assert.equal(r1.data.memory.summarizedCount, 17);
      assert.equal(r1.data.memory.rawCount, 8);
      assert.equal(summaryBodies.length, 1);
      const sent = consultBodies[0] as { messages: Array<{ role: string; content: string }>; max_tokens?: number };
      assert.equal(sent.max_tokens, undefined, "no output cap of our own");
      assert.equal(sent.messages.length, 1 + 8);
      assert.match(sent.messages[0].content, /<earlier_consult_summary>[\s\S]*요약1/);

      // Two more messages: not a full chunk yet, so the cached summary is reused as is.
      const r2 = await ask(turns(26));
      assert.equal(summaryBodies.length, 1);
      assert.equal(r2.data.memory.summarizedCount, 17);
      assert.equal(r2.data.memory.rawCount, 10);

      // Two more: a full chunk folds into the summary, building on the old one.
      const r3 = await ask(turns(28));
      assert.equal(summaryBodies.length, 2);
      assert.equal(r3.data.memory.summarizedCount, 21);
      const second = summaryBodies[1] as { messages: Array<{ content: string }> };
      assert.match(second.messages[1].content, /<기존_요약>[\s\S]*요약1/);

      // Editing an old message invalidates the cache.
      const edited = turns(28);
      edited[0] = { role: "user", content: "고친 메시지" };
      await ask(edited);
      assert.equal(summaryBodies.length, 3);

      // A cut-off reply continues from where it stopped and comes back whole.
      const cont = await ask(turns(28), { mode: "continue", partial: "앞부분 " , message: "" });
      assert.equal(cont.data.reply, "앞부분 말투 수정안은 이렇게");
      const contBody = consultBodies[consultBodies.length - 1] as { messages: Array<{ role: string; content: string }> };
      assert.equal(contBody.messages[contBody.messages.length - 2].role, "assistant");
      assert.equal(contBody.messages[contBody.messages.length - 2].content, "앞부분 ");

      // The server keeps its own copy of the question and the answer (page closed / restarted meanwhile).
      const post = (extra: Record<string, unknown>) =>
        app.request("/api/studio/consult", {
          method: "POST",
          headers: json,
          body: JSON.stringify({ modelConfigId, sessionKey: "char:savetest", card: { name: "토오루" }, history: [], ...extra }),
        });
      type Saved = { data: { messages: Array<Record<string, unknown>> } };
      const saved = async () => ((await (await app.request("/api/studio/consult-sessions/char:savetest")).json()) as Saved).data.messages;
      await post({ message: "말투 봐 줘", save: { kind: "ask", userId: "u-1", replyId: "a-1" } });
      let kept = await saved();
      assert.deepEqual(
        kept.map((m) => [m.id, m.role, m.content, m.truncated ?? null]),
        [
          ["u-1", "user", "말투 봐 줘", null],
          ["a-1", "assistant", "말투 수정안은 이렇게", true],
        ]
      );
      await post({ mode: "continue", partial: "말투 수정안은 이렇게", save: { kind: "continue", replyId: "a-1" } });
      kept = await saved();
      assert.equal(kept.length, 2);
      assert.equal(kept[1].content, "말투 수정안은 이렇게말투 수정안은 이렇게");
      await post({ message: "말투 봐 줘", save: { kind: "version", replyId: "a-1" } });
      kept = await saved();
      assert.equal((kept[1].versions as unknown[]).length, 2);
      assert.equal(kept[1].versionIndex, 1);
      // A question deleted while waiting stays deleted.
      await post({ message: "지운 질문", save: { kind: "answer", userId: "u-gone", replyId: "a-2" } });
      assert.equal((await saved()).length, 2);
      await app.request("/api/studio/consult-sessions/char:savetest", { method: "DELETE" });
    } finally {
      patchAppSettings({ memoryModelConfigId: before.memoryModelConfigId });
      fake.close();
    }
  });

  it("foreign-language rooms: asks for English, shows a Korean translation, and sends the AI only the original", async () => {
    const { createServer } = await import("node:http");
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    const fake = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> };
        bodies.push(body);
        const isTranslator = body.messages[0].content.includes("into natural, fluent Korean");
        res.writeHead(200, { "content-type": "text/event-stream" });
        const text = isTranslator ? "토오루가 미소 지었다. \"안녕.\"" : 'Toru smiled. "Hello."';
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const port = (fake.address() as { port: number }).port;
    const json = { "content-type": "application/json" };
    try {
      const conn = await app.request("/api/connections", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: "번역 중계", provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "" }),
      });
      const connId = ((await conn.json()) as { data: { id: string } }).data.id;
      const model = await app.request("/api/models", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ connectionId: connId, modelId: "gpt-5.4", displayName: "gpt-5.4", provider: "custom" }),
      });
      const modelConfigId = ((await model.json()) as { data: { id: string } }).data.id;
      const created = await app.request("/api/chats", { method: "POST", headers: json, body: JSON.stringify({ characterId: "char-toru", mode: "rp" }) });
      const chatId = ((await created.json()) as { data: { id: string } }).data.id;
      await app.request(`/api/chats/${chatId}`, { method: "PATCH", headers: json, body: JSON.stringify({ modelConfigId, outputLang: "en" }) });
      await app.request(`/api/chats/${chatId}/messages`, { method: "POST", headers: json, body: JSON.stringify({ role: "user", content: "안녕?" }) });

      const sse = await (
        await app.request("/api/generation/stream", { method: "POST", headers: json, body: JSON.stringify({ chatId, action: "chat", modelConfigId }) })
      ).text();
      assert.match(sse, /event: status/);
      assert.match(sse, /event: done/);
      assert.match(bodies[0].messages.map((m) => m.content).join("\n"), /\[Output language: English\]/);
      assert.match(bodies[1].messages[0].content, /from English into natural, fluent Korean/);

      type Got = { data: { chat: { outputLang: string }; messages: Array<{ id: string; role: string; content: string; swipes: Array<{ translation: { text?: string; from: string } | null }> }> } };
      const load = async () => (await (await app.request(`/api/chats/${chatId}`)).json()) as Got;
      let got = await load();
      assert.equal(got.data.chat.outputLang, "en");
      const reply = got.data.messages[got.data.messages.length - 1];
      assert.equal(reply.content, 'Toru smiled. "Hello."');
      assert.equal(reply.swipes[0].translation?.text, '토오루가 미소 지었다. "안녕."');
      assert.equal(reply.swipes[0].translation?.from, "en");

      // The next turn sends the AI the English original, never the translation.
      await app.request(`/api/chats/${chatId}/messages`, { method: "POST", headers: json, body: JSON.stringify({ role: "user", content: "뭐 해?" }) });
      await (await app.request("/api/generation/stream", { method: "POST", headers: json, body: JSON.stringify({ chatId, action: "chat", modelConfigId }) })).text();
      const third = bodies[2].messages.map((m) => m.content).join("\n");
      assert.match(third, /Toru smiled\./);
      assert.doesNotMatch(third, /토오루가 미소 지었다/);

      // Editing a reply drops its old translation; the translate button makes a new one.
      await app.request(`/api/messages/${reply.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ content: "Toru waved." }) });
      got = await load();
      assert.equal(got.data.messages.find((m) => m.id === reply.id)?.swipes[0].translation, null);
      const tr = await app.request(`/api/messages/${reply.id}/translate`, { method: "POST", headers: json, body: "{}" });
      assert.equal(tr.status, 200);
      got = await load();
      assert.ok(got.data.messages.find((m) => m.id === reply.id)?.swipes[0].translation?.text);

      // Back to Korean: no language rule any more.
      await app.request(`/api/chats/${chatId}`, { method: "PATCH", headers: json, body: JSON.stringify({ outputLang: "" }) });
      const n = bodies.length;
      await (await app.request("/api/generation/stream", { method: "POST", headers: json, body: JSON.stringify({ chatId, action: "chat", modelConfigId }) })).text();
      assert.equal(bodies.length, n + 1, "no translation call in a Korean room");
      assert.doesNotMatch(bodies[n].messages.map((m) => m.content).join("\n"), /Output language/);
    } finally {
      fake.close();
    }
  });

  it("keeps saved NovelAI art styles and sends V5 the structured v4 prompt", async () => {
    const json = { "content-type": "application/json" };
    const style = { id: "s1", name: "수채화", prompt: "watercolor, soft pastel", negativePrompt: "lowres" };
    const put = await app.request("/api/image-gen/config", {
      method: "PUT",
      headers: json,
      body: JSON.stringify({
        config: { novelai: { model: "nai-diffusion-5-curated", styles: [style], activeStyleId: "s1", qualityPrefix: style.prompt } },
      }),
    });
    assert.equal(put.status, 200);
    const saved = ((await put.json()) as { data: { novelai: { model: string; styles: unknown[]; activeStyleId: string | null; steps: number } } })
      .data.novelai;
    assert.equal(saved.model, "nai-diffusion-5-curated");
    assert.deepEqual(saved.styles, [style]);
    assert.equal(saved.activeStyleId, "s1");
    assert.equal(saved.steps, 28, "other NovelAI settings keep their values");

    const base = getImageGenConfig().novelai;
    const v5 = buildNovelaiRequestBody("1girl, rain", { ...base, model: "nai-diffusion-5-full" }, 7) as {
      input: string;
      model: string;
      parameters: Record<string, unknown> & { v4_prompt?: { caption: { base_caption: string } }; v4_negative_prompt?: { caption: { base_caption: string } } };
    };
    assert.equal(v5.model, "nai-diffusion-5-full");
    assert.equal(v5.input, "watercolor, soft pastel, 1girl, rain", "main prompt goes first, the scene after it");
    assert.equal(v5.parameters.v4_prompt?.caption.base_caption, v5.input);
    assert.equal(v5.parameters.v4_negative_prompt?.caption.base_caption, base.negativePrompt);
    const v3 = buildNovelaiRequestBody("1girl", { ...base, model: "nai-diffusion-3" }, 7) as { parameters: Record<string, unknown> };
    assert.equal(v3.parameters.v4_prompt, undefined);
  });

  it("memory: over budget the newest story stays, and nothing falls between summaries and the raw log", () => {
    const card = (id: string, kind: "short" | "long", toSeq: number) => ({
      id,
      kind,
      toSeq,
      createdAt: "2026-01-01T00:00:00.000Z",
      title: id,
      summary: "가".repeat(300),
      pinned: kind === "long",
      archived: false,
      source: "auto" as const,
    });
    const cards = [
      ...[50, 100, 150, 200, 250].map((n) => card(`L${n}`, "long", n)),
      ...[260, 270, 280].map((n) => card(`S${n}`, "short", n)),
    ];
    const pick = pickMemoriesForPrompt(cards, { memoryRecentShortCount: 3, memoryMaxTokens: 1000, memoryLongEnabled: true });
    // Recent scene summaries first, then the newest long one that still fits; prompt order stays oldest first.
    assert.deepEqual(
      pick.cards.map((c) => c.id),
      ["L250", "S260", "S270", "S280"]
    );
    assert.ok(pick.tokens <= 1000);

    const msgs = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1 }));
    // Summaries cover 1-4, the raw log limit is 3: messages 5-10 are in no summary, so all of them go raw.
    assert.equal(rawHistoryStart(msgs, { memoryEnabled: true, rawLimit: 3, lastSummarizedSeq: 4 }), 4);
    assert.equal(rawHistoryStart(msgs, { memoryEnabled: true, rawLimit: 3, lastSummarizedSeq: 10 }), 7);
    // Memory off: no summaries at all, so the limit doesn't apply (the context limit still trims).
    assert.equal(rawHistoryStart(msgs, { memoryEnabled: false, rawLimit: 3, lastSummarizedSeq: 0 }), 0);
  });

  it("memory: the summarizer reads long replies whole, and keeps both ends of a huge one", () => {
    const reply = `첫장면 ${"나".repeat(2500)} 끝장면`;
    const ten = Array.from({ length: 10 }, (_, i) => ({ sender_name: i % 2 ? "토오루" : "유저", content: reply }));
    const text = summaryTranscript(ten);
    assert.equal(text.split("끝장면").length - 1, 10);
    assert.ok(!text.includes(" … "));

    const huge = summaryTranscript([{ sender_name: "토오루", content: `첫장면 ${"다".repeat(20000)} 끝장면` }]);
    assert.ok(huge.includes("첫장면") && huge.includes("끝장면") && huge.includes(" … "));
    assert.ok(huge.length < 7000);
  });

  it("memory: a card written by hand doesn't skip messages, and every message not yet summarized goes raw", async () => {
    const before = getAppSettings();
    patchAppSettings({ memoryRecentRawLogs: 2, memoryIntervalTurns: 40 });
    try {
      const chatRes = await app.request("/api/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
      });
      const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;
      for (let i = 1; i <= 5; i++) {
        await app.request(`/api/chats/${chatId}/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ role: i % 2 === 1 ? "user" : "assistant", content: `손기억 시험 ${i}번` }),
        });
      }
      await app.request(`/api/chats/${chatId}/memories`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "직접 적은 기억", summary: "둘만의 비밀 약속이 있다" }),
      });
      const history = () => assembleChatPrompt({ chatId }).messages.filter((m) => m.role !== "system");

      // Nothing is summarized yet, so all five go raw even though the limit is 2.
      assert.ok(history().length >= 5);

      // The hand-written card covers the latest message number, but it must not count as a summary.
      const sum = await app.request(`/api/chats/${chatId}/memories/summarize`, { method: "POST" });
      assert.equal(sum.status, 200);
      const mems = ((await (await app.request(`/api/chats/${chatId}/memories`)).json()) as {
        data: Array<{ kind: string; source: string; archived: boolean }>;
      }).data;
      assert.equal(mems.filter((m) => m.kind === "short" && m.source === "auto").length, 1);
      assert.equal(mems.filter((m) => m.source === "manual" && !m.archived).length, 1);

      // Summarized now: back to the raw log limit.
      assert.equal(history().length, 2);

      // Memory off in this room: no summaries go, so the whole conversation does.
      await app.request(`/api/chats/${chatId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memoryEnabled: false }),
      });
      assert.ok(history().length >= 5);
    } finally {
      patchAppSettings({ memoryRecentRawLogs: before.memoryRecentRawLogs, memoryIntervalTurns: before.memoryIntervalTurns });
    }
  });

  it("memory: once long summaries fill half the budget, the older half folds into one 앞 이야기", async () => {
    const before = getAppSettings();
    patchAppSettings({ memoryMaxTokens: 400, memoryLongEnabled: true });
    try {
      const chatRes = await app.request("/api/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ characterId: "char-toru", mode: "rp" }),
      });
      const chatId = ((await chatRes.json()) as { data: { id: string } }).data.id;
      const insert = getDb().prepare(
        `INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at)
         VALUES (?, ?, 'long', ?, ?, ?, ?, '[]', 1, 0, 'auto', ?)`
      );
      [
        ["fold-1", 1, 50],
        ["fold-2", 51, 100],
        ["fold-3", 101, 150],
      ].forEach(([id, from, to]) => insert.run(id, chatId, from, to, `줄거리 ${id}`, "라".repeat(300), "2026-01-01T00:00:00.000Z"));

      const saga = await maybeFoldStorySoFar(chatId, "토오루");
      assert.ok(saga);
      assert.equal(saga.fromSeq, 1);
      assert.equal(saga.toSeq, 100);

      const rows = getDb()
        .prepare("SELECT id, archived FROM memories WHERE chat_id = ? AND kind = 'long' ORDER BY to_seq ASC, created_at ASC")
        .all(chatId) as Array<{ id: string; archived: number }>;
      const archived = rows.filter((r) => r.archived).map((r) => r.id).sort();
      assert.deepEqual(archived, ["fold-1", "fold-2"]);
      assert.deepEqual(
        rows.filter((r) => !r.archived).map((r) => r.id),
        [saga.id, "fold-3"]
      );

      // Two long cards left, under half the budget again: nothing more to fold.
      assert.equal(await maybeFoldStorySoFar(chatId, "토오루"), null);
    } finally {
      patchAppSettings({ memoryMaxTokens: before.memoryMaxTokens, memoryLongEnabled: before.memoryLongEnabled });
    }
  });

  it("memory: a fold the content filter refuses keeps the scene summary, and the refusal is named as such", async () => {
    const { createServer } = await import("node:http");
    const systems: string[] = [];
    const caps: Array<number | undefined> = [];
    let alwaysCut = false;
    const refusal = JSON.stringify({
      error: { message: "The response was filtered due to the prompt triggering the content management policy.", code: "content_filter" },
    });
    const fake = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw) as { messages: Array<{ content: string }>; max_tokens?: number };
        const system = body.messages[0].content;
        systems.push(system);
        caps.push(body.max_tokens);
        if (system.includes("여러 단기 장면 요약")) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(refusal);
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const card = JSON.stringify({ title: "둘의 밤", summary: "둘이 밤을 함께 보냈고 사이가 가까워졌다.", keywords: ["밤"] });
        // The first answer runs into the length cap halfway (as thinking models do); the second has room.
        const cut = systems.length === 1 || alwaysCut;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: cut ? "```json\n" + card.slice(0, 40) : card } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: cut ? "length" : "stop" }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const port = (fake.address() as { port: number }).port;
    const json = { "content-type": "application/json" };
    const before = getAppSettings();
    try {
      const conn = await app.request("/api/connections", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: "검열 중계", provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "" }),
      });
      const connId = ((await conn.json()) as { data: { id: string } }).data.id;
      const model = await app.request("/api/models", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ connectionId: connId, modelId: "strict-model", displayName: "strict-model", provider: "custom" }),
      });
      const memoryModelConfigId = ((await model.json()) as { data: { id: string } }).data.id;
      patchAppSettings({ memoryModelConfigId, memoryFoldShortCount: 2, memoryLongEnabled: true });

      const created = await app.request("/api/chats", { method: "POST", headers: json, body: JSON.stringify({ characterId: "char-toru", mode: "rp" }) });
      const chatId = ((await created.json()) as { data: { id: string } }).data.id;
      getDb()
        .prepare(
          `INSERT INTO memories (id, chat_id, kind, from_seq, to_seq, title, summary, keywords, pinned, archived, source, created_at)
           VALUES ('filter-old', ?, 'short', 0, 0, '첫 만남', '둘이 처음 만났다.', '[]', 0, 0, 'auto', ?)`
        )
        .run(chatId, "2026-01-01T00:00:00.000Z");
      for (const [role, content] of [
        ["user", "오늘은 같이 있자."],
        ["assistant", "토오루가 고개를 끄덕였다."],
      ]) {
        await app.request(`/api/chats/${chatId}/messages`, { method: "POST", headers: json, body: JSON.stringify({ role, content }) });
      }

      const card = await forceSummarizeNow(chatId);
      assert.equal(card?.title, "둘의 밤", "the scene summary is kept even though the fold was refused");
      assert.equal(card?.summary, "둘이 밤을 함께 보냈고 사이가 가까워졌다.", "a reply cut off by the length cap is asked again");
      assert.equal(systems.length, 3, "cut-off summary, its retry, then the refused fold");
      assert.deepEqual(caps.slice(0, 2), [4096, undefined], "room to spare first, then no cap of our own");
      assert.ok(systems[0].includes(SUMMARY_TONE_RULE), "scene summaries tell the plain story of explicit scenes");
      assert.ok(systems[2].includes(SUMMARY_TONE_RULE), "so do folds");
      const ledger = getDb().prepare("SELECT purpose FROM ledger WHERE chat_id = ?").all(chatId) as Array<{ purpose: string }>;
      assert.deepEqual(ledger.map((r) => r.purpose), ["memory", "memory"], "both summary calls are paid for, so both are in the ledger");
      const active = getDb()
        .prepare("SELECT kind FROM memories WHERE chat_id = ? AND archived = 0")
        .all(chatId) as Array<{ kind: string }>;
      assert.deepEqual(active.map((r) => r.kind), ["short", "short"], "both scene summaries wait for the next fold");
      const logged = getServerLogs().find((l) => l.source === "memory" && l.message.includes("장기 줄거리 정리 실패"));
      assert.ok(logged, "the refused fold is in the server log");
      assert.match(logged.message, /내용 검열/);

      // Cut off twice: nothing half-written is saved; the messages wait, sent as they are, for the next summary.
      alwaysCut = true;
      for (const content of ["내일도 같이 있자.", "토오루가 웃었다."]) {
        await app.request(`/api/chats/${chatId}/messages`, { method: "POST", headers: json, body: JSON.stringify({ role: "user", content }) });
      }
      await assert.rejects(forceSummarizeNow(chatId), /끊겨서 이번 요약은 저장하지 않았어요/);
      const shortsNow = getDb().prepare("SELECT COUNT(*) AS n FROM memories WHERE chat_id = ? AND kind = 'short'").get(chatId) as { n: number };
      assert.equal(shortsNow.n, 2, "no card from a cut-off reply");

      // Reading a reply: a cut-off one is not a card; a complete one is kept whole.
      const cutReply = '```json\n{"title": "월요일 아침", "summary": "지각할 뻔한 아침, 쇼우가 \\"괜찮아\\"라며 안아';
      assert.equal(readSummaryReply(cutReply, "쇼우"), null);
      assert.equal(readSummaryReply('```json\n{"title":"밤","summary":"끝.","keywords":["a"]}\n```', "쇼우")?.summary, "끝.");
      const strayQuote = readSummaryReply('{"title": "아침", "summary": "쇼우가 "괜찮아"라며 안았다.", "keywords": ["아침"]}', "쇼우");
      assert.equal(strayQuote?.title, "아침");
      assert.equal(strayQuote?.summary, '쇼우가 "괜찮아"라며 안았다.');
      const long = "쇼우가 웃었다. ".repeat(200).trim();
      assert.equal(readSummaryReply(long, "쇼우")?.summary, long, "a plain-text reply is kept whole, not clipped");
      assert.equal(readSummaryReply(long, "쇼우", true), null, "unless the service says it was cut off");

      assert.match(httpErrorHint(400, "strict-model", refusal), /내용 검열.*strict-model/);
      assert.doesNotMatch(httpErrorHint(400, "strict-model", '{"error":{"message":"Unsupported parameter: top_p"}}'), /내용 검열/);
    } finally {
      patchAppSettings({
        memoryModelConfigId: before.memoryModelConfigId,
        memoryFoldShortCount: before.memoryFoldShortCount,
        memoryLongEnabled: before.memoryLongEnabled,
      });
      fake.close();
    }
  });

  it("reasoning level: each service gets it in its own shape, models without one are skipped, and a refusal turns it off", async () => {
    // Which models take a level, judged from the model id.
    const styles: Array<[string, string]> = [
      ["claude-opus-4-8", "claude-adaptive"],
      ["claude-fable-5", "claude-adaptive"],
      ["claude-opus-4-6", "claude-adaptive-sampling"],
      ["claude-opus-4-5-20251101", "claude-budget"],
      ["claude-sonnet-4-20250514", "claude-budget"],
      ["claude-3-7-sonnet-latest", "claude-budget"],
      ["claude-3-5-sonnet-20241022", "none"],
      ["anthropic/claude-sonnet-4.5", "claude-budget"],
      ["gemini-2.5-flash", "gemini-budget"],
      ["gemini-3.8-flash", "gemini-level"],
      ["google/gemini-3-pro-preview", "gemini-level"],
      ["gemini-2.0-flash", "none"],
      ["gpt-5.4", "openai-effort"],
      ["gpt-5-chat-latest", "none"],
      ["o3-mini", "openai-effort"],
      ["gpt-4o", "none"],
      ["deepseek-chat", "none"],
    ];
    for (const [id, style] of styles) assert.equal(reasoningStyle(id), style, id);
    assert.equal(canSetReasoning("anthropic", "gemini-3.8-flash"), false, "a service's own API only speaks for its own models");
    assert.equal(canSetReasoning("openrouter", "anthropic/claude-sonnet-4.5"), true);
    assert.equal(canSetReasoning("demo", "claude-opus-4-8"), false);
    assert.equal(canSetReasoning("custom", "deepseek-chat"), false);
    assert.equal(canSetReasoning("gemini", "gemini-2.5-pro"), true);

    const { createServer } = await import("node:http");
    const seen: Array<{ path: string; body: Record<string, any> }> = [];
    let relayMode: "refuse-effort" | "refuse-all" = "refuse-effort";
    const fake = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (req.method !== "POST") {
          // Model listing when a connection is added.
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ data: [], models: [] }));
          return;
        }
        const body = JSON.parse(raw) as Record<string, any>;
        const path = req.url ?? "";
        seen.push({ path, body });
        const refused = relayMode === "refuse-all" || (body.reasoning_effort && relayMode === "refuse-effort");
        if (path.endsWith("/chat/completions") && refused) {
          res.writeHead(400, { "content-type": "application/json" });
          const message =
            relayMode === "refuse-all"
              ? "Unsupported value: 'temperature' is not supported with reasoning models"
              : "Unrecognized request argument supplied: reasoning_effort";
          res.end(JSON.stringify({ error: { message } }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        if (path.endsWith("/messages")) {
          res.write(`data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "응." } })}\n\n`);
          res.end(`data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } })}\n\n`);
        } else if (path.includes(":streamGenerateContent")) {
          res.end(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "네." }] } }] })}\n\n`);
        } else {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "좋아." } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
          res.end("data: [DONE]\n\n");
        }
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const port = (fake.address() as { port: number }).port;
    const json = { "content-type": "application/json" };
    const before = getAppSettings();
    const addModel = async (provider: string, baseUrl: string, modelId: string) => {
      const conn = await app.request("/api/connections", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ name: `추론 ${provider}`, provider, baseUrl, apiKey: "test-key" }),
      });
      const connId = ((await conn.json()) as { data: { id: string } }).data.id;
      const model = await app.request("/api/models", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ connectionId: connId, modelId, displayName: modelId, provider }),
      });
      return ((await model.json()) as { data: { id: string } }).data.id;
    };
    const ask = (modelConfigId: string, reasoningLevel: ReasoningLevel) =>
      streamCompletion({
        model: resolveModelConfig(modelConfigId),
        messages: [
          { role: "system", content: "짧게 답하세요." },
          { role: "user", content: "안녕?" },
        ],
        temperature: 0.8,
        topP: 0.9,
        maxTokens: 1000,
        reasoningLevel,
      });
    try {
      resetReasoningRefusalsForTests();
      const root = `http://127.0.0.1:${port}`;

      // Claude: adaptive thinking + effort on 4.6 and later (and no temperature from 4.7), a token budget before that.
      const opus48 = await addModel("anthropic", root, "claude-opus-4-8");
      const opus46 = await addModel("anthropic", root, "claude-opus-4-6");
      const sonnet45 = await addModel("anthropic", root, "claude-sonnet-4-5-20250929");
      seen.length = 0;
      assert.equal((await ask(opus48, "high")).content, "응.");
      await ask(opus46, "low");
      await ask(sonnet45, "high");
      await ask(opus48, "auto");
      const [a48, a46, a45, a48auto] = seen.map((s) => s.body);
      assert.deepEqual(a48.thinking, { type: "adaptive", display: "summarized" });
      assert.deepEqual(a48.output_config, { effort: "high" });
      assert.equal(a48.temperature, undefined, "Claude 4.7 and later refuse temperature");
      assert.equal(a48.max_tokens, 1000);
      assert.deepEqual(a46.thinking, { type: "adaptive" });
      assert.deepEqual(a46.output_config, { effort: "low" });
      assert.equal(a46.temperature, 0.8, "Claude 4.6 still takes temperature");
      assert.deepEqual(a45.thinking, { type: "enabled", budget_tokens: 16384 });
      assert.equal(a45.max_tokens, 1000 + 16384, "the thinking budget doesn't eat the reply's room");
      assert.equal(a45.temperature, undefined, "thinking with a budget needs the default temperature");
      assert.equal(a48auto.thinking, undefined, "'기본' sends nothing");
      assert.equal(a48auto.temperature, undefined, "and still no temperature for Claude 4.7 and later");

      // Gemini: a thinking budget on 2.5, a thinking level from 3.
      const g25 = await addModel("gemini", root, "gemini-2.5-flash");
      const g38 = await addModel("gemini", root, "gemini-3.8-flash");
      const g20 = await addModel("gemini", root, "gemini-2.0-flash");
      seen.length = 0;
      assert.equal((await ask(g25, "low")).content, "네.");
      await ask(g38, "medium");
      await ask(g20, "high");
      const [b25, b38, b20] = seen.map((s) => s.body.generationConfig);
      assert.deepEqual(b25.thinkingConfig, { thinkingBudget: 1024, includeThoughts: true });
      assert.equal(b25.maxOutputTokens, 1000 + 1024);
      assert.deepEqual(b38.thinkingConfig, { thinkingLevel: "medium", includeThoughts: true });
      assert.equal(b38.maxOutputTokens, 1000);
      assert.equal(b20.thinkingConfig, undefined, "a model with no reasoning control gets none");

      // OpenRouter takes one reasoning object; a model with no control gets nothing.
      const orGpt = await addModel("openrouter", `${root}/v1`, "openai/gpt-5.4");
      const relayChat = await addModel("custom", `${root}/v1`, "deepseek-chat");
      seen.length = 0;
      await ask(orGpt, "medium");
      await ask(relayChat, "high");
      assert.deepEqual(seen[0].body.reasoning, { effort: "medium" });
      assert.equal(seen[0].body.reasoning_effort, undefined);
      assert.equal(seen[1].body.reasoning_effort, undefined);
      assert.equal(seen[1].body.reasoning, undefined);

      // A chat turn sends the level from the settings; a relay that refuses it gets the request again
      // without it, and from then on that model is sent none.
      const relayGpt = await addModel("custom", `${root}/v1`, "gpt-5.4");
      patchAppSettings({ reasoningLevel: "high" });
      const created = await app.request("/api/chats", { method: "POST", headers: json, body: JSON.stringify({ characterId: "char-toru", mode: "rp" }) });
      const chatId = ((await created.json()) as { data: { id: string } }).data.id;
      const turn = async (content: string) => {
        await app.request(`/api/chats/${chatId}/messages`, { method: "POST", headers: json, body: JSON.stringify({ role: "user", content }) });
        const gen = await app.request("/api/generation/stream", {
          method: "POST",
          headers: json,
          body: JSON.stringify({ chatId, action: "chat", modelConfigId: relayGpt }),
        });
        return gen.text();
      };
      seen.length = 0;
      const first = await turn("안녕?");
      assert.doesNotMatch(first, /event: error/);
      assert.deepEqual(
        seen.map((s) => s.body.reasoning_effort),
        ["high", undefined],
        "refused with the level, then sent again without it"
      );
      const warned = getServerLogs().find((l) => l.source === "generation" && l.message.includes("추론 수준 설정을 받지 않아서"));
      assert.ok(warned, "the refusal is in the server log");
      assert.match(warned.message, /gpt-5\.4/);
      seen.length = 0;
      await turn("또 안녕?");
      assert.deepEqual(seen.map((s) => s.body.reasoning_effort), [undefined], "remembered: one request, no level");

      // A refusal that the request without the level doesn't fix is not about the level: it stays on.
      resetReasoningRefusalsForTests();
      relayMode = "refuse-all";
      seen.length = 0;
      await assert.rejects(ask(relayGpt, "low"), /temperature/);
      await assert.rejects(ask(relayGpt, "low"), /temperature/);
      assert.deepEqual(seen.map((s) => s.body.reasoning_effort), ["low", undefined, "low", undefined]);
    } finally {
      patchAppSettings({ reasoningLevel: before.reasoningLevel });
      resetReasoningRefusalsForTests();
      fake.close();
    }
  });
});
