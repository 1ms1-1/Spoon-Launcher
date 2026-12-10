import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

let dbInstance: DatabaseSync | null = null;

export function getDb(dbPath?: string): DatabaseSync {
  if (dbInstance && !dbPath) return dbInstance;
  const resolved = dbPath ?? path.join(config.dataDir, "spoon.db");
  if (resolved !== ":memory:") {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const db = new DatabaseSync(resolved);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  if (!dbPath) dbInstance = db;
  return db;
}

export function resetDbForTests(db: DatabaseSync): void {
  dbInstance = db;
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL,
      base_url TEXT NOT NULL DEFAULT '',
      api_key_enc TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_configs (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      input_price_per_m REAL NOT NULL DEFAULT 0,
      output_price_per_m REAL NOT NULL DEFAULT 0,
      context_length INTEGER NOT NULL DEFAULT 128000,
      is_default_chat INTEGER NOT NULL DEFAULT 0,
      is_default_memory INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS personas (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      personality TEXT NOT NULL DEFAULT '',
      scenario TEXT NOT NULL DEFAULT '',
      first_message TEXT NOT NULL DEFAULT '',
      alternate_greetings TEXT NOT NULL DEFAULT '[]',
      example_dialogue TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL DEFAULT '',
      creator_notes TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      avatar_url TEXT,
      accent_color TEXT NOT NULL DEFAULT '#355070',
      default_mode TEXT NOT NULL DEFAULT 'rp',
      favorite INTEGER NOT NULL DEFAULT 0,
      translated_name TEXT,
      translated_tagline TEXT,
      translated_description TEXT,
      translated_first_message TEXT,
      use_translation INTEGER NOT NULL DEFAULT 0,
      raw_card_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lorebooks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      character_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
      global_enabled INTEGER NOT NULL DEFAULT 0,
      raw_settings TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lorebook_entries (
      id TEXT PRIMARY KEY,
      lorebook_id TEXT NOT NULL REFERENCES lorebooks(id) ON DELETE CASCADE,
      keys TEXT NOT NULL DEFAULT '[]',
      secondary_keys TEXT NOT NULL DEFAULT '[]',
      content TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      constant INTEGER NOT NULL DEFAULT 0,
      position TEXT NOT NULL DEFAULT 'after_char',
      sort_order INTEGER NOT NULL DEFAULT 100,
      sticky INTEGER NOT NULL DEFAULT 0,
      cooldown INTEGER NOT NULL DEFAULT 0,
      delay INTEGER NOT NULL DEFAULT 0,
      raw_extra TEXT
    );

    CREATE TABLE IF NOT EXISTS presets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'rp',
      temperature REAL NOT NULL DEFAULT 0.85,
      top_p REAL NOT NULL DEFAULT 0.95,
      max_tokens INTEGER NOT NULL DEFAULT 2048,
      context_limit INTEGER NOT NULL DEFAULT 32768,
      blocks TEXT NOT NULL DEFAULT '[]',
      is_default INTEGER NOT NULL DEFAULT 0,
      raw_original TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      global_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS regex_rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      pattern TEXT NOT NULL,
      replacement TEXT NOT NULL DEFAULT '',
      flags TEXT NOT NULL DEFAULT 'g',
      scope TEXT NOT NULL DEFAULT 'display',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'rp',
      persona_id TEXT REFERENCES personas(id) ON DELETE SET NULL,
      preset_id TEXT REFERENCES presets(id) ON DELETE SET NULL,
      model_config_id TEXT REFERENCES model_configs(id) ON DELETE SET NULL,
      user_note TEXT NOT NULL DEFAULT '',
      memory_enabled INTEGER NOT NULL DEFAULT 1,
      max_output_boost INTEGER NOT NULL DEFAULT 0,
      draft TEXT NOT NULL DEFAULT '',
      parent_chat_id TEXT,
      branch_from_seq INTEGER,
      unread_count INTEGER NOT NULL DEFAULT 0,
      message_count INTEGER NOT NULL DEFAULT 0,
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_message_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      active_swipe_id TEXT NOT NULL,
      reply_to_id TEXT,
      reactions TEXT NOT NULL DEFAULT '[]',
      bookmarked INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      is_proactive INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_chat_seq ON messages(chat_id, seq);

    CREATE TABLE IF NOT EXISTS swipes (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      model_name TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_swipes_message ON swipes(message_id);

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'short',
      from_seq INTEGER NOT NULL DEFAULT 0,
      to_seq INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memories_chat ON memories(chat_id);

    CREATE TABLE IF NOT EXISTS proactive_rooms (
      chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0,
      wait_minutes INTEGER NOT NULL DEFAULT 30,
      daily_cap INTEGER NOT NULL DEFAULT 3,
      quiet_start_hour INTEGER NOT NULL DEFAULT 23,
      quiet_end_hour INTEGER NOT NULL DEFAULT 8,
      max_unanswered INTEGER NOT NULL DEFAULT 2,
      next_at TEXT,
      day_key TEXT,
      day_count INTEGER NOT NULL DEFAULT 0,
      unanswered INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger (
      id TEXT PRIMARY KEY,
      chat_id TEXT,
      message_id TEXT,
      purpose TEXT NOT NULL DEFAULT 'chat',
      model_name TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_created ON ledger(created_at);

    CREATE TABLE IF NOT EXISTS chat_user_notes (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      note_id TEXT NOT NULL REFERENCES user_notes(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (chat_id, note_id)
    );

    CREATE TABLE IF NOT EXISTS ui_components (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tag_name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'html',
      description TEXT NOT NULL DEFAULT '',
      prompt_guide TEXT NOT NULL DEFAULT '',
      template_code TEXT NOT NULL DEFAULT '',
      global_enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_ui_components (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      component_id TEXT NOT NULL REFERENCES ui_components(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (chat_id, component_id)
    );

    CREATE TABLE IF NOT EXISTS room_setups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'rp',
      is_default INTEGER NOT NULL DEFAULT 0,
      persona_id TEXT,
      preset_id TEXT,
      model_config_id TEXT,
      enabled_note_ids TEXT NOT NULL DEFAULT '[]',
      user_note TEXT NOT NULL DEFAULT '',
      memory_enabled INTEGER NOT NULL DEFAULT 1,
      max_output_boost INTEGER NOT NULL DEFAULT 0,
      choice_mode INTEGER NOT NULL DEFAULT 0,
      proactive_enabled INTEGER NOT NULL DEFAULT 0,
      proactive_wait_minutes INTEGER NOT NULL DEFAULT 30,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe additive column migrations for existing DBs
  const charCols = db.prepare("PRAGMA table_info(characters)").all() as Array<{ name: string }>;
  if (!charCols.some((c) => c.name === "archived")) {
    db.exec("ALTER TABLE characters ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;");
  }
  const chatCols = db.prepare("PRAGMA table_info(chats)").all() as Array<{ name: string }>;
  if (!chatCols.some((c) => c.name === "choice_mode")) {
    db.exec("ALTER TABLE chats ADD COLUMN choice_mode INTEGER NOT NULL DEFAULT 0;");
  }
  if (!chatCols.some((c) => c.name === "scene_board")) {
    db.exec("ALTER TABLE chats ADD COLUMN scene_board TEXT NOT NULL DEFAULT '{}';");
  }
  // Studio "AI 제작 상담실" conversations, one per card ("new" for a card not saved yet),
  // plus the cached summary of turns that fell out of the AI's recent-turn window.
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_consults (
      session_key TEXT PRIMARY KEY,
      messages TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      summary_count INTEGER NOT NULL DEFAULT 0,
      summary_hash TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);
  // When the room was pinned to the top of the recent-chat list (NULL = not pinned).
  if (!chatCols.some((c) => c.name === "pinned_at")) {
    db.exec("ALTER TABLE chats ADD COLUMN pinned_at TEXT;");
  }
  const presetCols = db.prepare("PRAGMA table_info(presets)").all() as Array<{ name: string }>;
  if (!presetCols.some((c) => c.name === "choice_blocks")) {
    db.exec("ALTER TABLE presets ADD COLUMN choice_blocks TEXT NOT NULL DEFAULT '[]';");
  }
  if (!presetCols.some((c) => c.name === "choice_values")) {
    db.exec("ALTER TABLE presets ADD COLUMN choice_values TEXT NOT NULL DEFAULT '{}';");
  }
  const memCols = db.prepare("PRAGMA table_info(memories)").all() as Array<{ name: string }>;
  if (!memCols.some((c) => c.name === "archived")) {
    db.exec("ALTER TABLE memories ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;");
  }
  if (!memCols.some((c) => c.name === "source")) {
    db.exec("ALTER TABLE memories ADD COLUMN source TEXT NOT NULL DEFAULT 'auto';");
  }
  // The model's reasoning ("thinking") text for a reply, shown only when the user unlocks it.
  const swipeCols = db.prepare("PRAGMA table_info(swipes)").all() as Array<{ name: string }>;
  if (!swipeCols.some((c) => c.name === "reasoning")) {
    db.exec("ALTER TABLE swipes ADD COLUMN reasoning TEXT NOT NULL DEFAULT '';");
  }
  // Foreign-language replies: the room's output language ('' = Korean) and each reply's
  // Korean translation as JSON ({text, from, at, model} or {error, from, at}). The AI is always
  // sent the original text, never the translation.
  if (!chatCols.some((c) => c.name === "output_lang")) {
    db.exec("ALTER TABLE chats ADD COLUMN output_lang TEXT NOT NULL DEFAULT '';");
  }
  if (!swipeCols.some((c) => c.name === "translation")) {
    db.exec("ALTER TABLE swipes ADD COLUMN translation TEXT;");
  }
  // Lorebooks switched on for just this room (JSON array of lorebook ids), on top of global and
  // character lorebooks.
  if (!chatCols.some((c) => c.name === "lorebook_ids")) {
    db.exec("ALTER TABLE chats ADD COLUMN lorebook_ids TEXT NOT NULL DEFAULT '[]';");
  }
  // Regex rules brought in from a file are kept together in a group, which can be tied to one preset.
  // placement: which messages (all / ai / user); min/max depth: how far up from the newest message.
  const regexCols = db.prepare("PRAGMA table_info(regex_rules)").all() as Array<{ name: string }>;
  const addRegexCol = (name: string, def: string) => {
    if (!regexCols.some((c) => c.name === name)) db.exec(`ALTER TABLE regex_rules ADD COLUMN ${name} ${def};`);
  };
  addRegexCol("group_name", "TEXT NOT NULL DEFAULT ''");
  addRegexCol("preset_id", "TEXT");
  addRegexCol("placement", "TEXT NOT NULL DEFAULT 'all'");
  addRegexCol("min_depth", "INTEGER");
  addRegexCol("max_depth", "INTEGER");
  addRegexCol("sort_order", "INTEGER NOT NULL DEFAULT 0");
  // Appearance for illustrations and selfies (English tags or a short description).
  const personaCols = db.prepare("PRAGMA table_info(personas)").all() as Array<{ name: string }>;
  if (!personaCols.some((c) => c.name === "appearance")) {
    db.exec("ALTER TABLE personas ADD COLUMN appearance TEXT NOT NULL DEFAULT '';");
  }
  if (!charCols.some((c) => c.name === "appearance")) {
    db.exec("ALTER TABLE characters ADD COLUMN appearance TEXT NOT NULL DEFAULT '';");
  }
  // Deleted messages and swipes, kept for 30 days so they can be put back. One row is one delete
  // action; payload holds the message and swipe rows as they were ({messages, swipes}).
  db.exec(`
    CREATE TABLE IF NOT EXISTS message_trash (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'messages',
      item_count INTEGER NOT NULL DEFAULT 0,
      preview TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_message_trash_chat ON message_trash(chat_id, deleted_at);
  `);
}

export function nowIso(): string {
  return new Date().toISOString();
}
