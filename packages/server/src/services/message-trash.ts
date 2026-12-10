import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { stripHtmlComments } from "@spoon/shared";
import { config } from "../core/config.js";
import { getDb, nowIso } from "../core/db.js";

/*
 * Deleted messages (and single swipes) wait in the room's trash for 30 days, so a slip of the
 * finger can be undone. One delete action is one batch; restoring puts the whole batch back.
 * Picture files are removed only when nothing refers to them any more: not a remaining message,
 * a character, a persona, or a batch still in the trash.
 */

export const TRASH_KEEP_DAYS = 30;

type Row = Record<string, unknown>;

interface TrashPayload {
  messages: Row[];
  swipes: Row[];
}

export interface TrashBatch {
  id: string;
  chatId: string;
  kind: "messages" | "swipe";
  count: number;
  preview: string;
  deletedAt: string;
  expiresAt: string;
}

const ASSET_RE = /\/api\/assets\/([A-Za-z0-9._-]+)/g;

export function assetNamesIn(text: string): string[] {
  return [...text.matchAll(ASSET_RE)].map((m) => m[1]!);
}

function previewOf(text: string): string {
  const clean = stripHtmlComments(text)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[그림]")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean || "(빈 메시지)";
}

function inTransaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function insertRow(table: "messages" | "swipes", row: Row): void {
  const db = getDb();
  // Only columns the table still has: a batch may be older than the current app version.
  const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
    .map((c) => c.name)
    .filter((name) => name in row);
  db.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
    ...cols.map((name) => row[name] as string | number | null)
  );
}

function saveBatch(chatId: string, kind: TrashBatch["kind"], payload: TrashPayload, preview: string): void {
  getDb()
    .prepare("INSERT INTO message_trash (id, chat_id, kind, item_count, preview, payload, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(
      crypto.randomUUID(),
      chatId,
      kind,
      kind === "swipe" ? payload.swipes.length : payload.messages.length,
      preview,
      JSON.stringify(payload),
      nowIso()
    );
}

/** Moves messages of one chat to its trash. Ids from other chats are ignored. Returns how many moved. */
export function trashMessages(chatId: string, messageIds: string[]): number {
  const db = getDb();
  const idsJson = JSON.stringify([...new Set(messageIds)]);
  return inTransaction(() => {
    const messages = db
      .prepare("SELECT * FROM messages WHERE chat_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY seq ASC")
      .all(chatId, idsJson) as Row[];
    if (messages.length === 0) return 0;
    const keptIds = JSON.stringify(messages.map((m) => m.id));
    const swipes = db
      .prepare("SELECT * FROM swipes WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC")
      .all(keptIds) as Row[];
    const first = messages[0]!;
    const firstText = String(swipes.find((s) => s.id === first.active_swipe_id)?.content ?? "");
    saveBatch(chatId, "messages", { messages, swipes }, previewOf(firstText));
    db.prepare("DELETE FROM messages WHERE id IN (SELECT value FROM json_each(?))").run(keptIds);
    return messages.length;
  });
}

/**
 * Moves one swipe of a reply to the trash and shows a neighbouring swipe instead.
 * A reply's only swipe can't go alone: delete the message for that.
 */
export function trashSwipe(swipeId: string): { chatId: string; messageId: string; activeSwipeId: string } | { error: string } {
  const db = getDb();
  const swipe = db.prepare("SELECT * FROM swipes WHERE id = ?").get(swipeId) as Row | undefined;
  if (!swipe) return { error: "답을 찾을 수 없습니다." };
  const msg = db.prepare("SELECT id, chat_id, active_swipe_id FROM messages WHERE id = ?").get(String(swipe.message_id)) as
    | { id: string; chat_id: string; active_swipe_id: string }
    | undefined;
  if (!msg) return { error: "메시지를 찾을 수 없습니다." };
  const siblings = db.prepare("SELECT id FROM swipes WHERE message_id = ? ORDER BY created_at ASC").all(msg.id) as Array<{ id: string }>;
  if (siblings.length <= 1) return { error: "답이 하나뿐이라 메시지를 통째로 지워야 해요." };

  const idx = siblings.findIndex((s) => s.id === swipeId);
  const nextActive = msg.active_swipe_id === swipeId ? (siblings[idx - 1] ?? siblings[idx + 1])!.id : msg.active_swipe_id;
  inTransaction(() => {
    saveBatch(msg.chat_id, "swipe", { messages: [], swipes: [swipe] }, previewOf(String(swipe.content ?? "")));
    db.prepare("DELETE FROM swipes WHERE id = ?").run(swipeId);
    db.prepare("UPDATE messages SET active_swipe_id = ?, updated_at = ? WHERE id = ?").run(nextActive, nowIso(), msg.id);
  });
  return { chatId: msg.chat_id, messageId: msg.id, activeSwipeId: nextActive };
}

function rowToBatch(r: Row): TrashBatch {
  const deletedAt = String(r.deleted_at);
  return {
    id: String(r.id),
    chatId: String(r.chat_id),
    kind: r.kind === "swipe" ? "swipe" : "messages",
    count: Number(r.item_count || 0),
    preview: String(r.preview || ""),
    deletedAt,
    expiresAt: new Date(new Date(deletedAt).getTime() + TRASH_KEEP_DAYS * 86_400_000).toISOString(),
  };
}

export function listTrash(chatId: string): TrashBatch[] {
  purgeExpiredTrash();
  return (getDb().prepare("SELECT * FROM message_trash WHERE chat_id = ? ORDER BY deleted_at DESC").all(chatId) as Row[]).map(rowToBatch);
}

function parsePayload(raw: unknown): TrashPayload {
  try {
    const p = JSON.parse(String(raw)) as Partial<TrashPayload>;
    return { messages: Array.isArray(p.messages) ? p.messages : [], swipes: Array.isArray(p.swipes) ? p.swipes : [] };
  } catch {
    return { messages: [], swipes: [] };
  }
}

/**
 * Puts a batch back. Messages return to their old place; when newer messages have taken those
 * numbers meanwhile, the batch goes to the end of the chat instead (`appended`).
 */
export function restoreTrash(batchId: string): { chatId: string; restored: number; appended: boolean } | { error: string } {
  const db = getDb();
  const row = db.prepare("SELECT * FROM message_trash WHERE id = ?").get(batchId) as Row | undefined;
  if (!row) return { error: "휴지통에서 찾을 수 없어요. 이미 되살렸거나 30일이 지났을 수 있어요." };
  const chatId = String(row.chat_id);
  const payload = parsePayload(row.payload);

  if (row.kind === "swipe") {
    const swipe = payload.swipes[0];
    if (!swipe) return { error: "되살릴 내용이 비어 있어요." };
    const msg = db.prepare("SELECT id FROM messages WHERE id = ?").get(String(swipe.message_id));
    if (!msg) return { error: "이 답이 달려 있던 메시지가 지워져서 되살릴 수 없어요. 그 메시지를 먼저 되살려 주세요." };
    inTransaction(() => {
      insertRow("swipes", swipe);
      db.prepare("DELETE FROM message_trash WHERE id = ?").run(batchId);
    });
    return { chatId, restored: 1, appended: false };
  }

  if (payload.messages.length === 0) return { error: "되살릴 내용이 비어 있어요." };
  const taken = db.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND seq = ? LIMIT 1");
  const appended = payload.messages.some((m) => Boolean(taken.get(chatId, Number(m.seq))));
  inTransaction(() => {
    let nextSeq = Number((db.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM messages WHERE chat_id = ?").get(chatId) as { m: number }).m);
    for (const m of payload.messages) insertRow("messages", appended ? { ...m, seq: ++nextSeq } : m);
    for (const s of payload.swipes) insertRow("swipes", s);
    db.prepare("DELETE FROM message_trash WHERE id = ?").run(batchId);
  });
  return { chatId, restored: payload.messages.length, appended };
}

function assetNamesOfBatch(row: Row): string[] {
  return parsePayload(row.payload).swipes.flatMap((s) => assetNamesIn(String(s.content ?? "")));
}

/** Deletes batches for good and removes their picture files nothing else uses. Returns how many batches went. */
function purgeRows(rows: Row[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const names = rows.flatMap(assetNamesOfBatch);
  const del = db.prepare("DELETE FROM message_trash WHERE id = ?");
  for (const r of rows) del.run(String(r.id));
  removeUnreferencedAssets(names);
  return rows.length;
}

export function purgeTrash(batchId: string): { chatId: string } | null {
  const row = getDb().prepare("SELECT * FROM message_trash WHERE id = ?").get(batchId) as Row | undefined;
  if (!row) return null;
  purgeRows([row]);
  return { chatId: String(row.chat_id) };
}

export function emptyTrash(chatId: string): number {
  return purgeRows(getDb().prepare("SELECT * FROM message_trash WHERE chat_id = ?").all(chatId) as Row[]);
}

export function purgeExpiredTrash(now = Date.now()): number {
  const cutoff = new Date(now - TRASH_KEEP_DAYS * 86_400_000).toISOString();
  return purgeRows(getDb().prepare("SELECT * FROM message_trash WHERE deleted_at < ?").all(cutoff) as Row[]);
}

/** Picture files named in a chat's messages and in its trash (collect before deleting the chat). */
export function assetNamesOfChat(chatId: string): string[] {
  const db = getDb();
  const live = db
    .prepare("SELECT s.content FROM swipes s JOIN messages m ON m.id = s.message_id WHERE m.chat_id = ? AND s.content LIKE '%/api/assets/%'")
    .all(chatId) as Array<{ content: string }>;
  const trashed = db.prepare("SELECT * FROM message_trash WHERE chat_id = ?").all(chatId) as Row[];
  return [...live.flatMap((r) => assetNamesIn(r.content)), ...trashed.flatMap(assetNamesOfBatch)];
}

/**
 * Removes picture files that no row in the database mentions any more. Files are named after their
 * content, so one file can serve many places (a card's avatar, a selfie, a copied chat); every text
 * column of every table is checked, which also covers tables added later.
 */
export function removeUnreferencedAssets(names: string[]): number {
  const unique = [...new Set(names)].filter((n) => /^[A-Za-z0-9._-]+$/.test(n) && n !== "." && n !== "..");
  if (unique.length === 0) return 0;
  const db = getDb();
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map(
    (t) => t.name
  );
  const checks: string[] = [];
  for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all() as Array<{ name: string; type: string }>;
    for (const c of cols) {
      if (/INT|REAL|NUM/i.test(c.type)) continue;
      checks.push(`SELECT 1 FROM "${t}" WHERE instr("${c.name}", ?) > 0 LIMIT 1`);
    }
  }
  const stmts = checks.map((sql) => db.prepare(sql));
  let removed = 0;
  for (const name of unique) {
    if (stmts.some((s) => Boolean(s.get(name)))) continue;
    const file = path.join(config.dataDir, "assets", path.basename(name));
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        removed++;
      }
    } catch {
      // A file we can't remove just stays; nothing depends on it.
    }
  }
  return removed;
}
