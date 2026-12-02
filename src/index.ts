import { Bot } from "grammy";
import { AdminPanelController } from "./bot/adminPanel.js";
import { registerBotHandlers } from "./bot/handlers.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { BotRepository } from "./db/repositories.js";
import { SubscriptionService, TelegramGateway } from "./services/subscription.js";
import { WebAdminServer } from "./web/server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = await openDatabase({
    databaseUrl: config.databaseUrl,
    dbPath: config.dbPath,
  });
  console.log(
    db.dialect === "postgres"
      ? "🐘 Baza: PostgreSQL (Neon) ulandi"
      : `💾 Baza: SQLite (${config.dbPath})`
  );
  const repo = new BotRepository(db);

  if (config.superAdminIds.length > 0) {
    await repo.syncSuperAdmins(config.superAdminIds);
  } else {
    console.warn(
      "⚠️ Diqqat: ADMIN_IDS .env da ko'rsatilmagan. Botga /myid yuborib ID ingizni oling va ADMIN_IDS ga yozing."
    );
  }

  const bot = new Bot(config.botToken);

  const gateway: TelegramGateway = {
    getChatMember: (chatId, userId) => bot.api.getChatMember(chatId, userId),
    getChat: (chatId) => bot.api.getChat(chatId),
    deleteMessage: async (chatId, messageId) => {
      await bot.api.deleteMessage(chatId, messageId);
    },
    sendMessage: (chatId, text, options) =>
      bot.api.sendMessage(chatId, text, {
        parse_mode: options?.parse_mode,
        reply_markup: options?.reply_markup,
        link_preview_options: options?.disable_web_page_preview
          ? { is_disabled: true }
          : undefined,
      }),
    restrictChatMember: async (chatId, userId, permissions) => {
      await bot.api.restrictChatMember(chatId, userId, permissions, {
        use_independent_chat_permissions: true,
      });
    },
    exportChatInviteLink: (chatId) => bot.api.exportChatInviteLink(chatId),
  };

  const subscription = new SubscriptionService(
    repo,
    gateway,
    config.checkCacheTtlSec
  );
  const adminPanel = new AdminPanelController(repo);

  registerBotHandlers(bot, repo, subscription, adminPanel);

  bot.catch((err) => {
    console.error("Bot xatoligi:", err.error);
    void repo.addLog({
      eventType: "error",
      details: err.error instanceof Error ? err.error.message : String(err.error),
    });
  });

  await bot.init();
  console.log(`🤖 Bot tayyor: @${bot.botInfo.username} (ID: ${bot.botInfo.id})`);

  await bot.api.setMyCommands([
    { command: "start", description: "Botni ishga tushirish" },
    { command: "admin", description: "Admin panelni ochish" },
    { command: "myid", description: "Telegram ID ni ko'rish" },
  ]);

  let webServer: WebAdminServer | null = null;
  if (config.webEnabled) {
    webServer = new WebAdminServer({
      host: config.webHost,
      port: config.webPort,
      password: config.webAdminPassword,
      repo,
      api: bot.api,
      botId: bot.botInfo.id,
    });
    const bound = await webServer.start();
    console.log(`🌐 Web Admin Panel: http://${bound.host}:${bound.port}`);
  }

  const shutdown = async () => {
    console.log("🛑 Bot to'xtatilmoqda...");
    subscription.dispose();
    await bot.stop();
    if (webServer) await webServer.stop();
    await db.close();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await bot.start({
    allowed_updates: [
      "message",
      "edited_message",
      "callback_query",
      "my_chat_member",
      "chat_member",
    ],
    onStart: () => {
      console.log("✅ Bot ishga tushdi va xabarlarni kutmoqda...");
    },
  });
}

main().catch((err) => {
  console.error("Ishga tushirishda xatolik:", err);
  process.exit(1);
});
