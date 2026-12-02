import { Context, InlineKeyboard, Keyboard } from "grammy";
import { DEFAULT_WARNING_TEMPLATE } from "../db/database.js";
import { BotRepository } from "../db/repositories.js";
import { escapeHtml, getTargetUrl } from "../services/subscription.js";
import { refreshGroupMetadata, resolveAndSaveTarget } from "./targetResolver.js";

const BTN_TARGETS = "📢 Majburiy kanallar";
const BTN_GROUPS = "👥 Guruhlar";
const BTN_SETTINGS = "⚙️ Sozlamalar";
const BTN_ADMINS = "👮 Adminlar";
const BTN_BROADCAST = "📣 E'lon yuborish";

type AdminInputStep =
  | { type: "awaiting_target" }
  | { type: "awaiting_target_invite_link"; targetId: number }
  | { type: "awaiting_warning_template" }
  | { type: "awaiting_new_admin" }
  | { type: "awaiting_broadcast_text" };

export class AdminPanelController {
  private readonly pendingInput = new Map<number, AdminInputStep>();

  constructor(private readonly repo: BotRepository) {}

  clearPending(userId: number): void {
    this.pendingInput.delete(userId);
  }

  buildMainReplyKeyboard(): Keyboard {
    return new Keyboard()
      .text(BTN_TARGETS)
      .text(BTN_GROUPS)
      .row()
      .text(BTN_SETTINGS)
      .text(BTN_ADMINS)
      .row()
      .text(BTN_BROADCAST)
      .resized()
      .persistent();
  }

  async openDashboard(ctx: Context): Promise<void> {
    if (!ctx.from || !(await this.repo.isAdmin(ctx.from.id))) {
      await ctx.reply("⛔ Sizda admin huquqi yo'q.");
      return;
    }

    this.clearPending(ctx.from.id);
    await ctx.reply("🛠 Boshqaruv menyusi 👇", {
      reply_markup: this.buildMainReplyKeyboard(),
    });
  }

  async handlePrivateMessage(ctx: Context): Promise<boolean> {
    if (!ctx.from || !ctx.message || ctx.chat?.type !== "private") return false;
    if (!(await this.repo.isAdmin(ctx.from.id))) return false;

    const text = ctx.message.text?.trim();
    if (text === BTN_TARGETS) {
      this.clearPending(ctx.from.id);
      await this.showTargetsList(ctx, false);
      return true;
    }
    if (text === BTN_GROUPS) {
      this.clearPending(ctx.from.id);
      await this.showGroupsList(ctx, false);
      return true;
    }
    if (text === BTN_SETTINGS) {
      this.clearPending(ctx.from.id);
      await this.showSettings(ctx, false);
      return true;
    }
    if (text === BTN_ADMINS) {
      this.clearPending(ctx.from.id);
      await this.showAdmins(ctx, false);
      return true;
    }
    if (text === BTN_BROADCAST) {
      this.pendingInput.set(ctx.from.id, { type: "awaiting_broadcast_text" });
      const kb = new InlineKeyboard().text("❌ Bekor qilish", "admin:cancel");
      await ctx.reply("📣 Barcha guruhlarga yuboriladigan xabarni yozing:", {
        reply_markup: kb,
      });
      return true;
    }

    return this.handlePendingTextMessage(ctx);
  }

  async handleCallback(ctx: Context, data: string): Promise<boolean> {
    if (!data.startsWith("admin:")) return false;

    if (!ctx.from || !(await this.repo.isAdmin(ctx.from.id))) {
      await ctx.answerCallbackQuery({
        text: "⛔ Sizda admin huquqi yo'q!",
        show_alert: true,
      });
      return true;
    }

    await ctx.answerCallbackQuery().catch(() => {});

    if (data === "admin:cancel") {
      this.clearPending(ctx.from.id);
      if (ctx.callbackQuery?.message) {
        await ctx.editMessageText("❌ Bekor qilindi.").catch(() => {});
      }
      return true;
    }

    // ---- TARGETS (REQUIRED CHANNELS / GROUPS) ----
    if (data === "admin:targets") {
      this.clearPending(ctx.from.id);
      await this.showTargetsList(ctx, true);
      return true;
    }

    if (data === "admin:target_add") {
      this.pendingInput.set(ctx.from.id, { type: "awaiting_target" });
      const text = [
        "➕ <b>Kanal yoki guruh qo'shish</b>",
        "",
        "Kanal <code>@username</code> ini yuboring yoki undan birorta xabarni shu yerga <b>Forward</b> qiling.",
        "",
        "<i>(Yopiq kanal bo'lsa: avval botni kanalga admin qiling va xabar forward qiling)</i>",
      ].join("\n");
      const kb = new InlineKeyboard().text("❌ Bekor qilish", "admin:targets");
      await this.render(ctx, text, kb, true);
      return true;
    }

    if (data.startsWith("admin:target:")) {
      const id = Number(data.slice("admin:target:".length));
      await this.showTargetDetail(ctx, id, true);
      return true;
    }

    if (data.startsWith("admin:target_toggle:")) {
      const id = Number(data.slice("admin:target_toggle:".length));
      const target = await this.repo.getTargetById(id);
      if (target) {
        await this.repo.setTargetActive(id, !target.isActive);
      }
      await this.showTargetDetail(ctx, id, true);
      return true;
    }

    if (data.startsWith("admin:target_link:")) {
      const id = Number(data.slice("admin:target_link:".length));
      this.pendingInput.set(ctx.from.id, { type: "awaiting_target_invite_link", targetId: id });
      const kb = new InlineKeyboard().text("❌ Bekor qilish", `admin:target:${id}`);
      await this.render(
        ctx,
        "🔗 Kanal havolasini yuboring (masalan: <code>https://t.me/+...</code>):",
        kb,
        true
      );
      return true;
    }

    if (data.startsWith("admin:target_check:")) {
      const id = Number(data.slice("admin:target_check:".length));
      const target = await this.repo.getTargetById(id);
      if (target) {
        await resolveAndSaveTarget(ctx.api, this.repo, ctx.me.id, {
          rawInput: target.chatId,
          explicitInviteLink: target.inviteLink ?? undefined,
          addedBy: ctx.from.id,
        });
      }
      await this.showTargetDetail(ctx, id, true);
      return true;
    }

    if (data.startsWith("admin:target_del_ask:")) {
      const id = Number(data.slice("admin:target_del_ask:".length));
      const target = await this.repo.getTargetById(id);
      if (!target) {
        await this.showTargetsList(ctx, true);
        return true;
      }
      const kb = new InlineKeyboard()
        .text("🗑 Ha, o'chirilsin", `admin:target_del:${id}`)
        .text("⬅️ Yo'q", `admin:target:${id}`);
      await this.render(
        ctx,
        `❓ <b>${escapeHtml(target.title)}</b> o'chirilsinmi?`,
        kb,
        true
      );
      return true;
    }

    if (data.startsWith("admin:target_del:")) {
      const id = Number(data.slice("admin:target_del:".length));
      await this.repo.deleteTarget(id);
      await this.showTargetsList(ctx, true);
      return true;
    }

    // ---- MANAGED GROUPS ----
    if (data === "admin:groups") {
      await this.showGroupsList(ctx, true);
      return true;
    }

    if (data.startsWith("admin:group:")) {
      const chatId = data.slice("admin:group:".length);
      await this.showGroupDetail(ctx, chatId, true);
      return true;
    }

    if (data.startsWith("admin:group_toggle:")) {
      const chatId = data.slice("admin:group_toggle:".length);
      const group = await this.repo.getGroup(chatId);
      if (group) {
        await this.repo.setGroupEnabled(chatId, !group.isEnabled);
      }
      await this.showGroupDetail(ctx, chatId, true);
      return true;
    }

    if (data.startsWith("admin:group_mode:")) {
      const chatId = data.slice("admin:group_mode:".length);
      const group = await this.repo.getGroup(chatId);
      if (group) {
        await this.repo.setGroupUseGlobalTargets(chatId, !group.useGlobalTargets);
      }
      await this.showGroupDetail(ctx, chatId, true);
      return true;
    }

    if (data.startsWith("admin:group_targets:")) {
      const chatId = data.slice("admin:group_targets:".length);
      await this.showGroupCustomTargets(ctx, chatId, true);
      return true;
    }

    if (data.startsWith("admin:group_target_tog:")) {
      const rest = data.slice("admin:group_target_tog:".length);
      const splitIdx = rest.lastIndexOf(":");
      const chatId = rest.slice(0, splitIdx);
      const targetId = Number(rest.slice(splitIdx + 1));
      await this.repo.toggleGroupCustomTarget(chatId, targetId);
      await this.showGroupCustomTargets(ctx, chatId, true);
      return true;
    }

    if (data.startsWith("admin:group_check:")) {
      const chatId = data.slice("admin:group_check:".length);
      await refreshGroupMetadata(ctx.api, this.repo, ctx.me.id, chatId);
      await this.showGroupDetail(ctx, chatId, true);
      return true;
    }

    // ---- SETTINGS ----
    if (data === "admin:settings") {
      this.clearPending(ctx.from.id);
      await this.showSettings(ctx, true);
      return true;
    }

    if (data === "admin:set_mode") {
      const settings = await this.repo.getSettings();
      const next =
        settings.enforcementMode === "mute_and_delete" ? "delete_only" : "mute_and_delete";
      await this.repo.updateSetting("enforcement_mode", next);
      await this.showSettings(ctx, true);
      return true;
    }

    if (data === "admin:set_warn_join") {
      const settings = await this.repo.getSettings();
      await this.repo.updateSetting("warn_on_join", settings.warnOnJoin ? "false" : "true");
      await this.showSettings(ctx, true);
      return true;
    }

    if (data === "admin:set_autodel") {
      const steps = [0, 30, 60, 120, 300];
      const current = (await this.repo.getSettings()).autoDeleteSeconds;
      const idx = steps.indexOf(current);
      const next = steps[(idx + 1) % steps.length];
      await this.repo.updateSetting("auto_delete_seconds", String(next));
      await this.showSettings(ctx, true);
      return true;
    }

    if (data === "admin:set_template") {
      this.pendingInput.set(ctx.from.id, { type: "awaiting_warning_template" });
      const text = [
        "✏️ <b>Yangi ogohlantirish matnini yuboring:</b>",
        "",
        "<code>{user}</code> — foydalanuvchi ismi",
      ].join("\n");
      const kb = new InlineKeyboard().text("❌ Bekor qilish", "admin:settings");
      await this.render(ctx, text, kb, true);
      return true;
    }

    if (data === "admin:set_template_reset") {
      await this.repo.updateSetting("warning_template", DEFAULT_WARNING_TEMPLATE);
      await this.showSettings(ctx, true);
      return true;
    }

    // ---- ADMINS ----
    if (data === "admin:admins") {
      this.clearPending(ctx.from.id);
      await this.showAdmins(ctx, true);
      return true;
    }

    if (data === "admin:admin_add") {
      this.pendingInput.set(ctx.from.id, { type: "awaiting_new_admin" });
      const kb = new InlineKeyboard().text("❌ Bekor qilish", "admin:admins");
      await this.render(
        ctx,
        "👮 Yangi adminning Telegram ID raqamini yuboring yoki uning xabarini forward qiling:",
        kb,
        true
      );
      return true;
    }

    if (data.startsWith("admin:admin_del:")) {
      const targetUserId = Number(data.slice("admin:admin_del:".length));
      await this.repo.removeAdmin(targetUserId);
      await this.showAdmins(ctx, true);
      return true;
    }

    return false;
  }

  private async handlePendingTextMessage(ctx: Context): Promise<boolean> {
    if (!ctx.from || !ctx.message || ctx.chat?.type !== "private") return false;
    const step = this.pendingInput.get(ctx.from.id);
    if (!step) return false;

    if (step.type === "awaiting_target") {
      this.clearPending(ctx.from.id);
      let rawInput = ctx.message.text?.trim() ?? "";

      const msgAny = ctx.message as unknown as {
        forward_origin?: { type?: string; chat?: { id: number; username?: string } };
        forward_from_chat?: { id: number; username?: string };
      };
      const forwardedChat =
        msgAny.forward_origin?.type === "channel" || msgAny.forward_origin?.type === "chat"
          ? msgAny.forward_origin.chat
          : msgAny.forward_from_chat;

      if (forwardedChat?.id) {
        rawInput = String(forwardedChat.id);
      }

      if (!rawInput) {
        await ctx.reply("❌ Kanal manzilini yuboring yoki xabar forward qiling.");
        return true;
      }

      const res = await resolveAndSaveTarget(ctx.api, this.repo, ctx.me.id, {
        rawInput,
        addedBy: ctx.from.id,
      });

      if (!res.ok || !res.target) {
        const kb = new InlineKeyboard()
          .text("🔄 Qayta urinish", "admin:target_add")
          .text("⬅️ Kanallar", "admin:targets");
        await ctx.reply(`❌ ${res.error}`, { reply_markup: kb });
        return true;
      }

      const lines = [`✅ <b>${escapeHtml(res.target.title)}</b> qo'shildi!`];
      if (res.warning) lines.push("", res.warning);
      if (res.needsInviteLink) {
        lines.push("", "ℹ️ Yopiq kanal uchun taklif havolasini qo'shing:");
      }

      const kb = new InlineKeyboard();
      if (res.needsInviteLink) {
        kb.text("🔗 Havola qo'shish", `admin:target_link:${res.target.id}`).row();
      }
      kb.text("📢 Kanallar ro'yxati", "admin:targets");

      await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
      return true;
    }

    if (step.type === "awaiting_target_invite_link") {
      this.clearPending(ctx.from.id);
      const link = ctx.message.text?.trim() ?? "";
      if (!/^https?:\/\/t\.me\/.+/i.test(link)) {
        await ctx.reply("❌ Noto'g'ri havola. Masalan: https://t.me/+AbCdEf...", {
          reply_markup: new InlineKeyboard().text(
            "⬅️ Orqaga",
            `admin:target:${step.targetId}`
          ),
        });
        return true;
      }
      await this.repo.updateTargetInviteLink(step.targetId, link);
      await ctx.reply("✅ Havola saqlandi!");
      await this.showTargetDetail(ctx, step.targetId, false);
      return true;
    }

    if (step.type === "awaiting_warning_template") {
      this.clearPending(ctx.from.id);
      const template = ctx.message.text?.trim() ?? "";
      if (!template) {
        await ctx.reply("❌ Matn bo'sh bo'lishi mumkin emas.");
        return true;
      }
      await this.repo.updateSetting("warning_template", template);
      await ctx.reply("✅ Ogohlantirish matni yangilandi!");
      await this.showSettings(ctx, false);
      return true;
    }

    if (step.type === "awaiting_new_admin") {
      this.clearPending(ctx.from.id);
      let newAdminId: number | null = null;
      let username: string | null = null;
      let fullName: string | null = null;

      const msgAny = ctx.message as unknown as {
        forward_origin?: {
          type?: string;
          sender_user?: { id: number; username?: string; first_name?: string };
        };
        forward_from?: { id: number; username?: string; first_name?: string };
      };
      const forwardedUser =
        msgAny.forward_origin?.type === "user"
          ? msgAny.forward_origin.sender_user
          : msgAny.forward_from;

      if (forwardedUser?.id) {
        newAdminId = forwardedUser.id;
        username = forwardedUser.username ?? null;
        fullName = forwardedUser.first_name ?? null;
      } else if (ctx.message.text && /^\d+$/.test(ctx.message.text.trim())) {
        newAdminId = Number(ctx.message.text.trim());
      }

      if (!newAdminId || !Number.isSafeInteger(newAdminId)) {
        await ctx.reply("❌ To'g'ri ID yuboring yoki foydalanuvchi xabarini forward qiling.");
        return true;
      }

      await this.repo.upsertAdmin({
        userId: newAdminId,
        username,
        fullName,
        isSuper: false,
        addedBy: ctx.from.id,
      });
      await ctx.reply(`✅ Yangi admin qo'shildi (<code>${newAdminId}</code>)!`, {
        parse_mode: "HTML",
      });
      await this.showAdmins(ctx, false);
      return true;
    }

    if (step.type === "awaiting_broadcast_text") {
      this.clearPending(ctx.from.id);
      const text = ctx.message.text?.trim() ?? "";
      if (!text) {
        await ctx.reply("❌ Xabar matni bo'sh.");
        return true;
      }

      const groups = (await this.repo
        .listGroups())
        .filter((g) => g.isEnabled && g.memberStatus === "administrator");

      let sent = 0;
      let failed = 0;
      for (const g of groups) {
        try {
          await ctx.api.sendMessage(g.chatId, text);
          sent += 1;
        } catch {
          failed += 1;
        }
      }

      await ctx.reply(`📣 Yuborildi: <b>${sent}</b> ta guruh (xato: ${failed})`, {
        parse_mode: "HTML",
      });
      return true;
    }

    return false;
  }

  private async showTargetsList(ctx: Context, edit: boolean): Promise<void> {
    const targets = await this.repo.listTargets(false);
    const kb = new InlineKeyboard();

    const lines = [`📢 <b>Majburiy kanallar</b> (${targets.length} ta)`];
    if (targets.length === 0) {
      lines.push("", "<i>Hozircha kanal qo'shilmagan.</i>");
    } else {
      for (const t of targets) {
        const status = t.isActive ? "🟢" : "🔴";
        const warn = t.botIsAdmin ? "" : " ⚠️";
        kb.text(`${status} ${t.title.slice(0, 26)}${warn}`, `admin:target:${t.id}`).row();
      }
    }

    kb.text("➕ Kanal qo'shish", "admin:target_add");
    await this.render(ctx, lines.join("\n"), kb, edit);
  }

  private async showTargetDetail(ctx: Context, id: number, edit: boolean): Promise<void> {
    const target = await this.repo.getTargetById(id);
    if (!target) {
      await this.showTargetsList(ctx, edit);
      return;
    }

    const url = getTargetUrl(target);
    const lines = [
      `📢 <b>${escapeHtml(target.title)}</b>`,
      "",
      `Holat: <b>${target.isActive ? "🟢 Faol" : "🔴 O'chirilgan"}</b>`,
      `Bot adminmi: <b>${target.botIsAdmin ? "✅ Ha" : "⚠️ Yo'q (botni kanalga admin qiling!)"}</b>`,
      `Havola: ${url ? escapeHtml(url) : "<i>Yo'q</i>"}`,
    ];

    const kb = new InlineKeyboard()
      .text(
        target.isActive ? "🔴 O'chirish" : "🟢 Yoqish",
        `admin:target_toggle:${target.id}`
      )
      .text("🔄 Tekshirish", `admin:target_check:${target.id}`)
      .row()
      .text("🔗 Havola", `admin:target_link:${target.id}`)
      .text("🗑 O'chirish", `admin:target_del_ask:${target.id}`)
      .row()
      .text("⬅️ Orqaga", "admin:targets");

    await this.render(ctx, lines.join("\n"), kb, edit);
  }

  private async showGroupsList(ctx: Context, edit: boolean): Promise<void> {
    const groups = await this.repo.listGroups();
    const kb = new InlineKeyboard();
    const lines = [`👥 <b>Guruhlar</b> (${groups.length} ta)`];

    if (groups.length === 0) {
      lines.push(
        "",
        "<i>Hozircha guruh yo'q. Botni guruhga admin qilib qo'shsangiz shu yerda ko'rinadi.</i>"
      );
    } else {
      for (const g of groups) {
        const status = !g.isEnabled
          ? "⏸"
          : g.botIsAdmin && g.canDeleteMessages
          ? "🟢"
          : "⚠️";
        kb.text(`${status} ${g.title.slice(0, 28)}`, `admin:group:${g.chatId}`).row();
      }
    }

    await this.render(ctx, lines.join("\n"), kb, edit);
  }

  private async showGroupDetail(ctx: Context, chatId: string, edit: boolean): Promise<void> {
    const group = await this.repo.getGroup(chatId);
    if (!group) {
      await this.showGroupsList(ctx, edit);
      return;
    }

    const customIds = await this.repo.getGroupCustomTargetIds(chatId);
    const lines = [
      `👥 <b>${escapeHtml(group.title)}</b>`,
      "",
      `🛡 Himoya: <b>${group.isEnabled ? "🟢 Yoqilgan" : "⏸ O'chirilgan"}</b>`,
      `📢 Kanallar: <b>${
        group.useGlobalTargets
          ? "🌐 Barcha kanallar"
          : `🎯 Tanlangan (${customIds.length} ta)`
      }</b>`,
    ];

    if (!group.botIsAdmin || !group.canDeleteMessages || !group.canRestrictMembers) {
      lines.push(
        "",
        "⚠️ <b>Botda xabar o'chirish yoki a'zoni cheklash huquqi yo'q!</b>"
      );
    }

    const kb = new InlineKeyboard()
      .text(
        group.isEnabled ? "⏸ O'chirish" : "🟢 Yoqish",
        `admin:group_toggle:${group.chatId}`
      )
      .text("🔄 Tekshirish", `admin:group_check:${group.chatId}`)
      .row()
      .text(
        group.useGlobalTargets ? "🎯 Tanlangan kanallar" : "🌐 Barcha kanallar",
        `admin:group_mode:${group.chatId}`
      )
      .row();

    if (!group.useGlobalTargets) {
      kb.text("📋 Kanallarni tanlash", `admin:group_targets:${group.chatId}`).row();
    }

    kb.text("⬅️ Orqaga", "admin:groups");
    await this.render(ctx, lines.join("\n"), kb, edit);
  }

  private async showGroupCustomTargets(
    ctx: Context,
    chatId: string,
    edit: boolean
  ): Promise<void> {
    const group = await this.repo.getGroup(chatId);
    if (!group) {
      await this.showGroupsList(ctx, edit);
      return;
    }

    const targets = await this.repo.listTargets(false);
    const selected = new Set(await this.repo.getGroupCustomTargetIds(chatId));
    const kb = new InlineKeyboard();

    for (const t of targets) {
      const mark = selected.has(t.id) ? "☑️" : "⬜️";
      kb.text(`${mark} ${t.title}`, `admin:group_target_tog:${chatId}:${t.id}`).row();
    }
    kb.text("⬅️ Orqaga", `admin:group:${chatId}`);

    await this.render(
      ctx,
      `🎯 <b>${escapeHtml(group.title)}</b> uchun kanallarni belgilang:`,
      kb,
      edit
    );
  }

  private async showSettings(ctx: Context, edit: boolean): Promise<void> {
    const s = await this.repo.getSettings();
    const timerLabel =
      s.autoDeleteSeconds === 0
        ? "O'chmasin"
        : s.autoDeleteSeconds < 60
        ? `${s.autoDeleteSeconds} soniya`
        : `${s.autoDeleteSeconds / 60} daqiqa`;

    const lines = [
      "⚙️ <b>Sozlamalar</b>",
      "",
      `🛡 Chora: <b>${
        s.enforcementMode === "mute_and_delete"
          ? "Yozishni yopish + O'chirish"
          : "Faqat xabarni o'chirish"
      }</b>`,
      `⏱ Ogohlantirish o'chishi: <b>${timerLabel}</b>`,
      `👋 Kirganda tekshirish: <b>${s.warnOnJoin ? "Ha" : "Yo'q"}</b>`,
      "",
      `💬 Matn: <i>${escapeHtml(s.warningTemplate)}</i>`,
    ];

    const kb = new InlineKeyboard()
      .text("🔄 Chorani almashtirish", "admin:set_mode")
      .row()
      .text(`⏱ Taymer: ${timerLabel}`, "admin:set_autodel")
      .text(`👋 Kirganda: ${s.warnOnJoin ? "Ha" : "Yo'q"}`, "admin:set_warn_join")
      .row()
      .text("✏️ Matnni o'zgartirish", "admin:set_template")
      .text("♻️ Standart", "admin:set_template_reset");

    await this.render(ctx, lines.join("\n"), kb, edit);
  }

  private async showAdmins(ctx: Context, edit: boolean): Promise<void> {
    const admins = await this.repo.listAdmins();
    const kb = new InlineKeyboard();
    const lines = ["👮 <b>Adminlar</b>", ""];

    admins.forEach((a, idx) => {
      const badge = a.isSuper ? "👑" : "👮";
      const label = a.username
        ? `@${a.username}`
        : a.fullName
        ? escapeHtml(a.fullName)
        : String(a.userId);
      lines.push(`${idx + 1}. ${badge} ${label} (<code>${a.userId}</code>)`);
      if (!a.isSuper) {
        kb.text(`🗑 O'chirish: ${label}`, `admin:admin_del:${a.userId}`).row();
      }
    });

    kb.text("➕ Admin qo'shish", "admin:admin_add");
    await this.render(ctx, lines.join("\n"), kb, edit);
  }

  private async render(
    ctx: Context,
    text: string,
    replyMarkup: InlineKeyboard,
    edit: boolean
  ): Promise<void> {
    if (edit && ctx.callbackQuery?.message) {
      try {
        await ctx.editMessageText(text, {
          parse_mode: "HTML",
          reply_markup: replyMarkup,
          link_preview_options: { is_disabled: true },
        });
        return;
      } catch {
        // Fallback to reply if message cannot be edited
      }
    }

    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
      link_preview_options: { is_disabled: true },
    });
  }
}
