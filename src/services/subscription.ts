import { InlineKeyboard } from "grammy";
import { BotRepository, RequiredTarget } from "../db/repositories.js";

export interface ChatMemberInfo {
  status: string;
  is_member?: boolean;
}

export interface ChatPermissionsMap {
  can_send_messages?: boolean;
  can_send_audios?: boolean;
  can_send_documents?: boolean;
  can_send_photos?: boolean;
  can_send_videos?: boolean;
  can_send_video_notes?: boolean;
  can_send_voice_notes?: boolean;
  can_send_polls?: boolean;
  can_send_other_messages?: boolean;
  can_add_web_page_previews?: boolean;
  can_change_info?: boolean;
  can_invite_users?: boolean;
  can_pin_messages?: boolean;
  can_manage_topics?: boolean;
}

export interface ChatInfo {
  id: number;
  title?: string;
  username?: string;
  type: string;
  permissions?: ChatPermissionsMap;
}

export interface TelegramGateway {
  getChatMember(chatId: string | number, userId: number): Promise<ChatMemberInfo>;
  getChat(chatId: string | number): Promise<ChatInfo>;
  deleteMessage(chatId: string | number, messageId: number): Promise<void>;
  sendMessage(
    chatId: string | number,
    text: string,
    options?: {
      parse_mode?: "HTML";
      reply_markup?: InlineKeyboard;
      disable_web_page_preview?: boolean;
    }
  ): Promise<{ message_id: number }>;
  restrictChatMember(
    chatId: string | number,
    userId: number,
    permissions: ChatPermissionsMap
  ): Promise<void>;
  exportChatInviteLink(chatId: string | number): Promise<string>;
}

const MUTED_PERMISSIONS: ChatPermissionsMap = {
  can_send_messages: false,
  can_send_audios: false,
  can_send_documents: false,
  can_send_photos: false,
  can_send_videos: false,
  can_send_video_notes: false,
  can_send_voice_notes: false,
  can_send_polls: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false,
};

const DEFAULT_UNMUTED_PERMISSIONS: ChatPermissionsMap = {
  can_send_messages: true,
  can_send_audios: true,
  can_send_documents: true,
  can_send_photos: true,
  can_send_videos: true,
  can_send_video_notes: true,
  can_send_voice_notes: true,
  can_send_polls: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true,
  can_invite_users: true,
};

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function isSubscribedMember(member: ChatMemberInfo): boolean {
  if (
    member.status === "creator" ||
    member.status === "administrator" ||
    member.status === "member"
  ) {
    return true;
  }
  if (member.status === "restricted") {
    return member.is_member === true;
  }
  return false;
}

export function getTargetUrl(target: RequiredTarget): string | null {
  if (target.inviteLink) {
    return target.inviteLink;
  }
  if (target.username) {
    return `https://t.me/${target.username.replace(/^@/, "")}`;
  }
  return null;
}

export interface EnforcementResult {
  action: "ignored" | "no_targets" | "exempt" | "allowed" | "blocked";
  missingTargets?: RequiredTarget[];
  warningMessageId?: number;
  muted?: boolean;
  deleted?: boolean;
}

export interface VerifyResult {
  ok: boolean;
  missing: RequiredTarget[];
  targets: RequiredTarget[];
  unmuted: boolean;
}

export class SubscriptionService {
  private readonly memberCache = new Map<string, { ok: boolean; expiresAt: number }>();
  private readonly adminCache = new Map<string, { isAdmin: boolean; expiresAt: number }>();
  private readonly pendingDeleteTimers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly repo: BotRepository,
    private readonly api: TelegramGateway,
    private readonly cacheTtlSec: number = 30
  ) {}

  dispose(): void {
    for (const timer of this.pendingDeleteTimers) {
      clearTimeout(timer);
    }
    this.pendingDeleteTimers.clear();
  }

  invalidateMemberCache(chatId: string, userId: number): void {
    this.memberCache.delete(`${chatId}:${userId}`);
  }

  setPositiveMemberCache(chatId: string, userId: number): void {
    if (this.cacheTtlSec <= 0) return;
    this.memberCache.set(`${chatId}:${userId}`, {
      ok: true,
      expiresAt: Date.now() + this.cacheTtlSec * 1000,
    });
  }

  invalidateGroupAdminCache(groupChatId: string, userId: number): void {
    this.adminCache.delete(`${groupChatId}:${userId}`);
  }

  async isGroupAdminOrExempt(params: {
    groupChatId: string;
    userId: number;
    isBot: boolean;
    senderChatId?: number;
  }): Promise<boolean> {
    // Telegram anonymous group admin (1087968824), Telegram linked channel forward (777000), or bots
    if (
      params.isBot ||
      params.userId === 1087968824 ||
      params.userId === 777000 ||
      (params.senderChatId !== undefined &&
        String(params.senderChatId) === params.groupChatId)
    ) {
      return true;
    }

    if (await this.repo.isAdmin(params.userId)) {
      return true;
    }

    const cacheKey = `${params.groupChatId}:${params.userId}`;
    const cached = this.adminCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.isAdmin;
    }

    try {
      const member = await this.api.getChatMember(params.groupChatId, params.userId);
      const isAdmin =
        member.status === "creator" || member.status === "administrator";
      this.adminCache.set(cacheKey, {
        isAdmin,
        expiresAt: Date.now() + 60_000,
      });
      return isAdmin;
    } catch {
      return false;
    }
  }

  async checkUserSubscriptions(
    userId: number,
    targets: RequiredTarget[],
    bypassCache = false
  ): Promise<{
    subscribed: RequiredTarget[];
    missing: RequiredTarget[];
    errors: Array<{ target: RequiredTarget; error: string }>;
  }> {
    const subscribed: RequiredTarget[] = [];
    const missing: RequiredTarget[] = [];
    const errors: Array<{ target: RequiredTarget; error: string }> = [];

    for (const target of targets) {
      const cacheKey = `${target.chatId}:${userId}`;
      if (!bypassCache && this.cacheTtlSec > 0) {
        const cached = this.memberCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now() && cached.ok) {
          subscribed.push(target);
          continue;
        }
      }

      try {
        const member = await this.api.getChatMember(target.chatId, userId);
        if (!target.botIsAdmin) {
          await this.repo.updateTargetBotAdminStatus(target.chatId, true);
        }
        if (isSubscribedMember(member)) {
          subscribed.push(target);
          this.setPositiveMemberCache(target.chatId, userId);
        } else {
          missing.push(target);
          this.memberCache.delete(cacheKey);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ target, error: message });
        if (
          message.includes("member list is inaccessible") ||
          message.includes("chat not found") ||
          message.includes("bot was kicked") ||
          message.includes("Forbidden")
        ) {
          await this.repo.updateTargetBotAdminStatus(target.chatId, false);
        }
        await this.repo.addLog({
          eventType: "error",
          groupChatId: target.chatId,
          userId,
          details: `Tekshiruvda xatolik (${target.title}): ${message}`,
        });
      }
    }

    return { subscribed, missing, errors };
  }

  buildWarningPayload(params: {
    groupChatId: string;
    user: { id: number; firstName: string };
    targets: RequiredTarget[];
    missing: RequiredTarget[];
    template: string;
    botUsername?: string;
  }): { text: string; keyboard: InlineKeyboard } {
    const missingIds = new Set(params.missing.map((m) => m.id));
    const userMention = `<a href="tg://user?id=${params.user.id}">${escapeHtml(
      params.user.firstName || "Foydalanuvchi"
    )}</a>`;

    const channelsText = params.targets
      .map((t, idx) => {
        const icon = missingIds.has(t.id) ? "❌" : "✅";
        const url = getTargetUrl(t);
        const safeTitle = escapeHtml(t.title);
        if (url) {
          return `${idx + 1}. ${icon} <a href="${escapeHtml(url)}">${safeTitle}</a>`;
        }
        return `${idx + 1}. ${icon} <b>${safeTitle}</b>`;
      })
      .join("\n");

    const text = params.template
      .replaceAll("{user}", userMention)
      .replaceAll("{channels}", channelsText)
      .replaceAll("{count}", String(params.missing.length));

    const keyboard = new InlineKeyboard();
    for (const target of params.missing) {
      const url = getTargetUrl(target);
      if (url) {
        keyboard.url(`📢 ${target.title}`, url).row();
      }
    }

    keyboard.text("✅ Tekshirish", `verify:${params.groupChatId}:${params.user.id}`);

    return { text, keyboard };
  }

  async enforceOnGroupMessage(params: {
    groupChatId: string;
    messageId: number;
    user: {
      id: number;
      firstName: string;
      username?: string;
      isBot: boolean;
    };
    senderChatId?: number;
    botUsername?: string;
  }): Promise<EnforcementResult> {
    const group = await this.repo.getGroup(params.groupChatId);
    if (!group || !group.isEnabled) {
      return { action: "ignored" };
    }

    const targets = await this.repo.getEffectiveTargetsForGroup(params.groupChatId);
    if (targets.length === 0) {
      return { action: "no_targets" };
    }

    const exempt = await this.isGroupAdminOrExempt({
      groupChatId: params.groupChatId,
      userId: params.user.id,
      isBot: params.user.isBot,
      senderChatId: params.senderChatId,
    });
    if (exempt) {
      return { action: "exempt" };
    }

    const { missing } = await this.checkUserSubscriptions(params.user.id, targets);

    if (missing.length === 0) {
      const prev = await this.repo.getRestrictedUser(params.groupChatId, params.user.id);
      if (prev) {
        await this.unrestrictAndCleanup(params.groupChatId, params.user.id, prev.warningMessageId);
      }
      return { action: "allowed" };
    }

    // User is NOT subscribed to all required channels/groups!
    let deleted = false;
    try {
      await this.api.deleteMessage(params.groupChatId, params.messageId);
      deleted = true;
      await this.repo.incrementStat("blocked_messages");
    } catch (err) {
      await this.repo.addLog({
        eventType: "error",
        groupChatId: params.groupChatId,
        userId: params.user.id,
        details: `Xabarni o'chirib bo'lmadi: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    const settings = await this.repo.getSettings();
    const existing = await this.repo.getRestrictedUser(params.groupChatId, params.user.id);
    let muted = false;

    if (settings.enforcementMode === "mute_and_delete") {
      try {
        await this.api.restrictChatMember(
          params.groupChatId,
          params.user.id,
          MUTED_PERMISSIONS
        );
        muted = true;
        if (!existing || !existing.isMuted) {
          await this.repo.incrementStat("muted_users");
        }
      } catch (err) {
        await this.repo.addLog({
          eventType: "error",
          groupChatId: params.groupChatId,
          userId: params.user.id,
          details: `Foydalanuvchini cheklab bo'lmadi: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    // Avoid spamming duplicate warnings within 10 seconds if warning already exists
    const warnedRecently =
      existing &&
      existing.warningMessageId !== null &&
      Date.now() - Date.parse(existing.lastWarnedAt) < 10_000;

    let warningMessageId = existing?.warningMessageId ?? undefined;

    if (!warnedRecently) {
      if (existing?.warningMessageId) {
        await this.safeDeleteMessage(params.groupChatId, existing.warningMessageId);
      }

      const payload = this.buildWarningPayload({
        groupChatId: params.groupChatId,
        user: { id: params.user.id, firstName: params.user.firstName },
        targets,
        missing,
        template: settings.warningTemplate,
        botUsername: params.botUsername,
      });

      try {
        const sent = await this.api.sendMessage(params.groupChatId, payload.text, {
          parse_mode: "HTML",
          reply_markup: payload.keyboard,
          disable_web_page_preview: true,
        });
        warningMessageId = sent.message_id;
        this.scheduleWarningDelete(
          params.groupChatId,
          params.user.id,
          sent.message_id,
          settings.autoDeleteSeconds
        );
      } catch (err) {
        await this.repo.addLog({
          eventType: "error",
          groupChatId: params.groupChatId,
          userId: params.user.id,
          details: `Ogohlantirish yuborilmadi: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    await this.repo.upsertRestrictedUser({
      groupChatId: params.groupChatId,
      userId: params.user.id,
      fullName: params.user.firstName,
      username: params.user.username ?? null,
      warningMessageId: warningMessageId ?? null,
      isMuted: muted,
    });

    await this.repo.addLog({
      eventType: "blocked",
      groupChatId: params.groupChatId,
      userId: params.user.id,
      details: `${params.user.firstName} (${params.user.id}) ${missing.length} ta kanalga obuna bo'lmagan (${missing.map((m) => m.title).join(", ")})`,
    });

    return {
      action: "blocked",
      missingTargets: missing,
      warningMessageId,
      muted,
      deleted,
    };
  }

  async enforceOnNewMember(params: {
    groupChatId: string;
    user: {
      id: number;
      firstName: string;
      username?: string;
      isBot: boolean;
    };
    botUsername?: string;
  }): Promise<void> {
    const settings = await this.repo.getSettings();
    if (!settings.warnOnJoin) return;

    const group = await this.repo.getGroup(params.groupChatId);
    if (!group || !group.isEnabled) return;

    const targets = await this.repo.getEffectiveTargetsForGroup(params.groupChatId);
    if (targets.length === 0) return;

    const exempt = await this.isGroupAdminOrExempt({
      groupChatId: params.groupChatId,
      userId: params.user.id,
      isBot: params.user.isBot,
    });
    if (exempt) return;

    const { missing } = await this.checkUserSubscriptions(params.user.id, targets, true);
    if (missing.length === 0) return;

    let muted = false;
    if (settings.enforcementMode === "mute_and_delete") {
      try {
        await this.api.restrictChatMember(
          params.groupChatId,
          params.user.id,
          MUTED_PERMISSIONS
        );
        muted = true;
        await this.repo.incrementStat("muted_users");
      } catch {
        // Ignore if bot lacks restrict rights
      }
    }

    const payload = this.buildWarningPayload({
      groupChatId: params.groupChatId,
      user: { id: params.user.id, firstName: params.user.firstName },
      targets,
      missing,
      template: settings.warningTemplate,
      botUsername: params.botUsername,
    });

    try {
      const sent = await this.api.sendMessage(params.groupChatId, payload.text, {
        parse_mode: "HTML",
        reply_markup: payload.keyboard,
        disable_web_page_preview: true,
      });
      await this.repo.upsertRestrictedUser({
        groupChatId: params.groupChatId,
        userId: params.user.id,
        fullName: params.user.firstName,
        username: params.user.username ?? null,
        warningMessageId: sent.message_id,
        isMuted: muted,
      });
      this.scheduleWarningDelete(
        params.groupChatId,
        params.user.id,
        sent.message_id,
        settings.autoDeleteSeconds
      );
    } catch {
      // Ignore send errors
    }
  }

  async verifyAndUnmute(
    groupChatId: string,
    userId: number,
    userFirstName: string,
    autoUnmute = false
  ): Promise<VerifyResult> {
    const targets = await this.repo.getEffectiveTargetsForGroup(groupChatId);
    const { missing } = await this.checkUserSubscriptions(userId, targets, true);

    if (missing.length > 0) {
      return {
        ok: false,
        missing,
        targets,
        unmuted: false,
      };
    }

    const restricted = await this.repo.getRestrictedUser(groupChatId, userId);
    const unmuted = await this.unrestrictAndCleanup(
      groupChatId,
      userId,
      restricted?.warningMessageId ?? null
    );

    if (autoUnmute) {
      await this.repo.incrementStat("auto_unmuted_users");
    } else {
      await this.repo.incrementStat("verified_users");
    }

    await this.repo.addLog({
      eventType: autoUnmute ? "auto_unmuted" : "verified",
      groupChatId,
      userId,
      details: `${userFirstName} (${userId}) barcha kanallarga obuna bo'lib tasdiqlandi`,
    });

    return {
      ok: true,
      missing: [],
      targets,
      unmuted,
    };
  }

  async handleTargetChannelJoin(
    userId: number,
    targetChatId: string,
    userFirstName: string
  ): Promise<number> {
    this.setPositiveMemberCache(targetChatId, userId);
    const restrictedGroups = await this.repo.listRestrictedGroupsForUser(userId);
    let unmutedCount = 0;

    for (const r of restrictedGroups) {
      const res = await this.verifyAndUnmute(
        r.groupChatId,
        userId,
        userFirstName,
        true
      );
      if (res.ok) {
        unmutedCount += 1;
      }
    }

    return unmutedCount;
  }

  async verifyAllRestrictedForUser(
    userId: number,
    userFirstName: string
  ): Promise<{
    unmutedGroups: string[];
    stillMissing: Array<{ groupTitle: string; groupChatId: string; missing: RequiredTarget[] }>;
  }> {
    const restrictedGroups = await this.repo.listRestrictedGroupsForUser(userId);
    const unmutedGroups: string[] = [];
    const stillMissing: Array<{
      groupTitle: string;
      groupChatId: string;
      missing: RequiredTarget[];
    }> = [];

    for (const r of restrictedGroups) {
      const group = await this.repo.getGroup(r.groupChatId);
      const res = await this.verifyAndUnmute(r.groupChatId, userId, userFirstName, false);
      if (res.ok) {
        unmutedGroups.push(group?.title ?? r.groupChatId);
      } else {
        stillMissing.push({
          groupTitle: group?.title ?? r.groupChatId,
          groupChatId: r.groupChatId,
          missing: res.missing,
        });
      }
    }

    return { unmutedGroups, stillMissing };
  }

  private async unrestrictAndCleanup(
    groupChatId: string,
    userId: number,
    warningMessageId: number | null
  ): Promise<boolean> {
    let unmuted = false;
    try {
      let permissions: ChatPermissionsMap = { ...DEFAULT_UNMUTED_PERMISSIONS };
      try {
        const chat = await this.api.getChat(groupChatId);
        if (chat.permissions && Object.keys(chat.permissions).length > 0) {
          permissions = {
            ...DEFAULT_UNMUTED_PERMISSIONS,
            ...chat.permissions,
            can_send_messages: chat.permissions.can_send_messages ?? true,
          };
        }
      } catch {
        // Fallback to DEFAULT_UNMUTED_PERMISSIONS
      }

      await this.api.restrictChatMember(groupChatId, userId, permissions);
      unmuted = true;
    } catch {
      // User may already be unrestricted or left the group
    }

    if (warningMessageId) {
      await this.safeDeleteMessage(groupChatId, warningMessageId);
    }

    await this.repo.clearRestrictedUser(groupChatId, userId);
    return unmuted;
  }

  private async safeDeleteMessage(chatId: string, messageId: number): Promise<void> {
    try {
      await this.api.deleteMessage(chatId, messageId);
    } catch {
      // Already deleted or too old
    }
  }

  private scheduleWarningDelete(
    groupChatId: string,
    userId: number,
    messageId: number,
    autoDeleteSeconds: number
  ): void {
    if (autoDeleteSeconds <= 0) return;

    const timer = setTimeout(() => {
      this.pendingDeleteTimers.delete(timer);
      void this.safeDeleteMessage(groupChatId, messageId).then(() =>
        this.repo.clearRestrictedWarningMessage(groupChatId, userId)
      );
    }, autoDeleteSeconds * 1000);

    timer.unref();
    this.pendingDeleteTimers.add(timer);
  }
}
