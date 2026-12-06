import { regexRulesFor, type Chat, type Preset, type RegexRule } from "@spoon/shared";

/** The preset a room uses: its own pick, else the default preset for its mode (as the server does). */
export function roomPresetId(chat: Pick<Chat, "presetId" | "mode"> | null | undefined, presets: Preset[]): string | null {
  if (!chat) return null;
  if (chat.presetId && presets.some((p) => p.id === chat.presetId)) return chat.presetId;
  return presets.find((p) => p.mode === chat.mode && p.isDefault)?.id ?? null;
}

type Role = "user" | "assistant" | "system";

/**
 * The on-screen rules for each message of one room. The same list object comes back for messages
 * that get the same rules, so message bubbles don't redo their regex work on every render.
 */
export function displayRulesForRoom(rules: RegexRule[], presetId: string | null): (role: Role, depth: number) => RegexRule[] {
  const base = regexRulesFor(rules, { use: "display", presetId });
  // Past the deepest limit any rule names, every deeper message gets the same rules.
  const cap = base.reduce((m, r) => Math.max(m, (r.minDepth ?? -1) + 1, (r.maxDepth ?? -1) + 1), 0);
  const cache = new Map<string, RegexRule[]>();
  return (role, depth) => {
    const d = Math.min(Math.max(0, depth), cap);
    const key = `${role}:${d}`;
    let hit = cache.get(key);
    if (!hit) {
      hit = regexRulesFor(base, { use: "display", role, depth: d });
      cache.set(key, hit);
    }
    return hit;
  };
}
