import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";

const LEGACY_WARNING_TEMPLATE = [
  "🚫 Hurmatli {user}, guruhda yozish uchun quyidagi kanal va guruhlarga obuna bo'lishingiz shart!",
  "",
  "{channels}",
  "",
  "👇 Obuna bo'lgach, <b>«✅ Tekshirish»</b> tugmasini bosing. Ungacha xabar yoza olmaysiz.",
].join("\n");

export const DEFAULT_WARNING_TEMPLATE =
  "❗️ {user}, yozish uchun avval obuna bo'ling!";

export type DbDialect = "sqlite" | "postgres";
export type SqlParam = string | number | null;

export interface DatabaseClient {
  readonly dialect: DbDialect;
  all<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  run(sql: string, params?: SqlParam[]): Promise<{ rowCount: number }>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export function toPgPlaceholders(sql: string): string {
  let index = 1;
  let inSingleQuote = false;
  let out = "";

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }

    if (ch === "?" && !inSingleQuote) {
      out += `$${index++}`;
    } else {
      out += ch;
    }
  }

  return out;
}

class SqliteClient implements DatabaseClient {
  readonly dialect: DbDialect = "sqlite";

  constructor(private readonly db: DatabaseSync) {}

  async all<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T | undefined> {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ rowCount: number }> {
    const res = this.db.prepare(sql).run(...params);
    return { rowCount: Number(res.changes ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PgClient implements DatabaseClient {
  readonly dialect: DbDialect = "postgres";

  constructor(private readonly pool: Pool) {}

  async all<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    const res = await this.pool.query(toPgPlaceholders(sql), params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T | undefined> {
    const res = await this.pool.query(toPgPlaceholders(sql), params);
    return res.rows[0] as T | undefined;
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ rowCount: number }> {
    const res = await this.pool.query(toPgPlaceholders(sql), params);
    return { rowCount: res.rowCount ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export async function openDatabase(
  options: string | { databaseUrl?: string | null; dbPath?: string }
): Promise<DatabaseClient> {
  const databaseUrl =
    typeof options === "string" ? null : options.databaseUrl?.trim() || null;
  const dbPath =
    typeof options === "string" ? options : options.dbPath?.trim() || "data/bot.db";

  let client: DatabaseClient;

  if (databaseUrl) {
    const isLocal =
      databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 10,
    });
    await pool.query("SELECT 1");
    client = new PgClient(pool);
  } else {
    if (dbPath !== ":memory:") {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }

    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    client = new SqliteClient(db);
  }

  await runMigrations(client);
  return client;
}

async function runMigrations(db: DatabaseClient): Promise<void> {
  const intIdType = db.dialect === "postgres" ? "BIGINT" : "INTEGER";
  const autoIdType =
    db.dialect === "postgres"
      ? "SERIAL PRIMARY KEY"
      : "INTEGER PRIMARY KEY AUTOINCREMENT";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      user_id ${intIdType} PRIMARY KEY,
      username TEXT,
      full_name TEXT,
      is_super INTEGER NOT NULL DEFAULT 0,
      added_by ${intIdType},
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS required_targets (
      id ${autoIdType},
      chat_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      username TEXT,
      invite_link TEXT,
      chat_type TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      bot_is_admin INTEGER NOT NULL DEFAULT 1,
      added_by ${intIdType},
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
      user_id ${intIdType} NOT NULL,
      full_name TEXT,
      username TEXT,
      warning_message_id ${intIdType},
      last_warned_at TEXT NOT NULL,
      is_muted INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (group_chat_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id ${autoIdType},
      event_type TEXT NOT NULL,
      group_chat_id TEXT,
      user_id ${intIdType},
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stats (
      key TEXT PRIMARY KEY,
      value ${intIdType} NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_restricted_user ON restricted_users(user_id, is_muted);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);

  const defaults: Array<[string, string]> = [
    ["enforcement_mode", "mute_and_delete"],
    ["warning_template", DEFAULT_WARNING_TEMPLATE],
    ["auto_delete_seconds", "120"],
    ["warn_on_join", "true"],
  ];
  for (const [k, v] of defaults) {
    await db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
      [k, v]
    );
  }

  await db.run(
    "UPDATE settings SET value = ? WHERE key = 'warning_template' AND value = ?",
    [DEFAULT_WARNING_TEMPLATE, LEGACY_WARNING_TEMPLATE]
  );

  for (const key of [
    "blocked_messages",
    "muted_users",
    "verified_users",
    "auto_unmuted_users",
  ]) {
    await db.run(
      "INSERT INTO stats (key, value) VALUES (?, 0) ON CONFLICT (key) DO NOTHING",
      [key]
    );
  }
}
