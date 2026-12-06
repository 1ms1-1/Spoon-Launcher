export interface MacroContext {
  char: string;
  user: string;
  now?: Date;
}

const WEEKDAYS_KO = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

export function expandMacros(text: string, ctx: MacroContext): string {
  if (!text) return "";
  const now = ctx.now ?? new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const weekday = WEEKDAYS_KO[now.getDay()];

  return text
    .replace(/\{\{\s*char\s*\}\}/gi, ctx.char)
    .replace(/\{\{\s*user\s*\}\}/gi, ctx.user)
    .replace(/\{\{\s*date\s*\}\}/gi, dateStr)
    .replace(/\{\{\s*time\s*\}\}/gi, timeStr)
    .replace(/\{\{\s*weekday\s*\}\}/gi, weekday)
    .replace(/\{\{\s*(?:random|pick)\s*::([^}]+)\}\}/gi, (_, list: string) => {
      const items = list.split("::").map((s) => s.trim()).filter(Boolean);
      if (items.length === 0) return "";
      return items[Math.floor(Math.random() * items.length)];
    });
}

/** Rough cross-language token estimator (Korean ~0.65 tok/char, ASCII ~0.26 tok/char). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.max(1, Math.ceil(ascii * 0.27 + nonAscii * 0.68));
}

/**
 * `<!-- ... -->` notes in a card or reply are for the AI only: hide them on screen. They are still
 * sent to the AI. An unclosed one (still being written) hides to the end, as browsers do.
 */
export function stripHtmlComments(text: string): string {
  if (!text.includes("<!--")) return text;
  return text.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
}

export function splitTalkBubbles(content: string): string[] {
  const cleaned = content.trim();
  if (!cleaned) return [];
  // Split on explicit bubble separator or blank lines (keep reasonable bubble grouping)
  const rawParts = cleaned
    .split(/\n{2,}|\|\|\|/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawParts.length <= 1) return [cleaned];
  return rawParts;
}

export function applyRegexRules(
  text: string,
  rules: Array<{ pattern: string; replacement: string; flags: string; enabled: boolean }>
): string {
  let out = text;
  for (const r of rules) {
    if (!r.enabled || !r.pattern) continue;
    try {
      const re = new RegExp(r.pattern, r.flags || "g");
      out = out.replace(re, r.replacement);
    } catch {
      // Ignore malformed user regex
    }
  }
  return out;
}

/** Where a regex rule is about to run: on screen or in what the AI is sent, for which message. */
export interface RegexTarget {
  use: "display" | "prompt";
  /**
   * The preset the room uses (null: none). Rules tied to another preset are left out.
   * Left undefined, rules are not checked by preset, e.g. on a list that was already filtered.
   */
  presetId?: string | null;
  role?: "user" | "assistant" | "system";
  /** How many messages up from the newest this one is (0 = newest). Unknown = depth limits are ignored. */
  depth?: number;
}

/** The rules that apply to one message, in their order. */
export function regexRulesFor<
  T extends {
    enabled: boolean;
    scope: string;
    presetId?: string | null;
    placement?: string;
    minDepth?: number | null;
    maxDepth?: number | null;
  },
>(rules: T[], t: RegexTarget): T[] {
  return rules.filter((r) => {
    if (!r.enabled) return false;
    if (r.scope !== t.use && r.scope !== "both") return false;
    if (t.presetId !== undefined && r.presetId && r.presetId !== t.presetId) return false;
    if (t.role && r.placement && r.placement !== "all") {
      if (r.placement === "ai" ? t.role !== "assistant" : t.role !== "user") return false;
    }
    if (t.depth !== undefined) {
      if (r.minDepth != null && t.depth < r.minDepth) return false;
      if (r.maxDepth != null && t.depth > r.maxDepth) return false;
    }
    return true;
  });
}
