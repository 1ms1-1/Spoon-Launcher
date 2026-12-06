import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { config } from "../core/config.js";
import { getDb, nowIso } from "../core/db.js";
import { stripHtmlComments, type PromptBlock } from "@spoon/shared";
import { importRegexScripts, regexScriptsIn } from "./regex.js";

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// CRC32 table for pure-JS PNG tEXt chunk encoding (zero native dependencies)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function saveAssetBuffer(buf: Buffer, ext: string): string {
  const assetsDir = path.join(config.dataDir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });
  const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 20);
  const cleanExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "png";
  const fileName = `${hash}.${cleanExt}`;
  const fullPath = path.join(assetsDir, fileName);
  if (!fs.existsSync(fullPath)) fs.writeFileSync(fullPath, buf);
  return `/api/assets/${fileName}`;
}

export function extractCardJsonFromPng(buf: Buffer): Record<string, unknown> | null {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  let offset = 8;
  let v2Json: Record<string, unknown> | null = null;
  let v3Json: Record<string, unknown> | null = null;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buf.length) break;

    if (type === "tEXt") {
      const chunk = buf.subarray(dataStart, dataEnd);
      const sep = chunk.indexOf(0);
      if (sep > 0) {
        const key = chunk.subarray(0, sep).toString("latin1").toLowerCase();
        const val = chunk.subarray(sep + 1).toString("latin1");
        if (key === "ccv3" || key === "chara") {
          try {
            const parsed = JSON.parse(Buffer.from(val, "base64").toString("utf8"));
            if (key === "ccv3") v3Json = parsed;
            else v2Json = parsed;
          } catch {
            // ignore bad chunk
          }
        }
      }
    } else if (type === "iTXt") {
      const chunk = buf.subarray(dataStart, dataEnd);
      const sep = chunk.indexOf(0);
      if (sep > 0) {
        const key = chunk.subarray(0, sep).toString("latin1").toLowerCase();
        if (key === "ccv3" || key === "chara") {
          // iTXt: keyword\0 compFlag(1) compMethod(1) langTag\0 transKey\0 text
          const compFlag = chunk[sep + 1];
          let pos = sep + 3;
          const langEnd = chunk.indexOf(0, pos);
          if (langEnd >= 0) pos = langEnd + 1;
          const transEnd = chunk.indexOf(0, pos);
          if (transEnd >= 0) pos = transEnd + 1;
          if (compFlag === 0) {
            try {
              const val = chunk.subarray(pos).toString("utf8");
              const parsed = JSON.parse(Buffer.from(val, "base64").toString("utf8"));
              if (key === "ccv3") v3Json = parsed;
              else v2Json = parsed;
            } catch {
              // ignore
            }
          }
        }
      }
    }
    offset = dataEnd + 4;
  }
  return v3Json ?? v2Json;
}

export function embedCardJsonIntoPng(pngBuf: Buffer, cardV2: Record<string, unknown>, cardV3?: Record<string, unknown>): Buffer {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) {
    pngBuf = makePlaceholderPng();
  }
  const chunks: Buffer[] = [PNG_SIG];
  let offset = 8;
  let inserted = false;

  const makeTextChunk = (key: string, obj: Record<string, unknown>) => {
    const b64 = Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
    const payload = Buffer.concat([Buffer.from(key, "latin1"), Buffer.from([0]), Buffer.from(b64, "latin1")]);
    const typeBuf = Buffer.from("tEXt", "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(payload.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, payload])), 0);
    return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
  };

  while (offset + 12 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString("ascii");
    const end = offset + 12 + length;
    if (end > pngBuf.length) break;

    if (type === "IEND" && !inserted) {
      chunks.push(makeTextChunk("chara", cardV2));
      if (cardV3) chunks.push(makeTextChunk("ccv3", cardV3));
      inserted = true;
    }
    // Strip old chara/ccv3 chunks
    let skip = false;
    if (type === "tEXt") {
      const payload = pngBuf.subarray(offset + 8, offset + 8 + length);
      const sep = payload.indexOf(0);
      const key = sep > 0 ? payload.subarray(0, sep).toString("latin1").toLowerCase() : "";
      if (key === "chara" || key === "ccv3") skip = true;
    }
    if (!skip) chunks.push(pngBuf.subarray(offset, end));
    offset = end;
  }
  return Buffer.concat(chunks);
}

/** Minimal valid 1x1 PNG placeholder when character has no custom avatar. */
function makePlaceholderPng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
}

export interface ImportResult {
  kind: "character" | "chat" | "lorebook" | "preset" | "persona" | "backup" | "regex";
  id: string;
  name: string;
  details: string;
}

export function importUploadedFile(
  fileName: string,
  buffer: Buffer,
  options?: { characterId?: string; replaceCharacterId?: string }
): ImportResult {
  const lower = fileName.toLowerCase();

  // 1. PNG character card
  if (lower.endsWith(".png") || (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIG))) {
    const cardJson = extractCardJsonFromPng(buffer);
    if (!cardJson) throw new Error("PNG 파일에서 캐릭터 카드 정보(chara/ccv3)를 찾지 못했습니다.");
    const avatarUrl = saveAssetBuffer(buffer, "png");
    return importCharacterJson(cardJson, avatarUrl, options?.replaceCharacterId);
  }

  // 2. CHARX or ZIP backup
  if (lower.endsWith(".charx") || lower.endsWith(".zip")) {
    const files = unzipSync(new Uint8Array(buffer));
    if (files["spoon-backup.json"]) {
      return restoreFullBackup(files);
    }
    if (files["card.json"]) {
      const cardJson = JSON.parse(strFromU8(files["card.json"]));
      let avatarUrl: string | null = null;
      const imgEntry = Object.keys(files).find((k) => /\.(png|jpg|jpeg|webp)$/i.test(k));
      if (imgEntry) {
        const ext = imgEntry.split(".").pop() || "png";
        avatarUrl = saveAssetBuffer(Buffer.from(files[imgEntry]), ext);
      }
      return importCharacterJson(cardJson, avatarUrl, options?.replaceCharacterId);
    }
    throw new Error("지원하는 CHARX 또는 스푼 백업 ZIP 형식이 아닙니다.");
  }

  const text = buffer.toString("utf8").trim();

  // 3. JSONL chat log (SillyTavern-style) — only when .jsonl or when full-file JSON.parse fails
  const looksSingleJson = (() => {
    if (lower.endsWith(".jsonl")) return false;
    try {
      JSON.parse(text);
      return true;
    } catch {
      return false;
    }
  })();

  if (!looksSingleJson && text.includes("\n") && text.startsWith("{")) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().startsWith("{"));
    if (lines.length >= 2) {
      return importChatJsonl(lines, options?.characterId);
    }
  }

  // 4. JSON (Character V1/V2/V3, WorldInfo, ST Preset, Marinara export)
  const parsed = JSON.parse(text) as Record<string, unknown>;

  // Regex scripts (a list, or { regexScripts }): one file becomes one group of rules.
  const scripts = regexScriptsIn(parsed);
  if (scripts) {
    const r = importRegexScripts(scripts, fileName);
    return {
      kind: "regex",
      id: r.group,
      name: r.group,
      details:
        `정규식 ${r.added}개를 한 묶음으로 ${r.replaced ? "새로 바꿔 " : ""}가져왔어요` +
        (r.skipped > 0 ? ` (읽을 수 없는 ${r.skipped}개 제외)` : ""),
    };
  }

  if (parsed.type === "marinara_character" && parsed.data) {
    return importCharacterJson(parsed.data as Record<string, unknown>, null, options?.replaceCharacterId);
  }
  if (parsed.type === "marinara_persona" && parsed.data) {
    const d = parsed.data as Record<string, unknown>;
    return importPersonaJson(d);
  }
  if (parsed.type === "marinara_lorebook" && parsed.data) {
    return importLorebookJson(parsed.data as Record<string, unknown>, fileName);
  }
  if (parsed.type === "marinara_preset" && parsed.data) {
    return importPresetJson(parsed.data as Record<string, unknown>, fileName);
  }

  // ST WorldInfo (entries object or array)
  if (parsed.entries && (typeof parsed.entries === "object" || Array.isArray(parsed.entries))) {
    return importLorebookJson(parsed, fileName);
  }

  // ST Chat Completion Preset
  if (Array.isArray(parsed.prompts) || Array.isArray(parsed.prompt_order)) {
    return importPresetJson(parsed, fileName);
  }

  // Persona JSON
  if (parsed.name && parsed.description && !parsed.first_mes && !parsed.data && lower.includes("persona")) {
    return importPersonaJson(parsed);
  }

  // Character Card V1/V2/V3
  if (parsed.spec === "chara_card_v2" || parsed.spec === "chara_card_v3" || parsed.data || parsed.name) {
    return importCharacterJson(parsed, null, options?.replaceCharacterId);
  }

  throw new Error("알 수 없는 파일 형식입니다. 캐릭터 카드(PNG/JSON/CHARX), 채팅(JSONL), 로어북, 프리셋을 올려주세요.");
}

export function importCharacterJson(
  raw: Record<string, unknown>,
  avatarUrl: string | null,
  replaceCharacterId?: string
): ImportResult {
  const db = getDb();
  const now = nowIso();
  const data = (raw.data && typeof raw.data === "object" ? raw.data : raw) as Record<string, unknown>;

  const name = String(data.name || raw.name || "이름 없는 캐릭터").slice(0, 120);
  const description = String(data.description || "");
  const personality = String(data.personality || "");
  const scenario = String(data.scenario || "");
  const firstMessage = String(data.first_mes || data.firstMessage || "");
  const alternateGreetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.map(String)
    : [];
  const exampleDialogue = String(data.mes_example || data.exampleDialogue || "");
  const systemPrompt = String(data.system_prompt || data.systemPrompt || "");
  const creatorNotes = String(data.creator_notes || data.creatorNotes || "");
  const tags = Array.isArray(data.tags) ? data.tags.map(String).slice(0, 12) : [];
  const tagline = String(data.tagline || creatorNotes.split(/\r?\n/)[0] || description.split(/\r?\n/)[0] || "").slice(0, 140);

  // Check if updating an existing character (explicit replaceCharacterId OR active character with same name)
  const existingRow = replaceCharacterId
    ? (db.prepare("SELECT id, avatar_url FROM characters WHERE id = ?").get(replaceCharacterId) as
        | { id: string; avatar_url: string | null }
        | undefined)
    : (db
        .prepare("SELECT id, avatar_url FROM characters WHERE archived = 0 AND LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1")
        .get(name) as { id: string; avatar_url: string | null } | undefined);

  const isUpdate = Boolean(existingRow);
  const id = existingRow ? existingRow.id : crypto.randomUUID();
  const palette = ["#355070", "#5c4d7d", "#2f7cf6", "#1f6f78", "#9d4edd", "#c8553d"];
  const accentColor = palette[Math.floor(Math.random() * palette.length)];

  if (existingRow) {
    db.prepare(`
      UPDATE characters SET
        name = ?, tagline = ?, description = ?, personality = ?, scenario = ?,
        first_message = ?, alternate_greetings = ?, example_dialogue = ?, system_prompt = ?, creator_notes = ?,
        tags = ?, avatar_url = ?, raw_card_json = ?, archived = 0, updated_at = ?
      WHERE id = ?
    `).run(
      name,
      tagline,
      description,
      personality,
      scenario,
      firstMessage,
      JSON.stringify(alternateGreetings),
      exampleDialogue,
      systemPrompt,
      creatorNotes,
      JSON.stringify(tags),
      avatarUrl ?? existingRow.avatar_url,
      JSON.stringify(raw),
      now,
      id
    );
  } else {
    db.prepare(`
      INSERT INTO characters (
        id, name, tagline, description, personality, scenario,
        first_message, alternate_greetings, example_dialogue, system_prompt, creator_notes,
        tags, avatar_url, accent_color, default_mode, favorite, raw_card_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rp', 0, ?, ?, ?)
    `).run(
      id,
      name,
      tagline,
      description,
      personality,
      scenario,
      firstMessage,
      JSON.stringify(alternateGreetings),
      exampleDialogue,
      systemPrompt,
      creatorNotes,
      JSON.stringify(tags),
      avatarUrl,
      accentColor,
      JSON.stringify(raw),
      now,
      now
    );
  }

  // Looks for illustrations, kept in this app's own card extension. A card without it keeps what was set here.
  const spoonExt = ((data.extensions as Record<string, unknown> | undefined)?.spoon_launcher ?? {}) as Record<string, unknown>;
  if (typeof spoonExt.appearance === "string" && spoonExt.appearance.trim()) {
    db.prepare("UPDATE characters SET appearance = ? WHERE id = ?").run(spoonExt.appearance.slice(0, 2000), id);
  }

  // Import or replace embedded character_book if present
  let loreCount = 0;
  const book = data.character_book as Record<string, unknown> | undefined;
  if (book && Array.isArray(book.entries) && book.entries.length > 0) {
    if (isUpdate) {
      db.prepare("DELETE FROM lorebooks WHERE character_id = ?").run(id);
    }
    const lbId = crypto.randomUUID();
    db.prepare(
      "INSERT INTO lorebooks (id, name, description, character_id, global_enabled, raw_settings, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)"
    ).run(lbId, String(book.name || `${name} 로어북`), String(book.description || ""), id, JSON.stringify(book), now, now);

    const insertEntry = db.prepare(
      `INSERT INTO lorebook_entries (id, lorebook_id, keys, secondary_keys, content, comment, enabled, constant, position, sort_order, sticky, cooldown, delay, raw_extra)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const e of book.entries as Array<Record<string, unknown>>) {
      insertEntry.run(
        crypto.randomUUID(),
        lbId,
        JSON.stringify(Array.isArray(e.keys) ? e.keys.map(String) : []),
        JSON.stringify(Array.isArray(e.secondary_keys) ? e.secondary_keys.map(String) : []),
        String(e.content || ""),
        String(e.comment || e.name || ""),
        e.enabled === false ? 0 : 1,
        e.constant ? 1 : 0,
        e.position === "before_char" ? "before_char" : "after_char",
        Number(e.insertion_order ?? e.order ?? 100),
        Number(e.sticky ?? 0),
        Number(e.cooldown ?? 0),
        Number(e.delay ?? 0),
        JSON.stringify(e)
      );
      loreCount++;
    }
  }

  return {
    kind: "character",
    id,
    name,
    details: isUpdate
      ? loreCount > 0
        ? `기존 봇카드 교체 완료 · 내장 로어북 ${loreCount}개 갱신 (채팅방·기억 유지)`
        : "기존 봇카드 정보 교체 완료 (채팅방·기억 유지)"
      : loreCount > 0
        ? `캐릭터 + 내장 로어북 ${loreCount}개 등록 완료`
        : "캐릭터 카드 등록 완료",
  };
}

function importPersonaJson(d: Record<string, unknown>): ImportResult {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = nowIso();
  const name = String(d.name || "가져온 페르소나");
  const desc = String(d.description || d.prompt || "");
  const appearance = typeof d.appearance === "string" ? d.appearance.slice(0, 2000) : "";
  db.prepare(
    "INSERT INTO personas (id, name, description, appearance, avatar_url, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)"
  ).run(id, name, desc, appearance, now, now);
  return { kind: "persona", id, name, details: "페르소나 등록 완료" };
}

function importLorebookJson(raw: Record<string, unknown>, fileName: string): ImportResult {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = nowIso();
  const name = String(raw.name || fileName.replace(/\.json$/i, "") || "가져온 로어북");
  db.prepare(
    "INSERT INTO lorebooks (id, name, description, character_id, global_enabled, raw_settings, created_at, updated_at) VALUES (?, ?, ?, NULL, 1, ?, ?, ?)"
  ).run(id, name, String(raw.description || ""), JSON.stringify(raw), now, now);

  const rawEntries = Array.isArray(raw.entries)
    ? (raw.entries as Array<Record<string, unknown>>)
    : Object.values((raw.entries as Record<string, Record<string, unknown>>) || {});

  const insertEntry = db.prepare(
    `INSERT INTO lorebook_entries (id, lorebook_id, keys, secondary_keys, content, comment, enabled, constant, position, sort_order, sticky, cooldown, delay, raw_extra)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let count = 0;
  for (const e of rawEntries) {
    const keys = Array.isArray(e.key)
      ? e.key.map(String)
      : Array.isArray(e.keys)
        ? e.keys.map(String)
        : [];
    const secondary = Array.isArray(e.keysecondary)
      ? e.keysecondary.map(String)
      : Array.isArray(e.secondary_keys)
        ? e.secondary_keys.map(String)
        : [];
    insertEntry.run(
      crypto.randomUUID(),
      id,
      JSON.stringify(keys),
      JSON.stringify(secondary),
      String(e.content || ""),
      String(e.comment || e.name || ""),
      e.disable === true || e.enabled === false ? 0 : 1,
      e.constant ? 1 : 0,
      e.position === 0 || e.position === "before_char" ? "before_char" : "after_char",
      Number(e.order ?? e.insertion_order ?? 100),
      Number(e.sticky ?? 0),
      Number(e.cooldown ?? 0),
      Number(e.delay ?? 0),
      JSON.stringify(e)
    );
    count++;
  }
  return { kind: "lorebook", id, name, details: `로어북 항목 ${count}개 가져오기 완료` };
}

function asBool(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v.toLowerCase() === "true";
  if (typeof v === "number") return v !== 0;
  return fallback;
}

function parseJsonSafe<T>(v: unknown, fallback: T): T {
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  if (v !== undefined && v !== null) return v as T;
  return fallback;
}

/** Slot types in preset files, and the slot each one is here. */
const MARKER_TYPES: Record<string, PromptBlock["marker"]> = {
  persona: "persona",
  character: "char_description",
  world_info_before: "lorebook_before",
  world_info_after: "lorebook_after",
  lorebook: "lorebook_before",
  dialogue_examples: "examples",
  chat_history: "chat_history",
  chat_summary: "memory",
  agent_data: "none",
};

function mapMarkerIdentifier(ident: string, isMarker: boolean): PromptBlock["marker"] {
  const s = ident.toLowerCase();
  if (s === "chardescription" || s === "character") return "char_description";
  if (s === "charpersonality" || s === "personality") return "char_personality";
  if (s === "scenario") return "scenario";
  if (s === "personadescription" || s === "persona") return "persona";
  if (s === "worldinfobefore" || s === "lorebook_before") return "lorebook_before";
  if (s === "worldinfoafter" || s === "lorebook" || s === "lorebook_after") return "lorebook_after";
  if (s === "dialogueexamples" || s === "examples") return "examples";
  if (s === "chat_summary" || s === "summary" || s === "memory") return "memory";
  if (s === "chathistory" || s === "chat_history") return "chat_history";
  if (isMarker && s.includes("lorebook")) return "lorebook_after";
  return "none";
}

function importPresetJson(raw: Record<string, unknown>, fileName: string): ImportResult {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = nowIso();

  // Case A: Marinara Preset v1 ({ preset, sections, groups, choiceBlocks })
  if (raw.preset && Array.isArray(raw.sections)) {
    const presetMeta = raw.preset as Record<string, unknown>;
    const name = String(presetMeta.name || fileName.replace(/(\.marinara)?\.json$/i, "") || "마리나라 프리셋");
    const rawSections = raw.sections as Array<Record<string, unknown>>;
    const sectionOrder = parseJsonSafe<string[]>(presetMeta.sectionOrder, []);

    const byId = new Map(rawSections.map((s) => [String(s.id), s]));
    const orderedSections: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    for (const sid of sectionOrder) {
      const found = byId.get(sid);
      if (found) {
        orderedSections.push(found);
        seen.add(sid);
      }
    }
    for (const s of rawSections) {
      if (!seen.has(String(s.id))) orderedSections.push(s);
    }

    const blocks: PromptBlock[] = orderedSections.map((s, idx) => {
      const isMarker = asBool(s.isMarker, false);
      const ident = String(s.identifier || s.id || `sec-${idx}`);
      // The slot type says what a marker holds; the identifier is only a hint for older files.
      const slotType = String(parseJsonSafe<{ type?: string }>(s.markerConfig, {}).type ?? "");
      const marker = MARKER_TYPES[slotType] ?? mapMarkerIdentifier(ident, isMarker);
      let content = String(s.content || "");
      if (asBool(s.wrapInXml, false) && s.xmlTagName && content.trim()) {
        const tag = String(s.xmlTagName).trim();
        content = `<${tag}>\n${content}\n</${tag}>`;
      }
      const block: PromptBlock = {
        id: ident,
        name: String(s.name || ident),
        role: s.role === "user" || s.role === "assistant" ? s.role : "system",
        content,
        enabled: asBool(s.enabled, true),
        marker,
      };
      // "depth" sections sit inside the chat history, N messages up from the newest.
      if (s.injectionPosition === "depth" && marker === "none") {
        block.depth = Math.max(0, Math.min(9999, Math.round(Number(s.injectionDepth) || 0)));
      }
      return block;
    });

    // A reply opener ("assistant prefill") from the preset settings goes last.
    const prefill = String(parseJsonSafe<{ assistantPrefill?: string }>(presetMeta.parameters, {}).assistantPrefill ?? "");
    if (prefill.trim()) {
      blocks.push({ id: "assistant-prefill", name: "답변 시작 문구", role: "assistant", content: prefill, enabled: true, marker: "none" });
    }

    if (!blocks.some((b) => b.marker === "chat_history")) {
      blocks.push({ id: "chat_history", name: "대화 기록", role: "system", content: "", enabled: true, marker: "chat_history" });
    }

    const rawChoices = Array.isArray(raw.choiceBlocks) ? (raw.choiceBlocks as Array<Record<string, unknown>>) : [];
    const choiceBlocks = rawChoices.map((cb, idx) => {
      const opts = parseJsonSafe<Array<{ id?: string; label?: string; value?: string }>>(cb.options, []);
      return {
        id: String(cb.id || `choice-${idx}`),
        variableName: String(cb.variableName || `var_${idx}`),
        question: String(cb.question || cb.variableName || "선택지"),
        multiSelect: asBool(cb.multiSelect, false),
        separator: String(cb.separator ?? "\n"),
        options: opts.map((o, oi) => ({
          id: String(o.id || `opt-${oi}`),
          label: String(o.label || `옵션 ${oi + 1}`),
          value: String(o.value ?? ""),
        })),
      };
    });

    // Files keep picks as option values (sometimes labels); this app keeps option ids, so the choice
    // buttons show what is picked. The picks saved with the preset win over the author's defaults.
    const defaultChoices = parseJsonSafe<Record<string, unknown>>(presetMeta.defaultChoices, {});
    const savedChoices = parseJsonSafe<Record<string, unknown>>(presetMeta.variableValues, {});
    const choiceValues: Record<string, string | string[]> = {};
    for (const cb of choiceBlocks) {
      const toIds = (raw: unknown): string[] => {
        const list = Array.isArray(raw) ? raw : raw === undefined || raw === null || raw === "" ? [] : [raw];
        const ids: string[] = [];
        for (const item of list) {
          const v = String(item);
          const opt = cb.options.find((o) => o.id === v || o.value === v || o.label === v);
          if (opt && !ids.includes(opt.id)) ids.push(opt.id);
        }
        return ids;
      };
      let ids = toIds(savedChoices[cb.variableName]);
      if (ids.length === 0) ids = toIds(defaultChoices[cb.variableName]);
      if (ids.length === 0 && cb.options.length > 0) ids = [cb.options[0].id];
      if (ids.length > 0) choiceValues[cb.variableName] = cb.multiSelect ? ids : ids[0];
    }

    db.prepare(
      `INSERT INTO presets (id, name, mode, temperature, top_p, max_tokens, context_limit, blocks, choice_blocks, choice_values, is_default, raw_original, created_at, updated_at)
       VALUES (?, ?, 'rp', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(
      id,
      name,
      Number(presetMeta.temperature ?? 0.85),
      Number(presetMeta.topP ?? presetMeta.top_p ?? 0.95),
      Number(presetMeta.maxTokens ?? presetMeta.max_tokens ?? 2048),
      Number(presetMeta.contextLimit ?? presetMeta.context_limit ?? 32768),
      JSON.stringify(blocks),
      JSON.stringify(choiceBlocks),
      JSON.stringify(choiceValues),
      JSON.stringify(raw),
      now,
      now
    );

    return {
      kind: "preset",
      id,
      name,
      details:
        choiceBlocks.length > 0
          ? `마리나라 프리셋 블록 ${blocks.length}개 · 선택지 ${choiceBlocks.length}개 가져오기 완료`
          : `마리나라 프리셋 블록 ${blocks.length}개 가져오기 완료`,
    };
  }

  // Case B: SillyTavern Chat Completion Preset
  const name = String(raw.name || fileName.replace(/\.json$/i, "") || "가져온 프리셋");
  const prompts = Array.isArray(raw.prompts) ? (raw.prompts as Array<Record<string, unknown>>) : [];
  const promptMap = new Map(prompts.map((p) => [String(p.identifier || ""), p]));

  // Respect ST prompt_order if present
  let orderedPrompts = prompts;
  if (Array.isArray(raw.prompt_order) && raw.prompt_order.length > 0) {
    const orderBucket =
      (raw.prompt_order as Array<{ character_id?: number; order?: Array<{ identifier: string; enabled?: boolean }> }>).find(
        (b) => b.character_id === 100001
      ) ?? (raw.prompt_order[0] as { order?: Array<{ identifier: string; enabled?: boolean }> });
    if (Array.isArray(orderBucket?.order) && orderBucket.order.length > 0) {
      const seen = new Set<string>();
      const built: Array<Record<string, unknown>> = [];
      for (const item of orderBucket.order) {
        const p = promptMap.get(item.identifier);
        if (p) {
          built.push({ ...p, enabled: item.enabled !== undefined ? item.enabled : p.enabled });
          seen.add(item.identifier);
        }
      }
      for (const p of prompts) {
        if (!seen.has(String(p.identifier || ""))) built.push(p);
      }
      orderedPrompts = built;
    }
  }

  const blocks: PromptBlock[] = orderedPrompts.map((p, idx) => {
    const ident = String(p.identifier || `block-${idx}`);
    const marker = mapMarkerIdentifier(ident, asBool(p.marker, false));
    const block: PromptBlock = {
      id: ident,
      name: String(p.name || ident),
      role: p.role === "user" || p.role === "assistant" ? p.role : "system",
      content: String(p.content || ""),
      enabled: p.enabled !== false,
      marker,
    };
    // injection_position 1 = "in chat", injection_depth messages up from the newest.
    if (Number(p.injection_position) === 1 && marker === "none") {
      block.depth = Math.max(0, Math.min(9999, Math.round(Number(p.injection_depth ?? 4) || 0)));
    }
    return block;
  });

  if (!blocks.some((b) => b.marker === "chat_history")) {
    blocks.push({ id: "chatHistory", name: "대화 기록", role: "system", content: "", enabled: true, marker: "chat_history" });
  }

  db.prepare(
    `INSERT INTO presets (id, name, mode, temperature, top_p, max_tokens, context_limit, blocks, choice_blocks, choice_values, is_default, raw_original, created_at, updated_at)
     VALUES (?, ?, 'rp', ?, ?, ?, ?, ?, '[]', '{}', 0, ?, ?, ?)`
  ).run(
    id,
    name,
    Number(raw.temperature ?? 0.85),
    Number(raw.top_p ?? 0.95),
    Number(raw.openai_max_tokens ?? raw.max_tokens ?? 2048),
    Number(raw.openai_max_context ?? raw.context_limit ?? 32768),
    JSON.stringify(blocks),
    JSON.stringify(raw),
    now,
    now
  );

  return { kind: "preset", id, name, details: `프리셋 블록 ${blocks.length}개 가져오기 완료` };
}

function importChatJsonl(lines: string[], targetCharId?: string): ImportResult {
  const db = getDb();
  const now = nowIso();
  const header = JSON.parse(lines[0]) as Record<string, unknown>;
  const charName = String(header.character_name || "가져온 캐릭터");

  let charId = targetCharId;
  if (!charId) {
    const existing = db.prepare("SELECT id FROM characters WHERE name = ? LIMIT 1").get(charName) as
      | { id: string }
      | undefined;
    if (existing) {
      charId = existing.id;
    } else {
      const created = importCharacterJson({ name: charName, description: "" }, null);
      charId = created.id;
    }
  }

  const chatId = crypto.randomUUID();
  const title = `${charName} (가져온 대화)`;
  db.prepare(
    `INSERT INTO chats (id, character_id, title, mode, memory_enabled, max_output_boost, draft, unread_count, message_count, last_message_preview, last_message_at, created_at, updated_at)
     VALUES (?, ?, ?, 'rp', 1, 0, '', 0, 0, '', ?, ?, ?)`
  ).run(chatId, charId, title, now, now, now);

  let seq = 0;
  let lastPreview = "";
  for (let i = 1; i < lines.length; i++) {
    const m = JSON.parse(lines[i]) as Record<string, unknown>;
    seq++;
    const msgId = crypto.randomUUID();
    const swipesArr: string[] = Array.isArray(m.swipes) && m.swipes.length > 0
      ? m.swipes.map(String)
      : [String(m.mes ?? m.content ?? "")];
    const swipeIdx = Math.min(swipesArr.length - 1, Math.max(0, Number(m.swipe_id ?? 0)));
    const swipeIds = swipesArr.map(() => crypto.randomUUID());
    const role = m.is_system ? "system" : m.is_user ? "user" : "assistant";
    const sender = String(m.name || (role === "user" ? header.user_name || "유저" : charName));
    db.prepare(
      `INSERT INTO messages (id, chat_id, seq, role, sender_name, active_swipe_id, reactions, bookmarked, hidden, is_proactive, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '[]', 0, 0, 0, ?, ?)`
    ).run(msgId, chatId, seq, role, sender, swipeIds[swipeIdx], now, now);

    swipesArr.forEach((content, idx) => {
      db.prepare(
        "INSERT INTO swipes (id, message_id, content, model_name, input_tokens, output_tokens, reasoning_tokens, cost_usd, created_at) VALUES (?, ?, ?, NULL, 0, 0, 0, 0, ?)"
      ).run(swipeIds[idx], msgId, content, now);
    });
    lastPreview = stripHtmlComments(swipesArr[swipeIdx]).replace(/\s+/g, " ").trim().slice(0, 120);
  }

  db.prepare("UPDATE chats SET message_count = ?, last_message_preview = ? WHERE id = ?").run(
    seq,
    lastPreview,
    chatId
  );

  return { kind: "chat", id: chatId, name: title, details: `메시지 ${seq}개 가져오기 완료` };
}

export function buildCharacterCardV2(charId: string): { cardV2: Record<string, unknown>; cardV3: Record<string, unknown>; png: Buffer; name: string } {
  const db = getDb();
  const c = db.prepare("SELECT * FROM characters WHERE id = ?").get(charId) as Record<string, unknown> | undefined;
  if (!c) throw new Error("캐릭터를 찾을 수 없습니다.");

  const lbs = db.prepare("SELECT * FROM lorebooks WHERE character_id = ?").all(charId) as Array<Record<string, unknown>>;
  const bookEntries: Array<Record<string, unknown>> = [];
  for (const lb of lbs) {
    const entries = db
      .prepare("SELECT * FROM lorebook_entries WHERE lorebook_id = ? ORDER BY sort_order ASC")
      .all(lb.id as string) as Array<Record<string, unknown>>;
    for (const e of entries) {
      bookEntries.push({
        keys: JSON.parse(String(e.keys || "[]")),
        secondary_keys: JSON.parse(String(e.secondary_keys || "[]")),
        content: String(e.content || ""),
        comment: String(e.comment || ""),
        enabled: Boolean(e.enabled),
        constant: Boolean(e.constant),
        insertion_order: Number(e.sort_order ?? 100),
        position: String(e.position || "after_char"),
        extensions: { sticky: Number(e.sticky ?? 0), cooldown: Number(e.cooldown ?? 0), delay: Number(e.delay ?? 0) },
      });
    }
  }

  const rawOrig = c.raw_card_json ? (JSON.parse(String(c.raw_card_json)) as Record<string, unknown>) : {};
  const rawData = (rawOrig.data && typeof rawOrig.data === "object" ? rawOrig.data : {}) as Record<string, unknown>;

  const data = {
    ...rawData,
    name: String(c.name),
    description: String(c.description || ""),
    personality: String(c.personality || ""),
    scenario: String(c.scenario || ""),
    first_mes: String(c.first_message || ""),
    mes_example: String(c.example_dialogue || ""),
    creator_notes: String(c.creator_notes || c.tagline || ""),
    system_prompt: String(c.system_prompt || ""),
    alternate_greetings: JSON.parse(String(c.alternate_greetings || "[]")),
    tags: JSON.parse(String(c.tags || "[]")),
    character_book: bookEntries.length ? { name: `${c.name} Lorebook`, entries: bookEntries } : rawData.character_book,
    extensions: {
      ...(typeof rawData.extensions === "object" && rawData.extensions ? rawData.extensions : {}),
      spoon_launcher: {
        defaultMode: c.default_mode,
        accentColor: c.accent_color,
        ...(String(c.appearance || "").trim() ? { appearance: String(c.appearance) } : {}),
      },
    },
  };

  const cardV2 = { spec: "chara_card_v2", spec_version: "2.0", data };
  const cardV3 = { spec: "chara_card_v3", spec_version: "3.0", data };

  let basePng = makePlaceholderPng();
  if (c.avatar_url && String(c.avatar_url).startsWith("/api/assets/")) {
    const file = path.join(config.dataDir, "assets", path.basename(String(c.avatar_url)));
    if (fs.existsSync(file)) basePng = fs.readFileSync(file);
  }
  const png = embedCardJsonIntoPng(basePng, cardV2, cardV3);
  return { cardV2, cardV3, png, name: String(c.name) };
}

export function buildChatJsonl(chatId: string): { jsonl: string; filename: string } {
  const db = getDb();
  const chat = db
    .prepare("SELECT c.*, ch.name as char_name, p.name as persona_name FROM chats c JOIN characters ch ON ch.id = c.character_id LEFT JOIN personas p ON p.id = c.persona_id WHERE c.id = ?")
    .get(chatId) as Record<string, unknown> | undefined;
  if (!chat) throw new Error("채팅방을 찾을 수 없습니다.");

  const msgs = db
    .prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY seq ASC")
    .all(chatId) as Array<Record<string, unknown>>;

  const lines: string[] = [
    JSON.stringify({
      user_name: String(chat.persona_name || "유저"),
      character_name: String(chat.char_name),
      create_date: String(chat.created_at),
      chat_metadata: { spoon_title: chat.title, spoon_mode: chat.mode },
    }),
  ];

  for (const m of msgs) {
    const swipes = db
      .prepare("SELECT * FROM swipes WHERE message_id = ? ORDER BY created_at ASC")
      .all(m.id as string) as Array<Record<string, unknown>>;
    const swipeTexts = swipes.map((s) => String(s.content));
    const activeIdx = Math.max(0, swipes.findIndex((s) => s.id === m.active_swipe_id));
    lines.push(
      JSON.stringify({
        name: String(m.sender_name),
        is_user: m.role === "user",
        is_system: m.role === "system",
        send_date: String(m.created_at),
        mes: swipeTexts[activeIdx] ?? "",
        swipes: swipeTexts,
        swipe_id: activeIdx,
        extra: { is_proactive: Boolean(m.is_proactive), bookmarked: Boolean(m.bookmarked) },
      })
    );
  }

  const safeTitle = String(chat.title).replace(/[\\/:*?"<>|]/g, "_");
  return { jsonl: lines.join("\n"), filename: `${safeTitle}.jsonl` };
}

/**
 * Migration Pack Exporter:
 * - target = "marinara": PNG V2/V3 + ST JSONL + Marinara-format personas/lorebooks/presets
 * - target = "standard": SillyTavern / Lumiverse standard PNG V2/V3 + ST JSONL + ST WorldInfo + ST Preset
 * - target = "backup": Full Spoon Launcher lossless backup ZIP
 */
export function buildMigrationZip(target: "marinara" | "standard" | "backup"): Uint8Array {
  const db = getDb();
  const files: Record<string, Uint8Array> = {};
  const safeName = (s: string, fallback: string) => (s || fallback).replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);

  if (target === "backup") {
    const dump = {
      version: 1,
      exportedAt: nowIso(),
      app: "spoon-launcher",
      characters: db.prepare("SELECT * FROM characters").all(),
      personas: db.prepare("SELECT * FROM personas").all(),
      lorebooks: db.prepare("SELECT * FROM lorebooks").all(),
      lorebook_entries: db.prepare("SELECT * FROM lorebook_entries").all(),
      presets: db.prepare("SELECT * FROM presets").all(),
      user_notes: db.prepare("SELECT * FROM user_notes").all(),
      regex_rules: db.prepare("SELECT * FROM regex_rules").all(),
      chats: db.prepare("SELECT * FROM chats").all(),
      messages: db.prepare("SELECT * FROM messages").all(),
      swipes: db.prepare("SELECT * FROM swipes").all(),
      memories: db.prepare("SELECT * FROM memories").all(),
      proactive_rooms: db.prepare("SELECT * FROM proactive_rooms").all(),
    };
    files["spoon-backup.json"] = strToU8(JSON.stringify(dump, null, 2));
    const assetsDir = path.join(config.dataDir, "assets");
    if (fs.existsSync(assetsDir)) {
      for (const f of fs.readdirSync(assetsDir)) {
        files[`assets/${f}`] = new Uint8Array(fs.readFileSync(path.join(assetsDir, f)));
      }
    }
    return zipSync(files, { level: 6 });
  }

  // Characters
  const chars = db.prepare("SELECT id, name FROM characters").all() as Array<{ id: string; name: string }>;
  for (const c of chars) {
    const built = buildCharacterCardV2(c.id);
    const base = safeName(c.name, c.id);
    files[`characters/${base}.png`] = new Uint8Array(built.png);
    files[`characters/${base}.json`] = strToU8(
      JSON.stringify(
        target === "marinara" ? { type: "marinara_character", version: 1, data: built.cardV2.data } : built.cardV2,
        null,
        2
      )
    );
  }

  // Chats (ST JSONL)
  const chats = db.prepare("SELECT id, title FROM chats").all() as Array<{ id: string; title: string }>;
  for (const ch of chats) {
    const { jsonl, filename } = buildChatJsonl(ch.id);
    files[`chats/${filename}`] = strToU8(jsonl);
  }

  // Personas
  const personas = db.prepare("SELECT * FROM personas").all() as Array<Record<string, unknown>>;
  for (const p of personas) {
    const base = safeName(String(p.name), String(p.id));
    const payload =
      target === "marinara"
        ? { type: "marinara_persona", version: 1, data: personaData(p) }
        : personaData(p);
    files[`personas/${base}.json`] = strToU8(JSON.stringify(payload, null, 2));
  }

  // Lorebooks (ST WorldInfo)
  const lorebooks = db.prepare("SELECT * FROM lorebooks").all() as Array<Record<string, unknown>>;
  for (const lb of lorebooks) {
    const entries = db
      .prepare("SELECT * FROM lorebook_entries WHERE lorebook_id = ? ORDER BY sort_order ASC")
      .all(lb.id as string) as Array<Record<string, unknown>>;
    const entriesObj: Record<string, unknown> = {};
    entries.forEach((e, idx) => {
      entriesObj[String(idx)] = {
        uid: idx,
        key: JSON.parse(String(e.keys || "[]")),
        keysecondary: JSON.parse(String(e.secondary_keys || "[]")),
        comment: e.comment,
        content: e.content,
        constant: Boolean(e.constant),
        disable: !e.enabled,
        order: Number(e.sort_order ?? 100),
        position: e.position === "before_char" ? 0 : 1,
        sticky: Number(e.sticky ?? 0),
        cooldown: Number(e.cooldown ?? 0),
        delay: Number(e.delay ?? 0),
      };
    });
    const base = safeName(String(lb.name), String(lb.id));
    const stWorld = { name: lb.name, description: lb.description, entries: entriesObj };
    files[`lorebooks/${base}.json`] = strToU8(
      JSON.stringify(
        target === "marinara" ? { type: "marinara_lorebook", version: 1, data: stWorld } : stWorld,
        null,
        2
      )
    );
  }

  // Presets (Full SillyTavern prompt_order + Marinara compatibility)
  const presets = db.prepare("SELECT * FROM presets").all() as Array<Record<string, unknown>>;
  for (const pr of presets) {
    const base = safeName(String(pr.name), String(pr.id));
    const stPreset = buildStPresetObject(pr);
    files[`presets/${base}.json`] = strToU8(
      JSON.stringify(
        target === "marinara" ? { type: "marinara_preset", version: 1, data: stPreset } : stPreset,
        null,
        2
      )
    );
  }

  files["README_이사안내.txt"] = strToU8(
    target === "marinara"
      ? "스푼 런처 -> 마리나라(Marinara Engine) 이사 패키지입니다.\ncharacters/, chats/, personas/, lorebooks/, presets/ 폴더의 파일을 마리나라 가져오기 화면에 그대로 올려주세요!"
      : "스푼 런처 -> 루미버스(Lumiverse) / SillyTavern 표준 이사 패키지입니다.\ncharacters/(PNG/JSON), chats/(JSONL), lorebooks/, presets/ 파일을 그대로 가져오시면 됩니다!"
  );

  return zipSync(files, { level: 6 });
}

const MARKER_TO_ST_ID: Record<string, string> = {
  persona: "personaDescription",
  char_description: "charDescription",
  char_personality: "charPersonality",
  scenario: "scenario",
  lorebook_before: "worldInfoBefore",
  lorebook_after: "worldInfoAfter",
  examples: "dialogueExamples",
  chat_history: "chatHistory",
};

export function buildStPresetObject(pr: Record<string, unknown>): Record<string, unknown> {
  const blocks = JSON.parse(String(pr.blocks || "[]")) as Array<Record<string, unknown>>;
  const prompts = blocks.map((b) => {
    const marker = String(b.marker || "none");
    const identifier = MARKER_TO_ST_ID[marker] || String(b.id);
    return {
      identifier,
      name: String(b.name || identifier),
      role: b.role === "user" || b.role === "assistant" ? b.role : "system",
      content: String(b.content || ""),
      enabled: b.enabled !== false,
      marker: marker !== "none",
      system_prompt: b.role === "system",
      // A block placed inside the chat history keeps its place: 1 = "in chat", N messages up.
      ...(typeof b.depth === "number" && marker === "none" ? { injection_position: 1, injection_depth: b.depth } : {}),
    };
  });
  return {
    name: String(pr.name),
    temperature: Number(pr.temperature ?? 0.85),
    top_p: Number(pr.top_p ?? 0.95),
    openai_max_tokens: Number(pr.max_tokens ?? 2048),
    openai_max_context: Number(pr.context_limit ?? 32768),
    prompts,
    prompt_order: [
      {
        character_id: 100001,
        order: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled })),
      },
    ],
  };
}

export function buildLorebookStJson(lorebookId: string): { json: Record<string, unknown>; filename: string } {
  const db = getDb();
  const lb = db.prepare("SELECT * FROM lorebooks WHERE id = ?").get(lorebookId) as Record<string, unknown> | undefined;
  if (!lb) throw new Error("로어북을 찾을 수 없습니다.");
  const entries = db
    .prepare("SELECT * FROM lorebook_entries WHERE lorebook_id = ? ORDER BY sort_order ASC")
    .all(lorebookId) as Array<Record<string, unknown>>;
  const entriesObj: Record<string, unknown> = {};
  entries.forEach((e, idx) => {
    entriesObj[String(idx)] = {
      uid: idx,
      key: JSON.parse(String(e.keys || "[]")),
      keysecondary: JSON.parse(String(e.secondary_keys || "[]")),
      comment: e.comment,
      content: e.content,
      constant: Boolean(e.constant),
      disable: !e.enabled,
      order: Number(e.sort_order ?? 100),
      position: e.position === "before_char" ? 0 : 1,
      sticky: Number(e.sticky ?? 0),
      cooldown: Number(e.cooldown ?? 0),
      delay: Number(e.delay ?? 0),
    };
  });
  const safe = String(lb.name).replace(/[\\/:*?"<>|]/g, "_");
  return {
    json: { name: lb.name, description: lb.description, entries: entriesObj },
    filename: `${safe}.worldinfo.json`,
  };
}

export function buildPresetStJson(presetId: string): { json: Record<string, unknown>; filename: string } {
  const pr = getDb().prepare("SELECT * FROM presets WHERE id = ?").get(presetId) as Record<string, unknown> | undefined;
  if (!pr) throw new Error("프리셋을 찾을 수 없습니다.");
  const safe = String(pr.name).replace(/[\\/:*?"<>|]/g, "_");
  return { json: buildStPresetObject(pr), filename: `${safe}.preset.json` };
}

/** A persona as exported: name and description, plus the illustration looks when set. */
function personaData(p: Record<string, unknown>): Record<string, unknown> {
  const appearance = String(p.appearance || "").trim();
  return { name: p.name, description: p.description, ...(appearance ? { appearance } : {}) };
}

export function buildPersonaJson(personaId: string): { json: Record<string, unknown>; filename: string } {
  const p = getDb().prepare("SELECT * FROM personas WHERE id = ?").get(personaId) as Record<string, unknown> | undefined;
  if (!p) throw new Error("페르소나를 찾을 수 없습니다.");
  const safe = String(p.name).replace(/[\\/:*?"<>|]/g, "_");
  return {
    json: { type: "marinara_persona", version: 1, data: personaData(p) },
    filename: `${safe}.persona.json`,
  };
}

function restoreFullBackup(files: Record<string, Uint8Array>): ImportResult {
  const dump = JSON.parse(strFromU8(files["spoon-backup.json"])) as Record<string, Array<Record<string, unknown>>>;
  const db = getDb();

  // Restore assets first
  const assetsDir = path.join(config.dataDir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });
  for (const [k, v] of Object.entries(files)) {
    if (k.startsWith("assets/")) {
      fs.writeFileSync(path.join(assetsDir, path.basename(k)), Buffer.from(v));
    }
  }

  const tables = [
    "personas",
    "characters",
    "lorebooks",
    "lorebook_entries",
    "presets",
    "user_notes",
    "regex_rules",
    "chats",
    "messages",
    "swipes",
    "memories",
    "proactive_rooms",
  ];
  let total = 0;
  for (const table of tables) {
    const rows = dump[table];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    for (const row of rows) {
      const cols = Object.keys(row);
      const placeholders = cols.map(() => "?").join(", ");
      const vals = cols.map((c) => row[c] as string | number | null);
      db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`).run(...vals);
      total++;
    }
  }

  return { kind: "backup", id: "backup", name: "스푼 백업 복원", details: `총 ${total}개 항목을 안전하게 복원했습니다.` };
}
