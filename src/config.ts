import dotenv from "dotenv";

dotenv.config();

export interface BotConfig {
  botToken: string;
  superAdminIds: number[];
  databaseUrl: string | null;
  dbPath: string;
  webEnabled: boolean;
  webPort: number;
  webHost: string;
  webAdminPassword: string;
  checkCacheTtlSec: number;
}

export function parseAdminIds(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

export function loadConfig(): BotConfig {
  const botToken = process.env.BOT_TOKEN?.trim() ?? "";
  if (!botToken) {
    throw new Error(
      "BOT_TOKEN topilmadi! .env faylida BOT_TOKEN ni kiriting (.env.example ga qarang)."
    );
  }

  const superAdminIds = parseAdminIds(process.env.ADMIN_IDS);
  const databaseUrl = process.env.DATABASE_URL?.trim() || null;
  const dbPath = process.env.DB_PATH?.trim() || "data/bot.db";
  const webEnabled = (process.env.WEB_ENABLED ?? "true").toLowerCase() !== "false";
  const webPort = Number(process.env.PORT ?? process.env.WEB_PORT ?? 3000) || 3000;
  const webHost =
    process.env.WEB_HOST?.trim() || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
  const webAdminPassword = process.env.WEB_ADMIN_PASSWORD?.trim() || "admin123";
  const checkCacheTtlSec = Math.max(0, Number(process.env.CHECK_CACHE_TTL_SEC ?? 30) || 0);

  return {
    botToken,
    superAdminIds,
    databaseUrl,
    dbPath,
    webEnabled,
    webPort,
    webHost,
    webAdminPassword,
    checkCacheTtlSec,
  };
}
