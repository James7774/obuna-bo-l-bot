import { Api } from "grammy";
import { BotRepository, RequiredTarget } from "../db/repositories.js";

export interface ResolveTargetInput {
  rawInput: string;
  explicitInviteLink?: string;
  addedBy?: number | null;
}

export interface ResolveTargetOutput {
  ok: boolean;
  target?: RequiredTarget;
  warning?: string;
  error?: string;
  needsInviteLink?: boolean;
}

export function parseChatIdentifierAndLink(raw: string): {
  chatIdentifier: string;
  inviteLink?: string;
} {
  const trimmed = raw.trim();
  const parts = trimmed.split(/\s+/);

  let chatIdentifier = "";
  let inviteLink: string | undefined;

  for (const part of parts) {
    if (/^https?:\/\/t\.me\/(\+|joinchat\/)/i.test(part)) {
      inviteLink = part;
      continue;
    }

    const tmeUserMatch = part.match(/^(?:https?:\/\/)?t\.me\/([A-Za-z0-9_]{4,})(?:\/.*)?$/i);
    if (tmeUserMatch) {
      if (!chatIdentifier) {
        chatIdentifier = `@${tmeUserMatch[1]}`;
      }
      continue;
    }

    if (!chatIdentifier) {
      if (/^@[A-Za-z0-9_]{4,}$/.test(part)) {
        chatIdentifier = part;
      } else if (/^-?\d+$/.test(part)) {
        chatIdentifier = part;
      } else {
        chatIdentifier = `@${part.replace(/^@/, "")}`;
      }
    }
  }

  return { chatIdentifier, inviteLink };
}

export async function resolveAndSaveTarget(
  api: Api,
  repo: BotRepository,
  botId: number,
  input: ResolveTargetInput
): Promise<ResolveTargetOutput> {
  const parsed = parseChatIdentifierAndLink(input.rawInput);
  const chatRef = parsed.chatIdentifier;
  let inviteLink = input.explicitInviteLink?.trim() || parsed.inviteLink || null;

  if (!chatRef) {
    return {
      ok: false,
      error:
        "Kanal yoki guruh manzili noto'g'ri. @username, t.me/username yoki -100... ID yuboring.",
    };
  }

  try {
    const chat = await api.getChat(chatRef);
    if (chat.type === "private") {
      return {
        ok: false,
        error: "Shaxsiy chatni majburiy obuna sifatida qo'shib bo'lmaydi. Kanal yoki guruh kiriting.",
      };
    }

    let botIsAdmin = false;
    try {
      const botMember = await api.getChatMember(chat.id, botId);
      botIsAdmin =
        botMember.status === "administrator" || botMember.status === "creator";
    } catch {
      botIsAdmin = false;
    }

    const username = "username" in chat && chat.username ? chat.username : null;
    const title = ("title" in chat && chat.title) || username || String(chat.id);

    if (!inviteLink && username) {
      inviteLink = `https://t.me/${username}`;
    }

    if (!inviteLink && "invite_link" in chat && chat.invite_link) {
      inviteLink = chat.invite_link;
    }

    if (!inviteLink && botIsAdmin) {
      try {
        inviteLink = await api.exportChatInviteLink(chat.id);
      } catch {
        // Bot may not have can_invite_users permission
      }
    }

    const chatType: "channel" | "group" | "supergroup" =
      chat.type === "channel"
        ? "channel"
        : chat.type === "group"
        ? "group"
        : "supergroup";

    const target = await repo.upsertTarget({
      chatId: String(chat.id),
      title,
      username,
      inviteLink,
      chatType,
      botIsAdmin,
      addedBy: input.addedBy ?? null,
    });

    await repo.addLog({
      eventType: "admin_action",
      groupChatId: target.chatId,
      userId: input.addedBy ?? null,
      details: `Majburiy kanal/guruh qo'shildi/yangilandi: ${target.title} (${target.chatId})`,
    });

    let warning: string | undefined;
    if (!botIsAdmin) {
      warning =
        "⚠️ Diqqat: Bot bu kanal/guruhda hali ADMIN emas! Obunani tekshirishi uchun botni u yerga admin qilib qo'shing.";
    }

    return {
      ok: true,
      target,
      warning,
      needsInviteLink: !target.inviteLink && !target.username,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: `Kanal/guruh topilmadi yoki botda ruxsat yo'q.\nSabab: ${message}\n\n💡 Yopiq kanal/guruh bo'lsa, avval botni u yerga admin qiling va kanal xabarini forward qiling yoki -100... ID yuboring.`,
    };
  }
}

export async function refreshGroupMetadata(
  api: Api,
  repo: BotRepository,
  botId: number,
  groupChatId: string
): Promise<{
  ok: boolean;
  error?: string;
  botIsAdmin?: boolean;
  canDeleteMessages?: boolean;
  canRestrictMembers?: boolean;
}> {
  try {
    const chat = await api.getChat(groupChatId);
    const botMember = await api.getChatMember(groupChatId, botId);

    const botIsAdmin =
      botMember.status === "administrator" || botMember.status === "creator";
    const canDeleteMessages =
      botMember.status === "creator" ||
      (botMember.status === "administrator" && Boolean(botMember.can_delete_messages));
    const canRestrictMembers =
      botMember.status === "creator" ||
      (botMember.status === "administrator" && Boolean(botMember.can_restrict_members));

    const title =
      ("title" in chat && chat.title) ||
      ("username" in chat && chat.username) ||
      groupChatId;
    const username = "username" in chat && chat.username ? chat.username : null;

    await repo.upsertGroup({
      chatId: String(chat.id),
      title,
      username,
      botIsAdmin,
      canDeleteMessages,
      canRestrictMembers,
      memberStatus: botMember.status,
    });

    return {
      ok: true,
      botIsAdmin,
      canDeleteMessages,
      canRestrictMembers,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
