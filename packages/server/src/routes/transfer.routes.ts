import { Hono } from "hono";
import { cleanHubTopics, usdToKrw } from "@spoon/shared";
import { getDb } from "../core/db.js";
import { getAppSettings } from "../core/settings.js";
import { CURATED_SITES, importFromHubCard, quickTranslateKo, searchHubCards, type HubSort } from "../services/hub.js";
import {
  buildCharacterCardV2,
  buildChatJsonl,
  buildLorebookStJson,
  buildMigrationZip,
  buildPersonaJson,
  buildPresetStJson,
  importUploadedFile,
} from "../services/transfer.js";

export const transferRoutes = new Hono();

// Unified file import (PNG, JSON, CHARX, JSONL, Marinara, Backup ZIP)
transferRoutes.post("/transfer/import", async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  const characterId = form.get("characterId");
  const replaceCharacterId = form.get("replaceCharacterId");
  if (!(file instanceof File)) return c.json({ ok: false, error: "파일을 선택해 주세요." }, 400);

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const result = importUploadedFile(file.name, buf, {
      characterId: typeof characterId === "string" && characterId ? characterId : undefined,
      replaceCharacterId:
        typeof replaceCharacterId === "string" && replaceCharacterId ? replaceCharacterId : undefined,
    });
    return c.json({ ok: true, data: result });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : "가져오기 실패" }, 400);
  }
});

// Single character PNG V2/V3 export
transferRoutes.get("/transfer/character/:id/png", (c) => {
  const { png, name } = buildCharacterCardV2(c.req.param("id"));
  const safe = encodeURIComponent(`${name}.png`);
  return new Response(new Uint8Array(png), {
    headers: {
      "content-type": "image/png",
      "content-disposition": `attachment; filename*=UTF-8''${safe}`,
    },
  });
});

// Single chat JSONL export
transferRoutes.get("/transfer/chat/:id/jsonl", (c) => {
  const { jsonl, filename } = buildChatJsonl(c.req.param("id"));
  return new Response(jsonl, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
});

// Single Lorebook / Preset / Persona JSON exports (ST & Marinara compatible)
transferRoutes.get("/transfer/lorebook/:id/json", (c) => {
  const { json, filename } = buildLorebookStJson(c.req.param("id"));
  return new Response(JSON.stringify(json, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
});

transferRoutes.get("/transfer/preset/:id/json", (c) => {
  const { json, filename } = buildPresetStJson(c.req.param("id"));
  return new Response(JSON.stringify(json, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
});

transferRoutes.get("/transfer/persona/:id/json", (c) => {
  const { json, filename } = buildPersonaJson(c.req.param("id"));
  return new Response(JSON.stringify(json, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
});

// Migration Center ZIP exports (marinara / standard / backup)
transferRoutes.get("/transfer/export/:target", (c) => {
  const t = c.req.param("target");
  if (t !== "marinara" && t !== "standard" && t !== "backup") {
    return c.json({ ok: false, error: "지원하지 않는 내보내기 형식입니다." }, 400);
  }
  const zip = buildMigrationZip(t);
  const dateStr = new Date().toISOString().slice(0, 10);
  const nameMap = {
    marinara: `spoon-to-marinara-${dateStr}.zip`,
    standard: `spoon-to-lumiverse-st-${dateStr}.zip`,
    backup: `spoon-full-backup-${dateStr}.zip`,
  };
  return new Response(Buffer.from(zip), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${nameMap[t]}"`,
    },
  });
});

// Bot Card Hub (9 curated sites + live search + translate + one-click import)
transferRoutes.get("/hub/sites", (c) => c.json({ ok: true, data: CURATED_SITES }));

transferRoutes.get("/hub/search", async (c) => {
  const q = (c.req.query("q") || "").trim();
  const translate = c.req.query("translate") === "true";
  const res = await searchHubCards(q, "all", {
    topics: cleanHubTopics(c.req.query("tags")),
    excludeTopics: cleanHubTopics(c.req.query("exclude")),
    page: Number(c.req.query("page")) || 1,
    sort: (c.req.query("sort") || undefined) as HubSort | undefined,
  });

  if (translate && res.cards.length > 0) {
    // The hub shows the tagline, or the description when there is none, so only that one is translated.
    const translatedCards = await Promise.all(
      res.cards.map(async (card) =>
        card.tagline.trim()
          ? { ...card, tagline: await quickTranslateKo(card.tagline) }
          : { ...card, description: await quickTranslateKo(card.description) }
      )
    );
    return c.json({ ok: true, data: { ...res, cards: translatedCards } });
  }
  return c.json({ ok: true, data: res });
});

transferRoutes.post("/hub/import", async (c) => {
  const body = await c.req.json();
  try {
    const res = await importFromHubCard({
      downloadUrl: String(body.downloadUrl || ""),
      source: String(body.source || "hub"),
      autoTranslate: Boolean(body.autoTranslate),
    });
    return c.json({ ok: true, data: res });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : "외부 카드 가져오기 실패" }, 400);
  }
});

// Recent usage only (Settings > 사용 내역): no totals or call counts on purpose.
transferRoutes.get("/ledger/recent", (c) => {
  const limit = Math.min(200, Math.max(1, Math.round(Number(c.req.query("limit")) || 40)));
  const before = c.req.query("before");
  const rate = getAppSettings().exchangeRateKrw || 1400;
  const rows = (
    before
      ? getDb().prepare("SELECT * FROM ledger WHERE created_at < ? ORDER BY created_at DESC LIMIT ?").all(before, limit + 1)
      : getDb().prepare("SELECT * FROM ledger ORDER BY created_at DESC LIMIT ?").all(limit + 1)
  ) as Array<Record<string, unknown>>;
  const items = rows.slice(0, limit).map((r) => ({
    id: String(r.id),
    purpose: String(r.purpose),
    modelName: String(r.model_name),
    inputTokens: Number(r.input_tokens || 0),
    outputTokens: Number(r.output_tokens || 0),
    reasoningTokens: Number(r.reasoning_tokens || 0),
    costUsd: Number(r.cost_usd || 0),
    costKrw: usdToKrw(Number(r.cost_usd || 0), rate),
    createdAt: String(r.created_at),
  }));
  return c.json({ ok: true, data: { items, hasMore: rows.length > limit, exchangeRate: rate } });
});

// API Cost Ledger
transferRoutes.get("/ledger", (c) => {
  const db = getDb();
  const rate = getAppSettings().exchangeRateKrw || 1400;
  const monthPrefix = new Date().toISOString().slice(0, 7);

  const totals = db
    .prepare("SELECT COALESCE(SUM(cost_usd), 0) as usd, COUNT(*) as cnt FROM ledger")
    .get() as { usd: number; cnt: number };

  const monthly = db
    .prepare("SELECT COALESCE(SUM(cost_usd), 0) as usd FROM ledger WHERE substr(created_at, 1, 7) = ?")
    .get(monthPrefix) as { usd: number };

  const byModel = (
    db
      .prepare(
        `SELECT model_name, COUNT(*) as calls, SUM(input_tokens) as input_tokens, SUM(output_tokens) as output_tokens, SUM(cost_usd) as cost_usd
         FROM ledger GROUP BY model_name ORDER BY cost_usd DESC`
      )
      .all() as Array<Record<string, unknown>>
  ).map((r) => ({
    modelName: String(r.model_name),
    calls: Number(r.calls),
    inputTokens: Number(r.input_tokens || 0),
    outputTokens: Number(r.output_tokens || 0),
    costUsd: Number(r.cost_usd || 0),
    costKrw: usdToKrw(Number(r.cost_usd || 0), rate),
  }));

  const byDay = (
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) as day, COUNT(*) as calls, SUM(cost_usd) as cost_usd
         FROM ledger GROUP BY day ORDER BY day DESC LIMIT 14`
      )
      .all() as Array<Record<string, unknown>>
  ).map((r) => ({
    day: String(r.day),
    calls: Number(r.calls),
    costUsd: Number(r.cost_usd || 0),
    costKrw: usdToKrw(Number(r.cost_usd || 0), rate),
  }));

  const recent = (
    db.prepare("SELECT * FROM ledger ORDER BY created_at DESC LIMIT 30").all() as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    purpose: String(r.purpose),
    modelName: String(r.model_name),
    inputTokens: Number(r.input_tokens || 0),
    outputTokens: Number(r.output_tokens || 0),
    reasoningTokens: Number(r.reasoning_tokens || 0),
    costUsd: Number(r.cost_usd || 0),
    costKrw: usdToKrw(Number(r.cost_usd || 0), rate),
    createdAt: String(r.created_at),
  }));

  return c.json({
    ok: true,
    data: {
      totalUsd: Number(totals.usd),
      totalKrw: usdToKrw(Number(totals.usd), rate),
      exchangeRate: rate,
      monthlyUsd: Number(monthly.usd),
      monthlyKrw: usdToKrw(Number(monthly.usd), rate),
      callCount: Number(totals.cnt),
      byModel,
      byDay,
      recent,
    },
  });
});
