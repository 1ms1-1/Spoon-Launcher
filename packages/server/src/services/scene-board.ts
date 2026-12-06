import crypto from "node:crypto";
import { sceneBoardSchema, type SceneBoard } from "@spoon/shared";

export function parseSceneBoard(raw: unknown): SceneBoard {
  if (!raw) return sceneBoardSchema.parse({});
  if (typeof raw === "string") {
    try {
      return sceneBoardSchema.parse(JSON.parse(raw));
    } catch {
      return sceneBoardSchema.parse({});
    }
  }
  try {
    return sceneBoardSchema.parse(raw);
  } catch {
    return sceneBoardSchema.parse({});
  }
}

function calcDiffDays(fromIso: string, toIso: string): number | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromIso.trim());
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toIso.trim());
  if (!a || !b) return null;
  const t1 = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const t2 = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((t2 - t1) / 86400000);
}

export function formatSceneBoardForPrompt(board: SceneBoard): string {
  if (!board.enabled) return "";
  const lines: string[] = [];

  if (board.useScene) {
    const headParts: string[] = [];
    if (board.storyDate.trim()) headParts.push(`날짜: ${board.storyDate.trim()}`);
    if (board.timeLabel.trim()) headParts.push(`시각: ${board.timeLabel.trim()}`);
    if (board.location.trim()) headParts.push(`장소: ${board.location.trim()}`);
    if (headParts.length > 0) lines.push(`[현재 장면] ${headParts.join(" · ")}`);
    if (board.situation.trim()) lines.push(`[상황] ${board.situation.trim()}`);
  }

  if (board.useCalendar && board.events.length > 0) {
    const upcoming: string[] = [];
    for (const ev of board.events) {
      if (ev.done || !ev.title.trim()) continue;
      if (board.storyDate.trim()) {
        const diff = calcDiffDays(board.storyDate, ev.date);
        if (diff !== null && diff >= 0 && diff <= 3) {
          upcoming.push(`${diff === 0 ? "D-Day" : `D-${diff}`} (${ev.date}) ${ev.title.trim()}`);
        }
      } else {
        upcoming.push(`${ev.date ? `(${ev.date}) ` : ""}${ev.title.trim()}`);
      }
    }
    if (upcoming.length > 0) {
      lines.push(`[다가오는 일정] ${upcoming.join(" / ")}`);
    }
  }

  if (board.useCast) {
    const present = board.cast.filter((c) => c.inScene && c.name.trim());
    if (present.length > 0) {
      lines.push("[현재 장면 인물 · 차림새 · 관계]");
      for (const c of present) {
        const parts: string[] = [c.role.trim() ? `${c.name.trim()}(${c.role.trim()})` : c.name.trim()];
        if (c.outfit.trim()) parts.push(`차림새: ${c.outfit.trim()}`);
        if (c.condition.trim()) parts.push(`상태/상처: ${c.condition.trim()}`);
        if (c.relation.trim()) parts.push(`관계: ${c.relation.trim()}`);
        lines.push(`- ${parts.join(" | ")}`);
      }
    }
  }

  if (board.usePromises) {
    const open = board.promises.filter((p) => !p.done && p.text.trim());
    if (open.length > 0) {
      lines.push("[열린 약속 · 할 일]");
      for (const p of open) {
        lines.push(`- ${p.text.trim()}${p.dueLabel.trim() ? ` (${p.dueLabel.trim()})` : ""}`);
      }
    }
  }

  if (lines.length === 0) return "";
  return `<scene_board>\n${lines.join("\n")}\n</scene_board>`;
}

export interface BoardPatchPayload {
  storyDate?: string;
  timeLabel?: string;
  location?: string;
  situation?: string;
  castUpdates?: Array<{
    name: string;
    role?: string;
    inScene?: boolean;
    outfit?: string;
    condition?: string;
    relation?: string;
  }>;
  newPromises?: Array<{ text: string; dueLabel?: string }>;
  resolvedPromises?: string[];
}

export function mergeSceneBoardPatch(current: SceneBoard, patch: BoardPatchPayload | null | undefined): SceneBoard {
  if (!patch || !current.enabled || !current.autoSyncWithSummary) return current;
  const next: SceneBoard = {
    ...current,
    events: [...current.events],
    cast: current.cast.map((c) => ({ ...c })),
    promises: current.promises.map((p) => ({ ...p })),
  };

  if (next.useScene) {
    if (typeof patch.storyDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(patch.storyDate.trim())) {
      next.storyDate = patch.storyDate.trim();
    }
    if (typeof patch.timeLabel === "string" && patch.timeLabel.trim()) {
      next.timeLabel = patch.timeLabel.trim().slice(0, 40);
    }
    if (typeof patch.location === "string" && patch.location.trim()) {
      next.location = patch.location.trim().slice(0, 80);
    }
    if (typeof patch.situation === "string" && patch.situation.trim()) {
      next.situation = patch.situation.trim().slice(0, 160);
    }
  }

  if (next.useCast && Array.isArray(patch.castUpdates)) {
    for (const u of patch.castUpdates) {
      const cleanName = String(u?.name || "").trim();
      if (!cleanName) continue;
      const existing = next.cast.find((c) => c.name.trim().toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        if (typeof u.inScene === "boolean") existing.inScene = u.inScene;
        if (typeof u.role === "string" && u.role.trim()) existing.role = u.role.trim().slice(0, 40);
        if (typeof u.outfit === "string" && u.outfit.trim()) existing.outfit = u.outfit.trim().slice(0, 120);
        if (typeof u.condition === "string" && u.condition.trim()) existing.condition = u.condition.trim().slice(0, 120);
        if (typeof u.relation === "string" && u.relation.trim()) existing.relation = u.relation.trim().slice(0, 120);
      } else if (next.cast.length < 16) {
        next.cast.push({
          id: crypto.randomUUID(),
          name: cleanName.slice(0, 40),
          role: String(u.role || "").trim().slice(0, 40),
          inScene: typeof u.inScene === "boolean" ? u.inScene : true,
          outfit: String(u.outfit || "").trim().slice(0, 120),
          condition: String(u.condition || "").trim().slice(0, 120),
          relation: String(u.relation || "").trim().slice(0, 120),
        });
      }
    }
  }

  if (next.usePromises) {
    if (Array.isArray(patch.resolvedPromises)) {
      for (const kw of patch.resolvedPromises) {
        const needle = String(kw || "").trim().toLowerCase();
        if (needle.length < 2) continue;
        for (const p of next.promises) {
          if (!p.done && p.text.toLowerCase().includes(needle)) {
            p.done = true;
          }
        }
      }
    }
    if (Array.isArray(patch.newPromises)) {
      for (const np of patch.newPromises) {
        const txt = String(np?.text || "").trim();
        if (!txt) continue;
        const dup = next.promises.some((p) => !p.done && p.text.trim().toLowerCase() === txt.toLowerCase());
        if (!dup && next.promises.length < 24) {
          next.promises.push({
            id: crypto.randomUUID(),
            text: txt.slice(0, 140),
            dueLabel: String(np.dueLabel || "").trim().slice(0, 40),
            done: false,
          });
        }
      }
    }
  }

  return next;
}
