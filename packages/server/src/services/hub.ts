import type { CuratedSite, HubCard } from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";
import { recordLedger } from "./memory.js";
import { resolveModelConfig, streamCompletion } from "./providers.js";
import { importCharacterJson, importUploadedFile, type ImportResult } from "./transfer.js";

export const CURATED_SITES: CuratedSite[] = [
  {
    id: "risurealm",
    name: "RisuRealm (리스렐름)",
    url: "https://realm.risuai.net",
    badge: "한국어 최다",
    tip: "한국어 봇카드가 가장 많아요. PNG/CHARX를 받은 뒤 스푼 창에 끌어다 놓으세요!",
    supportsInAppSearch: true,
  },
  {
    id: "chub",
    name: "Character Hub (Chub)",
    url: "https://chub.ai",
    badge: "세계 최대",
    tip: "앱 안에서 바로 검색하고 한국어 자동 번역 후 원클릭으로 담을 수 있어요!",
    supportsInAppSearch: true,
  },
  {
    id: "charactertavern",
    name: "Character Tavern",
    url: "https://character-tavern.com",
    badge: "고퀄리티 RPG",
    tip: "세계관이 탄탄한 장문 롤플 카드가 많아요. PNG 카드를 바로 불러올 수 있어요.",
    supportsInAppSearch: false,
  },
  {
    id: "wyvern",
    name: "Wyvern AI",
    url: "https://app.wyvern.chat",
    badge: "신규 인기",
    tip: "모던한 카드와 내장 로어북이 잘 정리된 사이트예요.",
    supportsInAppSearch: false,
  },
  {
    id: "jannyai",
    name: "Janny AI",
    url: "https://jannyai.com",
    badge: "장르 다양",
    tip: "캐릭터 상세 페이지에서 PNG/JSON을 저장한 뒤 스푼에 드래그해 보세요.",
    supportsInAppSearch: false,
  },
  {
    id: "aicharactercards",
    name: "AICharacterCards.com",
    url: "https://aicharactercards.com",
    badge: "입문 추천",
    tip: "깔끔한 태그 탐색과 빠른 PNG 다운로드가 쉬워 입문자에게 좋아요.",
    supportsInAppSearch: false,
  },
  {
    id: "botbooru",
    name: "BotBooru",
    url: "https://botbooru.com",
    badge: "태그 탐색",
    tip: "세밀한 태그 조합으로 취향에 맞는 봇카드를 찾기 좋아요.",
    supportsInAppSearch: false,
  },
  {
    id: "datacat",
    name: "DataCat",
    url: "https://datacat.org",
    badge: "아카이브",
    tip: "다양한 커뮤니티 봇카드 아카이브를 한곳에서 둘러볼 수 있어요.",
    supportsInAppSearch: false,
  },
  {
    id: "webring",
    name: "Chatbots Webring",
    url: "https://chatbots.neocities.org",
    badge: "제작자 웹링",
    tip: "전 세계 개인 봇카드 제작자 블로그와 사이트를 이어주는 웹링 허브예요.",
    supportsInAppSearch: false,
  },
];

/** Sort orders the hub search offers; the values are Character Hub's own sort names. */
export const HUB_SORTS = ["download_count", "trending_downloads", "created_at", "star_count"] as const;
export type HubSort = (typeof HUB_SORTS)[number];
export const HUB_PAGE_SIZE = 24;

export async function searchHubCards(
  query: string,
  source: "all" | "chub" | "risurealm" = "all",
  filter: { topics?: string[]; excludeTopics?: string[]; page?: number; sort?: HubSort } = {}
): Promise<{
  cards: HubCard[];
  warnings: string[];
  page: number;
  hasMore: boolean;
  total: number | null;
}> {
  const cards: HubCard[] = [];
  const warnings: string[] = [];
  const page = Math.min(500, Math.max(1, Math.floor(filter.page ?? 1)));
  const sort: HubSort = filter.sort && HUB_SORTS.includes(filter.sort) ? filter.sort : "download_count";
  let hasMore = false;
  let total: number | null = null;

  if (source === "all" || source === "chub") {
    try {
      // Tags ask for cards that have all of them; excluded tags hide cards that have any.
      const topics = (filter.topics ?? []).join(",");
      const exclude = (filter.excludeTopics ?? []).join(",");
      const url =
        `https://gateway.chub.ai/search?search=${encodeURIComponent(query)}&first=${HUB_PAGE_SIZE}&page=${page}` +
        `&sort=${sort}&nsfw=false&chub=true` +
        (topics ? `&topics=${encodeURIComponent(topics)}` : "") +
        (exclude ? `&excludetopics=${encodeURIComponent(exclude)}` : "");
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "SpoonLauncher/0.1" },
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: { nodes?: Array<Record<string, unknown>>; count?: number } };
        const nodes = json.data?.nodes ?? [];
        // A full page means there may be more. The total count is only trusted when it reaches past this page.
        hasMore = nodes.length >= HUB_PAGE_SIZE;
        const count = Number(json.data?.count ?? 0);
        if (count > (page - 1) * HUB_PAGE_SIZE + nodes.length) total = count;
        else if (!hasMore) total = (page - 1) * HUB_PAGE_SIZE + nodes.length;
        for (const n of nodes) {
          const fullPath = String(n.fullPath || n.id || "");
          cards.push({
            id: `chub:${fullPath}`,
            source: "Character Hub",
            sourceUrl: `https://chub.ai/characters/${fullPath}`,
            downloadUrl: `https://gateway.chub.ai/api/characters/${fullPath}?full=true`,
            name: String(n.name || "Untitled"),
            tagline: String(n.tagline || "").slice(0, 180),
            description: String(n.description || n.tagline || "").slice(0, 320),
            tags: Array.isArray(n.topics) ? n.topics.map(String).slice(0, 5) : [],
            avatarUrl: n.avatar_url ? String(n.avatar_url) : null,
            author: String(fullPath.split("/")[0] || "creator"),
            downloads: Number(n.n_chats || n.starCount || 0),
          });
        }
      } else {
        warnings.push(`Character Hub API 응답 (${res.status})`);
      }
    } catch {
      warnings.push("Character Hub 검색 연결이 지연되고 있어요.");
    }
  }

  return { cards, warnings, page, hasMore, total };
}

export async function importFromHubCard(params: {
  downloadUrl: string;
  source: string;
  autoTranslate?: boolean;
}): Promise<ImportResult> {
  const res = await fetch(params.downloadUrl, {
    headers: { accept: "application/json,image/png,*/*", "user-agent": "SpoonLauncher/0.1" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`외부 사이트에서 카드를 받지 못했습니다 (HTTP ${res.status}). 사이트에서 PNG 파일을 직접 받아 끌어다 놓아주세요.`);
  }

  const ct = res.headers.get("content-type") || "";
  let imported: ImportResult;

  if (ct.includes("image/png") || params.downloadUrl.toLowerCase().endsWith(".png")) {
    const buf = Buffer.from(await res.arrayBuffer());
    imported = importUploadedFile("hub-card.png", buf);
  } else {
    const json = (await res.json()) as Record<string, unknown>;
    // Chub full character JSON wraps card inside node.definition
    const node = (json.node as Record<string, unknown> | undefined) ?? json;
    const def = (node.definition as Record<string, unknown> | undefined) ?? node;
    const avatarUrl = typeof node.avatar_url === "string" ? node.avatar_url : null;
    imported = importCharacterJson(
      {
        name: def.name ?? node.name,
        description: def.description ?? def.personality ?? "",
        personality: def.personality ?? "",
        scenario: def.scenario ?? "",
        first_mes: def.first_message ?? def.first_mes ?? "",
        mes_example: def.example_dialogs ?? def.mes_example ?? "",
        system_prompt: def.system_prompt ?? "",
        creator_notes: node.tagline ?? "",
        tags: Array.isArray(node.topics) ? node.topics : [],
      },
      avatarUrl
    );
  }

  if (params.autoTranslate && imported.kind === "character") {
    await translateCharacterCard(imported.id).catch(() => {});
  }
  return imported;
}

export async function translateCharacterCard(characterId: string): Promise<{
  translatedName: string;
  translatedTagline: string;
  translatedDescription: string;
  translatedFirstMessage: string;
}> {
  const db = getDb();
  const c = db.prepare("SELECT * FROM characters WHERE id = ?").get(characterId) as Record<string, unknown> | undefined;
  if (!c) throw new Error("캐릭터를 찾을 수 없습니다.");

  const model = resolveModelConfig(null, true);
  const payload = {
    name: String(c.name || ""),
    tagline: String(c.tagline || ""),
    description: String(c.description || "").slice(0, 3500),
    firstMessage: String(c.first_message || "").slice(0, 2000),
  };

  let resultObj = {
    translatedName: payload.name,
    translatedTagline: payload.tagline,
    translatedDescription: payload.description,
    translatedFirstMessage: payload.firstMessage,
  };

  if (model.provider !== "demo") {
    const res = await streamCompletion({
      model,
      messages: [
        {
          role: "system",
          content:
            'Translate this AI roleplay character card naturally into Korean while preserving {{char}} and {{user}} macros and formatting. Reply ONLY with valid JSON: {"translatedName":"...","translatedTagline":"...","translatedDescription":"...","translatedFirstMessage":"..."}',
        },
        { role: "user", content: JSON.stringify(payload) },
      ],
      temperature: 0.2,
      maxTokens: 2500,
    });
    recordLedger({
      purpose: "translate",
      modelName: res.modelName,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      reasoningTokens: res.reasoningTokens,
      costUsd: res.costUsd,
    });
    const m = res.content.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const parsed = JSON.parse(m[0]);
        resultObj = {
          translatedName: String(parsed.translatedName || payload.name),
          translatedTagline: String(parsed.translatedTagline || payload.tagline),
          translatedDescription: String(parsed.translatedDescription || payload.description),
          translatedFirstMessage: String(parsed.translatedFirstMessage || payload.firstMessage),
        };
      } catch {
        // fallback below
      }
    }
  } else {
    // Free fallback translator using MyMemory/Google public translate if available, else keep labeled
    const [tTag, tDesc, tFirst] = await Promise.all([
      quickTranslateKo(payload.tagline),
      quickTranslateKo(payload.description.slice(0, 1200)),
      quickTranslateKo(payload.firstMessage.slice(0, 1200)),
    ]);
    resultObj = {
      translatedName: payload.name,
      translatedTagline: tTag,
      translatedDescription: tDesc,
      translatedFirstMessage: tFirst,
    };
  }

  db.prepare(
    `UPDATE characters
     SET translated_name = ?, translated_tagline = ?, translated_description = ?, translated_first_message = ?, use_translation = 1, updated_at = ?
     WHERE id = ?`
  ).run(
    resultObj.translatedName,
    resultObj.translatedTagline,
    resultObj.translatedDescription,
    resultObj.translatedFirstMessage,
    nowIso(),
    characterId
  );

  return resultObj;
}

export async function quickTranslateKo(text: string): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return "";
  // Skip if already mostly Korean
  const koCount = (trimmed.match(/[가-힣]/g) ?? []).length;
  if (koCount > trimmed.length * 0.25) return trimmed;
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ko&dt=t&q=${encodeURIComponent(trimmed.slice(0, 1400))}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return trimmed;
    const data = (await res.json()) as unknown[];
    if (Array.isArray(data[0])) {
      return (data[0] as Array<[string]>).map((seg) => seg[0]).join("");
    }
  } catch {
    // keep original on network failure
  }
  return trimmed;
}
