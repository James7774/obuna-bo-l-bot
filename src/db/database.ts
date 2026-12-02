import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const LEGACY_WARNING_TEMPLATE = [
  "🚫 Hurmatli {user}, guruhda yozish uchun quyidagi kanal va guruhlarga obuna bo'lishingiz shart!",
  "",
  "{channels}",
  "",
  "👇 Obuna bo'lgach, <b>«✅ Tekshirish»</b> tugmasini bosing. Ungacha xabar yoza olmaysiz.",
].join("\n");

export const DEFAULT_WARNING_TEMPLATE =
  "❗️ {user}, yozish uchun avval obuna bo'ling!";

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  runMigrations(db);
  return db;
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      user_id INTEGER PRIMARY KEY,
      username TEXT,
      full_name TEXT,
      is_super INTEGER NOT NULL DEFAULT 0,
      added_by INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS required_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      username TEXT,
      invite_link TEXT,
      chat_type TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      bot_is_admin INTEGER NOT NULL DEFAULT 1,
      added_by INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS managed_groups (
      chat_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      username TEXT,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      use_global_targets INTEGER NOT NULL DEFAULT 1,
      bot_is_admin INTEGER NOT NULL DEFAULT 0,
      can_delete_messages INTEGER NOT NULL DEFAULT 0,
      can_restrict_members INTEGER NOT NULL DEFAULT 0,
      member_status TEXT NOT NULL DEFAULT 'member',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_targets (
      group_chat_id TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      PRIMARY KEY (group_chat_id, target_id),
      FOREIGN KEY (group_chat_id) REFERENCES managed_groups(chat_id) ON DELETE CASCADE,
      FOREIGN KEY (target_id) REFERENCES required_targets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS restricted_users (
      group_chat_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      full_name TEXT,
      username TEXT,
      warning_message_id INTEGER,
      last_warned_at TEXT NOT NULL,
      is_muted INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (group_chat_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      group_chat_id TEXT,
      user_id INTEGER,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stats (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_restricted_user ON restricted_users(user_id, is_muted);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);

  const insertSetting = db.prepare(
    "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)"
  );
  insertSetting.run("enforcement_mode", "mute_and_delete");
  insertSetting.run("warning_template", DEFAULT_WARNING_TEMPLATE);
  db.prepare(
    "UPDATE settings SET value = ? WHERE key = 'warning_template' AND value = ?"
  ).run(DEFAULT_WARNING_TEMPLATE, LEGACY_WARNING_TEMPLATE);
  insertSetting.run("auto_delete_seconds", "120");
  insertSetting.run("warn_on_join", "true");

  const insertStat = db.prepare(
    "INSERT OR IGNORE INTO stats (key, value) VALUES (?, 0)"
  );
  insertStat.run("blocked_messages");
  insertStat.run("muted_users");
  insertStat.run("verified_users");
  insertStat.run("auto_unmuted_users");
}
