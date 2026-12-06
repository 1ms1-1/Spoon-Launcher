import crypto from "node:crypto";
import type { RegexRule } from "@spoon/shared";
import { getDb, nowIso } from "../core/db.js";

/**
 * Regex rules: stored rows, and regex files from other chat apps (a list of scripts, or an object
 * holding `regexScripts`). One file becomes one group, so 60 rules from one preset stay together.
 */

export function rowToRegexRule(r: Record<string, unknown>): RegexRule {
  const scope = String(r.scope || "display");
  const placement = String(r.placement || "all");
  const depth = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    id: String(r.id),
    name: String(r.name),
    pattern: String(r.pattern),
    replacement: String(r.replacement || ""),
    flags: String(r.flags || "g"),
    scope: scope === "prompt" || scope === "both" ? scope : "display",
    enabled: Boolean(r.enabled),
    group: String(r.group_name || ""),
    presetId: r.preset_id ? String(r.preset_id) : null,
    placement: placement === "ai" || placement === "user" ? placement : "all",
    minDepth: depth(r.min_depth),
    maxDepth: depth(r.max_depth),
  };
}

export function listRegexRules(): RegexRule[] {
  const rows = getDb()
    .prepare("SELECT * FROM regex_rules ORDER BY created_at ASC, sort_order ASC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(rowToRegexRule);
}

/* ───────────── reading other apps' regex files ───────────── */

/** The scripts in a parsed file, or null when it is not a regex file. */
export function regexScriptsIn(parsed: unknown): Array<Record<string, unknown>> | null {
  const isScript = (x: unknown) => Boolean(x && typeof x === "object" && "findRegex" in (x as object));
  if (Array.isArray(parsed)) return parsed.length > 0 && parsed.every(isScript) ? (parsed as Array<Record<string, unknown>>) : null;
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Record<string, unknown>;
  if (isScript(o)) return [o];
  const inner = (o.data && typeof o.data === "object" ? (o.data as Record<string, unknown>) : o) as Record<string, unknown>;
  for (const key of ["regexScripts", "regex_scripts", "scripts"]) {
    const list = inner[key] ?? o[key];
    if (Array.isArray(list) && list.length > 0 && list.every(isScript)) return list as Array<Record<string, unknown>>;
  }
  return null;
}

/** Files exported by some tools write True/False/None and Python-style lists as text. */
function loose(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  if (/^(none|null|undefined)$/i.test(t) || t === "") return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith("[")) {
    try {
      return JSON.parse(t);
    } catch {
      try {
        return JSON.parse(t.replace(/'/g, '"'));
      } catch {
        return v;
      }
    }
  }
  return v;
}

const bool = (v: unknown, fallback: boolean) => {
  const x = loose(v);
  return typeof x === "boolean" ? x : typeof x === "number" ? x !== 0 : fallback;
};
const num = (v: unknown): number | null => {
  const x = loose(v);
  return typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.round(x) : null;
};

export interface ConvertedRule {
  name: string;
  pattern: string;
  flags: string;
  replacement: string;
  scope: RegexRule["scope"];
  placement: RegexRule["placement"];
  enabled: boolean;
  minDepth: number | null;
  maxDepth: number | null;
  order: number;
}

/** One script from another app as a rule here, or null when there is nothing to run. */
export function convertRegexScript(s: Record<string, unknown>, index: number): ConvertedRule | null {
  const find = String(s.findRegex ?? "");
  if (!find.trim()) return null;
  // "/pattern/flags", or a bare pattern with the flags kept separately.
  const slash = /^\/([\s\S]+)\/([dgimsuvy]*)$/.exec(find);
  const pattern = slash ? slash[1] : find;
  const flags = (slash ? slash[2] : String(s.flags ?? "")) || "g";
  try {
    new RegExp(pattern, flags);
  } catch {
    return null;
  }

  const applyMode = String(s.applyMode ?? "").toLowerCase();
  const displayOnly = bool(s.markdownOnly, false);
  const promptOnly = bool(s.promptOnly, false);
  const scope: RegexRule["scope"] =
    applyMode === "display" || applyMode === "prompt" || applyMode === "both"
      ? applyMode
      : displayOnly && !promptOnly
        ? "display"
        : promptOnly && !displayOnly
          ? "prompt"
          : "both";

  // Where it runs: numbers (1 = user input, 2 = AI output) or names ("ai_output", "user_input").
  const where = loose(s.placement);
  const list = (Array.isArray(where) ? where : where === null || where === undefined ? [] : [where]).map((x) => String(x).toLowerCase());
  const user = list.some((x) => x === "1" || x.includes("user"));
  const ai = list.some((x) => x === "2" || x.includes("ai") || x.includes("output"));
  const placement: RegexRule["placement"] = user && !ai ? "user" : ai && !user ? "ai" : "all";
  // Scripts only for other places (slash commands, lore, reasoning) do nothing to messages here.
  const touchesMessages = list.length === 0 || user || ai;

  const enabled = "enabled" in s ? bool(s.enabled, true) : !bool(s.disabled, false);
  return {
    name: String(s.scriptName ?? s.name ?? `규칙 ${index + 1}`).slice(0, 120),
    pattern,
    flags,
    // {{match}} is the whole match in the other apps; here that is $&.
    replacement: String(s.replaceString ?? "").replace(/\{\{match\}\}/gi, "$$&"),
    scope,
    placement,
    enabled: enabled && touchesMessages,
    minDepth: num(s.minDepth),
    maxDepth: num(s.maxDepth),
    order: num(s.order) ?? index,
  };
}

/** A readable group name from the file name: "01_Style_v1.2_Marinara.regex.json" → "01_Style_v1.2_Marinara". */
export function regexGroupName(fileName: string): string {
  const base = fileName.replace(/\\/g, "/").split("/").pop() || "정규식";
  return base.replace(/(\.regex)?(\.marinara)?\.json$/i, "").trim().slice(0, 80) || "정규식";
}

/**
 * Saves a file's scripts as one group. Bringing in a file with the same name again replaces that
 * group's rules and keeps the preset it was tied to.
 */
export function importRegexScripts(
  scripts: Array<Record<string, unknown>>,
  fileName: string
): { group: string; added: number; skipped: number; replaced: boolean } {
  const db = getDb();
  const group = regexGroupName(fileName);
  const rules = scripts
    .map((s, i) => convertRegexScript(s, i))
    .filter((r): r is ConvertedRule => r !== null)
    .sort((a, b) => a.order - b.order);
  if (rules.length === 0) throw new Error("가져올 수 있는 정규식이 없어요. 패턴이 비어 있거나 문법이 맞지 않아요.");

  const existing = db.prepare("SELECT preset_id FROM regex_rules WHERE group_name = ? LIMIT 1").get(group) as
    | { preset_id: string | null }
    | undefined;
  const now = nowIso();
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM regex_rules WHERE group_name = ?").run(group);
    const insert = db.prepare(
      `INSERT INTO regex_rules (id, name, pattern, replacement, flags, scope, enabled, created_at,
         group_name, preset_id, placement, min_depth, max_depth, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    rules.forEach((r, i) =>
      insert.run(
        crypto.randomUUID(),
        r.name,
        r.pattern,
        r.replacement,
        r.flags,
        r.scope,
        r.enabled ? 1 : 0,
        now,
        group,
        existing?.preset_id ?? null,
        r.placement,
        r.minDepth,
        r.maxDepth,
        i
      )
    );
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { group, added: rules.length, skipped: scripts.length - rules.length, replaced: Boolean(existing) };
}
