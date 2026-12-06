import type { ProviderKind } from "./schemas.js";

/*
 * One reasoning level for every model ("기본" leaves it to the model). Each AI service takes it in
 * its own shape, and some models take none; both are judged from the model id, so the model picker
 * can grey the choice out and the server can send the right fields.
 */

export const REASONING_LEVELS = ["auto", "low", "medium", "high"] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

export const REASONING_LEVEL_LABELS: Record<ReasoningLevel, string> = {
  auto: "기본",
  low: "낮음",
  medium: "보통",
  high: "높음",
};

/**
 * How a model takes a reasoning level.
 * - claude-adaptive: Claude 4.7 and later (and Fable/Mythos): adaptive thinking + effort; these
 *   models refuse temperature/top_p, so those are never sent to them.
 * - claude-adaptive-sampling: Claude 4.6: adaptive thinking + effort; temperature still allowed.
 * - claude-budget: Claude 3.7 – 4.5: thinking with a token budget.
 * - gemini-budget: Gemini 2.5: a thinking token budget.
 * - gemini-level: Gemini 3 and later: a thinking level.
 * - openai-effort: OpenAI reasoning models (o-series, GPT-5 and later, gpt-oss).
 * - none: no reasoning control.
 */
export type ReasoningStyle =
  | "claude-adaptive"
  | "claude-adaptive-sampling"
  | "claude-budget"
  | "gemini-budget"
  | "gemini-level"
  | "openai-effort"
  | "none";

/** "anthropic/Claude-Sonnet-4.5" -> "claude-sonnet-4.5": relays and OpenRouter put a vendor in front. */
function bareModelId(modelId: string): string {
  const id = modelId.trim().toLowerCase();
  const slash = id.lastIndexOf("/");
  return slash >= 0 ? id.slice(slash + 1) : id;
}

/** Claude version from either naming ("claude-opus-4-6", "claude-3-7-sonnet"); a date suffix is not a minor version. */
function claudeVersion(id: string): { line: string; major: number; minor: number } | null {
  const named = id.match(/claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d{1,2})(?!\d))?/);
  if (named) return { line: named[1], major: Number(named[2]), minor: named[3] ? Number(named[3]) : 0 };
  const old = id.match(/claude-(\d+)(?:[-.](\d{1,2})(?!\d))?-(opus|sonnet|haiku)/);
  if (old) return { line: old[3], major: Number(old[1]), minor: old[2] ? Number(old[2]) : 0 };
  return null;
}

export function reasoningStyle(modelId: string): ReasoningStyle {
  const id = bareModelId(modelId);

  const claude = claudeVersion(id);
  if (claude) {
    if (claude.line === "fable" || claude.line === "mythos" || claude.major >= 5) return "claude-adaptive";
    if (claude.major === 4 && claude.minor >= 7) return "claude-adaptive";
    if (claude.major === 4 && claude.minor === 6) return "claude-adaptive-sampling";
    if (claude.major === 4 || (claude.major === 3 && claude.minor >= 7)) return "claude-budget";
    return "none";
  }

  const gemini = id.match(/gemini-(\d+)(?:\.(\d+))?/);
  if (gemini) {
    const major = Number(gemini[1]);
    const minor = gemini[2] ? Number(gemini[2]) : 0;
    if (major >= 3) return "gemini-level";
    if (major === 2 && minor >= 5) return "gemini-budget";
    return "none";
  }

  if (/^o\d+(-|$)/.test(id) || id.startsWith("gpt-oss") || id.includes("codex")) return "openai-effort";
  const gpt = id.match(/^gpt-(\d+)/);
  if (gpt && Number(gpt[1]) >= 5 && !/-chat(-|$)/.test(id)) return "openai-effort";

  return "none";
}

/** Whether the reasoning level can be set for this model on this kind of connection. */
export function canSetReasoning(provider: ProviderKind, modelId: string): boolean {
  if (provider === "demo") return false;
  const style = reasoningStyle(modelId);
  if (style === "none") return false;
  // A service's own API only speaks for its own models.
  if (provider === "anthropic") return style.startsWith("claude-");
  if (provider === "gemini") return style.startsWith("gemini-");
  return true;
}
