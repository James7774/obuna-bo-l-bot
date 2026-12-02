import { Bot, Context, InlineKeyboard } from "grammy";
import { BotRepository } from "../db/repositories.js";
import {
  escapeHtml,
  getTargetUrl,
  isSubscribedMember,
  SubscriptionService,
} from "../services/subscription.js";
import { AdminPanelController } from "./adminPanel.js";

export function registerBotHandlers(
  bot: Bot,
  repo: BotRepository,
  subscription: SubscriptionService,
  adminPanel: AdminPanelController
): void {
  // /myid — helpful for obtaining Telegram User ID or Chat ID
  bot.command("myid", async (ctx) => {
    const userId = ctx.from?.id;
    const chatId = ctx.chat?.id;
    await ctx.reply(
      [
        `👤 Sizning ID: <code>${userId ?? "noma'lum"}</code>`,
        `💬 Chat ID: <code>${chatId ?? "noma'lum"}</code>`,
      ].join("\n"),
      { parse_mode: "HTML" }
    );
  });

  // /admin — open inline Admin Panel
  bot.command("admin", async (ctx) => {
    if (!ctx.from) return;

    if (ctx.chat?.type !== "private") {
      if (await repo.isAdmin(ctx.from.id)) {
        const kb = new InlineKeyboard().url(
          "🔐 Admin panelni ochish",
          `https://t.me/${ctx.me.username}?start=admin`
        );
        await ctx.reply("Admin panelni shaxsiy chatda oching:", { reply_markup: kb });
      }
      return;
    }

    if (!(await repo.isAdmin(ctx.from.id))) {
      await ctx.reply(
        `⛔ Sizda admin huquqi yo'q.\nSizning ID: <code>${ctx.from.id}</code>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await repo.upsertAdmin({
      userId: ctx.from.id,
      username: ctx.from.username ?? null,
      fullName: ctx.from.first_name ?? null,
    });
    await adminPanel.openDashboard(ctx);
  });

  // /start — admin panel shortcut or user subscription verification
  bot.command("start", async (ctx) => {
    if (!ctx.from || ctx.chat?.type !== "private") return;

    const payload = ctx.match?.trim() ?? "";

    if (payload === "admin" && (await repo.isAdmin(ctx.from.id))) {
      await adminPanel.openDashboard(ctx);
      return;
    }

    // Check if user has any restricted groups and verify them automatically
    const verification = await subscription.verifyAllRestrictedForUser(
      ctx.from.id,
      ctx.from.first_name
    );

    if (verification.unmutedGroups.length > 0 && verification.stillMissing.length === 0) {
      await ctx.reply(
        `✅ Tabriklaymiz! Obunangiz tasdiqlandi.\nEndi quyidagi guruh(lar)da bemalol yozishingiz mumkin:\n• <b>${verification.unmutedGroups
          .map(escapeHtml)
          .join("</b>\n• <b>")}</b>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    if (verification.stillMissing.length > 0) {
      const first = verification.stillMissing[0];
      const kb = new InlineKeyboard();
      for (const m of first.missing) {
        const url = getTargetUrl(m);
        if (url) kb.url(`📢 ${m.title}`, url).row();
      }
      kb.text("✅ Tekshirish (A'zo bo'ldim)", `verify:${first.groupChatId}:${ctx.from.id}`);

      await ctx.reply(
        [
          `🚫 <b>${escapeHtml(first.groupTitle)}</b> guruhida yozish uchun quyidagi kanallarga obuna bo'lishingiz shart:`,
          "",
          ...first.missing.map((m, i) => `${i + 1}. ❌ <b>${escapeHtml(m.title)}</b>`),
          "",
          "Obuna bo'lgach, <b>«✅ Tekshirish»</b> tugmasini bosing.",
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kb }
      );
      return;
    }

    if (await repo.isAdmin(ctx.from.id)) {
      await repo.upsertAdmin({
        userId: ctx.from.id,
        username: ctx.from.username ?? null,
        fullName: ctx.from.first_name ?? null,
      });
      await adminPanel.openDashboard(ctx);
      return;
    }

    const targets = await repo.listTargets(true);
    if (targets.length === 0) {
      await ctx.reply(
        `Assalomu alaykum, <b>${escapeHtml(ctx.from.first_name)}</b>!\nMen guruhlarda majburiy obunani tekshiruvchi botman.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const kb = new InlineKeyboard();
    for (const t of targets) {
      const url = getTargetUrl(t);
      if (url) kb.url(`📢 ${t.title}`, url).row();
    }

    await ctx.reply(
      [
        `Assalomu alaykum, <b>${escapeHtml(ctx.from.first_name)}</b>!`,
        "",
        "Guruhlarda yozish uchun quyidagi kanallarga obuna bo'lishingiz kerak:",
      ].join("\n"),
      { parse_mode: "HTML", reply_markup: kb }
    );
  });

  // Track bot's own membership / admin status changes in groups and channels
  bot.on("my_chat_member", async (ctx) => {
    const update = ctx.myChatMember;
    const chat = update.chat;
    const chatId = String(chat.id);
    const newMember = update.new_chat_member;
    const oldMember = update.old_chat_member;

    if (chat.type === "channel") {
      const target = await repo.getTargetByChatId(chatId);
      if (target) {
        const isAdmin =
          newMember.status === "administrator" || newMember.status === "creator";
        await repo.updateTargetBotAdminStatus(chatId, isAdmin);
        await repo.addLog({
          eventType: "group_update",
          groupChatId: chatId,
          details: `Majburiy kanalda bot holati o'zgardi: ${chat.title ?? chatId} -> ${newMember.status}`,
        });
      }
      return;
    }

    if (chat.type === "group" || chat.type === "supergroup") {
      const botIsAdmin =
        newMember.status === "administrator" || newMember.status === "creator";
      const canDeleteMessages =
        newMember.status === "creator" ||
        (newMember.status === "administrator" &&
          Boolean(newMember.can_delete_messages));
      const canRestrictMembers =
        newMember.status === "creator" ||
        (newMember.status === "administrator" &&
          Boolean(newMember.can_restrict_members));

      const title = ("title" in chat && chat.title) || chatId;
      const username = "username" in chat && chat.username ? chat.username : null;

      // Also keep required_targets updated if this group itself is a required target
      const targetRecord = await repo.getTargetByChatId(chatId);
      if (targetRecord) {
        await repo.updateTargetBotAdminStatus(chatId, botIsAdmin);
      }

      if (newMember.status === "left" || newMember.status === "kicked") {
        await repo.upsertGroup({
          chatId,
          title,
          username,
          botIsAdmin: false,
          canDeleteMessages: false,
          canRestrictMembers: false,
          memberStatus: newMember.status,
        });
        await repo.addLog({
          eventType: "group_update",
          groupChatId: chatId,
          details: `Bot guruhdan chiqarildi: ${title}`,
        });
        return;
      }

      await repo.upsertGroup({
        chatId,
        title,
        username,
        botIsAdmin,
        canDeleteMessages,
        canRestrictMembers,
        memberStatus: newMember.status,
      });

      const wasOutside =
        oldMember.status === "left" || oldMember.status === "kicked";
      const justBecameAdmin =
        oldMember.status !== "administrator" && botIsAdmin;

      if (wasOutside || justBecameAdmin) {
        await repo.addLog({
          eventType: "group_update",
          groupChatId: chatId,
          details: `Bot guruhga qo'shildi/yangilandi: ${title} (${newMember.status})`,
        });

        if (!botIsAdmin || !canDeleteMessages || !canRestrictMembers) {
          await ctx.api
            .sendMessage(
              chat.id,
              [
                "⚠️ <b>Bot to'liq ishlashi uchun quyidagi admin huquqlari kerak:</b>",
                `• Xabarlarni o'chirish (Delete messages): ${canDeleteMessages ? "✅" : "❌"}`,
                `• A'zolarni cheklash (Restrict members / Ban users): ${canRestrictMembers ? "✅" : "❌"}`,
                "",
                "Iltimos, botni guruh admini qilib ushbu huquqlarni yoqib qo'ying.",
              ].join("\n"),
              { parse_mode: "HTML" }
            )
            .catch(() => {});
        } else {
          const targets = await repo.getEffectiveTargetsForGroup(chatId);
          const msg =
            targets.length > 0
              ? `✅ <b>Majburiy obuna himoyasi faollashtirildi!</b>\nEndi guruhda yozish uchun <b>${targets.length}</b> ta kanal/guruhga obuna bo'lish talab qilinadi.`
              : "✅ <b>Bot guruhga admin sifatida qo'shildi!</b>\nMajburiy kanallarni qo'shish uchun botning shaxsiy chatida <code>/admin</code> buyrug'ini bosing.";
          await ctx.api
            .sendMessage(chat.id, msg, { parse_mode: "HTML" })
            .catch(() => {});
        }
      }
    }
  });

  // Track user joins/leaves in required channels AND managed groups
  bot.on("chat_member", async (ctx) => {
    const update = ctx.chatMember;
    const chatId = String(update.chat.id);
    const user = update.new_chat_member.user;
    if (user.is_bot) return;

    const isNowMember = isSubscribedMember(update.new_chat_member);
    const wasMember = isSubscribedMember(update.old_chat_member);

    // 1. Check if this chat is one of our required targets
    const target = await repo.getTargetByChatId(chatId);
    if (target) {
      if (isNowMember && !wasMember) {
        await subscription.handleTargetChannelJoin(user.id, chatId, user.first_name);
      } else if (!isNowMember && wasMember) {
        subscription.invalidateMemberCache(chatId, user.id);
      }
    }

    // 2. Check if this chat is a managed group
    if (update.chat.type === "group" || update.chat.type === "supergroup") {
      const newStatus = update.new_chat_member.status;
      const oldStatus = update.old_chat_member.status;

      if (
        newStatus === "administrator" ||
        newStatus === "creator" ||
        oldStatus === "administrator" ||
        oldStatus === "creator"
      ) {
        subscription.invalidateGroupAdminCache(chatId, user.id);
      }

      if (!wasMember && isNowMember) {
        await subscription.enforceOnNewMember({
          groupChatId: chatId,
          user: {
            id: user.id,
            firstName: user.first_name,
            username: user.username,
            isBot: user.is_bot,
          },
          botUsername: ctx.me.username,
        });
      }
    }
  });

  // Handle all callback queries (Admin Panel + User Verify Button)
  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;

    if (data.startsWith("admin:")) {
      await adminPanel.handleCallback(ctx, data);
      return;
    }

    if (data.startsWith("verify:")) {
      const parts = data.split(":");
      if (parts.length !== 3) return;
      const groupChatId = parts[1];
      const targetUserId = Number(parts[2]);

      const clickerId = ctx.from.id;
      const isGroupOrBotAdmin =
        clickerId === targetUserId
          ? false
          : await subscription.isGroupAdminOrExempt({
              groupChatId,
              userId: clickerId,
              isBot: ctx.from.is_bot,
            });

      if (clickerId !== targetUserId && !isGroupOrBotAdmin) {
        await ctx.answerCallbackQuery({
          text: "⛔ Bu tugma faqat ogohlantirilgan foydalanuvchi uchun!",
          show_alert: true,
        });
        return;
      }

      const verifyUserId = targetUserId;
      const verifyFirstName =
        clickerId === targetUserId ? ctx.from.first_name : "Foydalanuvchi";

      const result = await subscription.verifyAndUnmute(
        groupChatId,
        verifyUserId,
        verifyFirstName,
        false
      );

      if (result.ok) {
        await ctx.answerCallbackQuery({
          text: "✅ Tabriklaymiz! Obuna tasdiqlandi, endi guruhda yozishingiz mumkin.",
          show_alert: true,
        });
        return;
      }

      const missingNames = result.missing.map((m) => `• ${m.title}`).join("\n");
      await ctx.answerCallbackQuery({
        text: `❌ Hali quyidagilarga obuna bo'lmadingiz:\n${missingNames}`,
        show_alert: true,
      });

      // Refresh warning message inline keyboard with updated ✅ / ❌ statuses
      if (ctx.callbackQuery.message) {
        const settings = await repo.getSettings();
        const payload = subscription.buildWarningPayload({
          groupChatId,
          user: { id: verifyUserId, firstName: verifyFirstName },
          targets: result.targets,
          missing: result.missing,
          template: settings.warningTemplate,
          botUsername: ctx.me.username,
        });

        await ctx
          .editMessageText(payload.text, {
            parse_mode: "HTML",
            reply_markup: payload.keyboard,
            link_preview_options: { is_disabled: true },
          })
          .catch(() => {});
      }
    }
  });

  // Enforce subscription on group & supergroup messages (including edited messages)
  const handleGroupMessage = async (ctx: Context): Promise<void> => {
    const msg = ctx.message ?? ctx.editedMessage;
    if (!msg || !ctx.chat || !ctx.from) return;
    if (ctx.chat.type !== "group" && ctx.chat.type !== "supergroup") return;

    // Ignore Telegram service messages (join/leave/pin/title change)
    if (
      "new_chat_members" in msg ||
      "left_chat_member" in msg ||
      "new_chat_title" in msg ||
      "new_chat_photo" in msg ||
      "delete_chat_photo" in msg ||
      "group_chat_created" in msg ||
      "supergroup_chat_created" in msg ||
      "pinned_message" in msg
    ) {
      // If basic group doesn't emit chat_member, check new_chat_members here
      if ("new_chat_members" in msg && Array.isArray(msg.new_chat_members)) {
        for (const member of msg.new_chat_members) {
          if (!member.is_bot) {
            await subscription.enforceOnNewMember({
              groupChatId: String(ctx.chat.id),
              user: {
                id: member.id,
                firstName: member.first_name,
                username: member.username,
                isBot: member.is_bot,
              },
              botUsername: ctx.me.username,
            });
          }
        }
      }
      return;
    }

    await subscription.enforceOnGroupMessage({
      groupChatId: String(ctx.chat.id),
      messageId: msg.message_id,
      user: {
        id: ctx.from.id,
        firstName: ctx.from.first_name,
        username: ctx.from.username,
        isBot: ctx.from.is_bot,
      },
      senderChatId: msg.sender_chat?.id,
      botUsername: ctx.me.username,
    });
  };

  bot.on("message", async (ctx) => {
    if (ctx.chat?.type === "private") {
      await adminPanel.handlePrivateMessage(ctx);
      return;
    }
    await handleGroupMessage(ctx);
  });

  bot.on("edited_message", async (ctx) => {
    await handleGroupMessage(ctx);
  });
}
