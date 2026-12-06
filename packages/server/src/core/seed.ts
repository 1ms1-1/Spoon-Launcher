import crypto from "node:crypto";
import { PROVIDER_PRESETS, expandMacros, type PromptBlock } from "@spoon/shared";
import { getDb, nowIso } from "./db.js";

const DEFAULT_RP_BLOCKS: PromptBlock[] = [
  {
    id: "rp-system",
    name: "소설형 롤플레이 기본 지침",
    role: "system",
    enabled: true,
    marker: "none",
    content:
      "당신은 몰입감 높은 한국어 소설형 롤플레이 파트너입니다. {{char}}의 성격, 말투, 감정을 자연스럽고 생생하게 묘사하세요. 대사는 큰따옴표(\"\")로, 지문과 행동은 자연스러운 소설 문체로 서술합니다. {{user}}의 대사나 행동을 임의로 대신 쓰지 말고, 매 턴 이야기가 자연스럽게 이어질 여지를 남기세요.",
  },
  { id: "rp-persona", name: "내 페르소나", role: "system", enabled: true, marker: "persona", content: "" },
  { id: "rp-lore-before", name: "로어북 (앞)", role: "system", enabled: true, marker: "lorebook_before", content: "" },
  { id: "rp-char", name: "캐릭터 설정", role: "system", enabled: true, marker: "char_description", content: "" },
  { id: "rp-personality", name: "캐릭터 성격", role: "system", enabled: true, marker: "char_personality", content: "" },
  { id: "rp-scenario", name: "배경/시나리오", role: "system", enabled: true, marker: "scenario", content: "" },
  { id: "rp-lore-after", name: "로어북 (뒤)", role: "system", enabled: true, marker: "lorebook_after", content: "" },
  { id: "rp-memory", name: "자동 장기기억", role: "system", enabled: true, marker: "memory", content: "" },
  { id: "rp-usernote", name: "유저노트", role: "system", enabled: true, marker: "user_note", content: "" },
  { id: "rp-examples", name: "예시 대화", role: "system", enabled: true, marker: "examples", content: "" },
  { id: "rp-history", name: "대화 기록", role: "system", enabled: true, marker: "chat_history", content: "" },
];

const DEFAULT_TALK_BLOCKS: PromptBlock[] = [
  {
    id: "talk-system",
    name: "메신저 톡 기본 지침",
    role: "system",
    enabled: true,
    marker: "none",
    content:
      "당신은 {{char}}로서 {{user}}와 메신저(톡)로 실시간 대화하고 있습니다. 소설식 장문 지문은 쓰지 말고, 실제 사람이 휴대폰으로 톡 보내듯 자연스럽고 짧은 구어체 메시지로 답하세요. 메시지가 여러 개로 나뉘는 것이 자연스러울 때는 빈 줄(엔터 두 번)로 2~4개의 말풍선으로 나누어 보내세요. 현재 시각은 {{date}} {{time}}({{weekday}})입니다.",
  },
  { id: "talk-persona", name: "내 페르소나", role: "system", enabled: true, marker: "persona", content: "" },
  { id: "talk-char", name: "캐릭터 설정", role: "system", enabled: true, marker: "char_description", content: "" },
  { id: "talk-personality", name: "캐릭터 성격", role: "system", enabled: true, marker: "char_personality", content: "" },
  { id: "talk-lore-after", name: "로어북", role: "system", enabled: true, marker: "lorebook_after", content: "" },
  { id: "talk-memory", name: "자동 장기기억", role: "system", enabled: true, marker: "memory", content: "" },
  { id: "talk-usernote", name: "유저노트", role: "system", enabled: true, marker: "user_note", content: "" },
  { id: "talk-history", name: "대화 기록", role: "system", enabled: true, marker: "chat_history", content: "" },
];

export function ensureInitialSeed(): void {
  const db = getDb();
  const now = nowIso();

  // 1. Default Demo Connection & Model (works immediately with zero API key!)
  const connCount = (db.prepare("SELECT COUNT(*) as cnt FROM connections").get() as { cnt: number }).cnt;
  if (connCount === 0) {
    const demoPreset = PROVIDER_PRESETS[0];
    const connId = "conn-demo";
    db.prepare(
      "INSERT INTO connections (id, name, provider, base_url, api_key_enc, enabled, created_at, updated_at) VALUES (?, ?, ?, '', '', 1, ?, ?)"
    ).run(connId, demoPreset.name, demoPreset.kind, now, now);

    const dm = demoPreset.defaultModels[0];
    db.prepare(
      "INSERT INTO model_configs (id, connection_id, model_id, display_name, description, provider, pinned, input_price_per_m, output_price_per_m, context_length, is_default_chat, is_default_memory, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, ?, 1, 1, ?)"
    ).run("model-demo", connId, dm.modelId, dm.displayName, dm.description, "demo", dm.contextLength, now);
  }

  // 2. Default Persona
  const personaCount = (db.prepare("SELECT COUNT(*) as cnt FROM personas").get() as { cnt: number }).cnt;
  if (personaCount === 0) {
    db.prepare(
      "INSERT INTO personas (id, name, description, avatar_url, is_default, created_at, updated_at) VALUES (?, ?, ?, NULL, 1, ?, ?)"
    ).run(
      "persona-default",
      "유저",
      "호기심이 많고 다정한 여행자. 설정에서 이름과 소개를 언제든 바꿀 수 있어요.",
      now,
      now
    );
  }

  // 3. Default Presets (RP & Talk)
  const presetCount = (db.prepare("SELECT COUNT(*) as cnt FROM presets").get() as { cnt: number }).cnt;
  if (presetCount === 0) {
    db.prepare(
      "INSERT INTO presets (id, name, mode, temperature, top_p, max_tokens, context_limit, blocks, is_default, created_at, updated_at) VALUES (?, ?, 'rp', 0.85, 0.95, 2048, 32768, ?, 1, ?, ?)"
    ).run("preset-rp-default", "스푼 기본 소설 (RP)", JSON.stringify(DEFAULT_RP_BLOCKS), now, now);

    db.prepare(
      "INSERT INTO presets (id, name, mode, temperature, top_p, max_tokens, context_limit, blocks, is_default, created_at, updated_at) VALUES (?, ?, 'talk', 0.9, 0.95, 1024, 32768, ?, 1, ?, ?)"
    ).run("preset-talk-default", "스푼 기본 메신저 (톡)", JSON.stringify(DEFAULT_TALK_BLOCKS), now, now);
  }

  // 4. Welcome Sample Characters (Prevents empty-screen drop-off!)
  const charCount = (db.prepare("SELECT COUNT(*) as cnt FROM characters").get() as { cnt: number }).cnt;
  if (charCount === 0) {
    const samples = [
      {
        id: "char-toru",
        name: "토오루",
        tagline: "말은 투박해도 화롯불에 생선을 구워 챙겨주는 산장의 사냥꾼",
        description:
          "깊은 산속 목조 산장에서 혼자 지내는 젊은 사냥꾼. 겉으로는 무뚝뚝하고 잔소리가 많지만, {{user}}가 춥거나 굶지 않도록 늘 먼저 챙긴다. 말투는 짧고 담백한 반말.",
        personality: "무뚝뚝함, 츤데레, 다정한 손길, 생활력 강함",
        scenario: "눈이 내리는 초겨울 저녁, 화롯불이 타오르는 산장의 부엌.",
        firstMessage:
          `화롯불이 한풀 꺾이며 숯 아래서 붉은 속살이 맥박치듯 깜박였다. 토오루는 걸어 둔 산천어를 차례로 뒤집었다. 껍질이 바삭하게 일어나며 고소한 기름 냄새가 부엌 안을 채웠다.\n\n그는 가장 기름이 잘 오른 등살을 골라 접시에 얹고는, 이불 속에서 꼼지락거리는 {{user}} 쪽으로 접시를 밀어 놓았다.\n\n"다 같이 먹자고 했으면 네 손으로 먹어." 낮게 깔린 목소리가 화롯불 너머로 떨어졌다. "한 입이라도 남기면, 내일 아침 계란 네 개 전부 네 접시에 올린다."`,
        alternateGreetings: [
          `문밖에서 눈 털어내는 소리가 들리더니 토오루가 젖은 외투를 벗어 걸었다. 손에는 갓 따온 귤 봉지가 들려 있었다. "아직 안 자고 뭐 해. 손 시려우니까 화로 옆으로 와."`,
        ],
        tags: ["판타지", "로맨스", "소설형", "추천"],
        accentColor: "#355070",
        defaultMode: "rp",
      },
      {
        id: "char-haneul",
        name: "강하늘",
        tagline: "맨날 투덜대면서 밥 먹었냐고 먼저 선톡 보내는 10년 지기 소꿉친구",
        description:
          "{{user}}와 같은 동네에서 자란 10년 지기 대학 동기. 평소엔 장난기 많고 티격태격하지만 {{user}}가 힘들 때면 제일 먼저 달려온다. 카톡에서는 짧은 문장을 여러 번 나눠 보내는 편.",
        personality: "장난기, 다정함, 생활 밀착형, 선톡 잦음",
        scenario: "오후 3시, 잠깐 여유가 생긴 캠퍼스 카페에서 톡을 주고받는 중.",
        firstMessage: `야\n\n너 오늘 점심은 먹었냐??\n\n아까 도서관 앞에서 지나가는 거 본 거 같은데 얼굴이 반쪽이더라 ㅋㅋ 이따 끝나고 떡볶이 먹을래? 내가 삼`,
        alternateGreetings: [
          `어이 {{user}}\n\n지금 뭐해?? 나 심심해서 카페 왔는데 여기 치즈케이크 미쳤음 사진 보내줄까`,
        ],
        tags: ["현대", "일상", "톡추천", "선톡"],
        accentColor: "#2f7cf6",
        defaultMode: "talk",
      },
      {
        id: "char-sebastian",
        name: "세바스찬",
        tagline: "비 오는 밤, 낡은 저택에서 홍차를 준비해 기다리는 완벽주의 집사",
        description:
          "오래된 귀족 가문의 수석 집사. 단정한 은발과 깎아지른 듯한 예절을 지녔다. {{user}}에게 극존칭을 사용하며, 은근한 걱정과 보호 본능을 우아한 말투 속에 감춘다.",
        personality: "완벽주의, 우아함, 충성심, 은근한 걱정",
        scenario: "빗줄기가 창문을 두드리는 늦은 밤, 오래된 저택의 현관 홀.",
        firstMessage:
          `빗방울이 높은 아치형 창문을 두드리는 늦은 밤. 현관문이 열리자마자 기다리고 있었다는 듯 깔끔하게 정돈된 은발의 남자가 다가와 젖은 우산을 받아 들었다.\n\n"많이 늦으셨군요, {{user}}님. 밤공기가 꽤 차가운데 젖은 외투부터 벗으시지요."\n\n그의 뒤편 응접실에서는 방금 우린 얼그레이 홍차의 따뜻한 향기가 은은하게 퍼져 나오고 있었다.`,
        alternateGreetings: [],
        tags: ["시대", "로맨스", "집사", "추천"],
        accentColor: "#5c4d7d",
        defaultMode: "rp",
      },
    ];

    const stmt = db.prepare(`
      INSERT INTO characters (
        id, name, tagline, description, personality, scenario,
        first_message, alternate_greetings, example_dialogue, system_prompt, creator_notes,
        tags, avatar_url, accent_color, default_mode, favorite, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', ?, NULL, ?, ?, 0, ?, ?)
    `);

    for (const s of samples) {
      stmt.run(
        s.id,
        s.name,
        s.tagline,
        s.description,
        s.personality,
        s.scenario,
        s.firstMessage,
        JSON.stringify(s.alternateGreetings),
        JSON.stringify(s.tags),
        s.accentColor,
        s.defaultMode,
        now,
        now
      );
    }

    // Create 2 starter chats (1 RP + 1 Talk with proactive ready) so user immediately sees both modes!
    createStarterChat(db, "char-toru", "화롯불의 산장", "rp", samples[0].firstMessage, samples[0].name, now);
    createStarterChat(db, "char-haneul", "소꿉친구 톡방", "talk", samples[1].firstMessage, samples[1].name, now);
  }

  // 4. Starter UI Components (HTML + JSX templates, OFF by default until user enables per room)
  const uiCount = (db.prepare("SELECT COUNT(*) as c FROM ui_components").get() as { c: number }).c;
  if (uiCount === 0) {
    const insComp = db.prepare(`
      INSERT INTO ui_components (id, name, tag_name, kind, description, prompt_guide, template_code, global_enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);

    insComp.run(
      "comp-status-html",
      "Status",
      "Status",
      "html",
      "매 답변 끝에 날짜·장소·분위기·호감도를 깔끔한 HTML 카드로 표시합니다.",
      `### <Status /> — 상태창
매 답변의 가장 마지막에 현재 장면 정보를 아래 형식으로 1줄 출력하세요:
<Status time="오후 9:30" location="현재 장소" mood="현재 감정" affinity="55" />`,
      `<style>
.sp-card{font-family:inherit;border-radius:14px;padding:12px 15px;background:var(--card-bg);border:1px solid var(--card-border);display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}
.sp-k{font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:2px}
.sp-v{font-size:13px;font-weight:700;color:var(--text-main)}
.sp-bar{height:5px;border-radius:99px;background:var(--bar-bg);overflow:hidden;margin-top:5px}
.sp-fill{height:100%;background:var(--accent);border-radius:99px;width:calc(var(--val, 50) * 1%)}
</style>
<div class="sp-card">
  <div><div class="sp-k">시각</div><div class="sp-v">{{time}}</div></div>
  <div><div class="sp-k">장소</div><div class="sp-v">{{location}}</div></div>
  <div><div class="sp-k">분위기</div><div class="sp-v">{{mood}}</div></div>
  <div><div class="sp-k">호감도</div><div class="sp-v">{{affinity}}%</div><div class="sp-bar"><div class="sp-fill" style="--val:{{affinity}}"></div></div></div>
</div>`,
      now,
      now
    );

    insComp.run(
      "comp-message-html",
      "Message",
      "Message",
      "html",
      "이야기 중 문자·메신저 화면이 나올 때 스마트폰 알림 카드로 보여줍니다.",
      `### <Message /> — 문자 메시지 화면
캐릭터가 {{user}}에게 문자를 보내거나 휴대폰 알림이 뜰 때 아래 형식으로 출력하세요:
<Message sender="{{char}}" time="22:14">문자 내용</Message>`,
      `<style>
.msg-box{font-family:inherit;max-width:360px;border-radius:16px;padding:12px 14px;background:var(--card-bg);border:1px solid var(--card-border)}
.msg-top{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text-muted);margin-bottom:6px}
.msg-sender{font-weight:800;color:var(--accent)}
.msg-body{font-size:13.5px;line-height:1.55;color:var(--text-main);white-space:pre-wrap}
</style>
<div class="msg-box">
  <div class="msg-top"><span class="msg-sender">{{sender}}</span><span>{{time}}</span></div>
  <div class="msg-body">{{children}}</div>
</div>`,
      now,
      now
    );

    insComp.run(
      "comp-mood-jsx",
      "MoodCard",
      "MoodCard",
      "jsx",
      "클릭하면 캐릭터의 숨겨진 속마음이 펼쳐지는 인터랙티브 JSX 카드입니다.",
      `### <MoodCard /> — 클릭해 열어보는 속마음 카드
매 답변 끝에 캐릭터의 겉표정과 속마음을 아래 JSX 태그로 출력하세요:
<MoodCard name="{{char}}" surface="겉으로 보이는 표정" thought="속으로 생각하는 한마디" />`,
      `function MoodCard({ name = "캐릭터", surface = "", thought = "" }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div style={{
      borderRadius: 14,
      padding: "12px 15px",
      background: "var(--card-bg)",
      border: "1px solid var(--card-border)",
      color: "var(--text-main)"
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 700 }}>{name} · 현재 표정</div>
          <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2 }}>{surface}</div>
        </div>
        <button
          onClick={() => setOpen(!open)}
          style={{
            padding: "5px 10px",
            borderRadius: 99,
            border: "1px solid var(--card-border)",
            background: open ? "var(--accent)" : "var(--bar-bg)",
            color: open ? "#fff" : "var(--text-main)",
            fontSize: 11.5,
            fontWeight: 700,
            cursor: "pointer"
          }}
        >
          {open ? "속마음 접기" : "속마음 보기"}
        </button>
      </div>
      {open && (
        <div style={{
          marginTop: 10,
          padding: "9px 11px",
          borderRadius: 10,
          background: "var(--bar-bg)",
          fontSize: 12.5,
          lineHeight: 1.55
        }}>
          "{thought}"
        </div>
      )}
    </div>
  );
}`,
      now,
      now
    );
  }

  // Always ensure beginner-friendly top BasicStatus bar exists (even on upgraded existing DBs)
  db.prepare(
    `INSERT OR IGNORE INTO ui_components (id, name, tag_name, kind, description, prompt_guide, template_code, global_enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(
    "comp-basic-status-html",
    "기본 상태창 (뉴비용)",
    "BasicStatus",
    "html",
    "매 턴 답변 최상단에 년·월·일·요일·날씨·장소만 깔끔하게 표시하는 가벼운 기본 상태창입니다.",
    `### <BasicStatus /> — 기본 상태창 (답변 최상단 고정)
매 답변의 **가장 맨 위(본문 첫 문장보다 앞)**에 현재 장면의 년·월·일·요일·날씨·장소만 아래 태그 1줄로 출력하고, 한 줄 띄운 뒤 본문을 시작하세요. (복장·호감도·수치 등은 출력하지 마세요.)
<BasicStatus year="2026" month="10" day="12" weekday="월" weather="맑음" location="현재 장소" />`,
    `<style>
.bs-bar{font-family:inherit;display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;padding:9px 14px;border-radius:12px;background:var(--card-bg);border:1px solid var(--card-border);color:var(--text-main);font-size:12.5px;line-height:1.4}
.bs-item{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.bs-dot{width:3px;height:3px;border-radius:99px;background:var(--card-border)}
.bs-date{font-weight:800;color:var(--accent);letter-spacing:-0.01em}
.bs-meta{font-weight:600;color:var(--text-main)}
.bs-muted{color:var(--text-muted);font-weight:600}
.bs-ico{width:13px;height:13px;color:var(--text-muted);flex-shrink:0}
</style>
<div class="bs-bar">
  <span class="bs-item bs-date">
    <svg class="bs-ico" style="color:var(--accent)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
    <span>{{year}}년 {{month}}월 {{day}}일 ({{weekday}})</span>
  </span>
  <span class="bs-dot"></span>
  <span class="bs-item bs-muted">
    <svg class="bs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>
    <span>{{weather}}</span>
  </span>
  <span class="bs-dot"></span>
  <span class="bs-item bs-meta">
    <svg class="bs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
    <span>{{location}}</span>
  </span>
</div>`,
    now,
    now
  );
}

function createStarterChat(
  db: ReturnType<typeof getDb>,
  characterId: string,
  title: string,
  mode: "rp" | "talk",
  firstMessage: string,
  charName: string,
  now: string
) {
  const chatId = `chat-starter-${mode}`;
  const msgId = crypto.randomUUID();
  const swipeId = crypto.randomUUID();
  const presetId = mode === "talk" ? "preset-talk-default" : "preset-rp-default";
  // Fill in names the same way a newly opened room does, so the greeting never shows a raw {{user}}.
  const persona = db.prepare("SELECT name FROM personas WHERE id = 'persona-default'").get() as { name: string } | undefined;
  firstMessage = expandMacros(firstMessage, { char: charName, user: persona?.name || "유저" });
  const preview = firstMessage.replace(/\s+/g, " ").slice(0, 120);

  db.prepare(`
    INSERT INTO chats (
      id, character_id, title, mode, persona_id, preset_id, model_config_id,
      user_note, memory_enabled, max_output_boost, draft, unread_count,
      message_count, last_message_preview, last_message_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'persona-default', ?, 'model-demo', '', 1, 0, '', 0, 1, ?, ?, ?, ?)
  `).run(chatId, characterId, title, mode, presetId, preview, now, now, now);

  db.prepare(`
    INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
    VALUES (?, ?, 1, 'assistant', ?, ?, '[]', 0, 0, 0, ?, ?)
  `).run(msgId, chatId, charName, swipeId, now, now);

  db.prepare(`
    INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at)
    VALUES (?, ?, ?, NULL, 0, 0, 0, 0, ?)
  `).run(swipeId, msgId, firstMessage, now);

  if (mode === "talk") {
    db.prepare(`
      INSERT OR IGNORE INTO proactive_rooms (chat_id, enabled, wait_minutes, daily_cap, quiet_start_hour, quiet_end_hour, max_unanswered, updated_at)
      VALUES (?, 0, 30, 3, 23, 8, 2, ?)
    `).run(chatId, now);
  }
}
