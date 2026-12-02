import assert from "node:assert/strict";
import test from "node:test";
import { parseChatIdentifierAndLink } from "../src/bot/targetResolver.js";
import { openDatabase, toPgPlaceholders } from "../src/db/database.js";
import { BotRepository } from "../src/db/repositories.js";
import {
  ChatInfo,
  ChatMemberInfo,
  ChatPermissionsMap,
  SubscriptionService,
  TelegramGateway,
} from "../src/services/subscription.js";

function createMockGateway() {
  const members = new Map<string, ChatMemberInfo>();
  const deletedMessages: Array<{ chatId: string; messageId: number }> = [];
  const sentMessages: Array<{ chatId: string; text: string; messageId: number }> = [];
  const restrictedCalls: Array<{
    chatId: string;
    userId: number;
    permissions: ChatPermissionsMap;
  }> = [];
  let nextMessageId = 500;

  const gateway: TelegramGateway = {
    async getChatMember(chatId, userId) {
      return members.get(`${chatId}:${userId}`) ?? { status: "left" };
    },
    async getChat(chatId): Promise<ChatInfo> {
      return {
        id: Number(chatId),
        title: "Test Group",
        type: "supergroup",
        permissions: {
          can_send_messages: true,
          can_send_photos: true,
        },
      };
    },
    async deleteMessage(chatId, messageId) {
      deletedMessages.push({ chatId: String(chatId), messageId });
    },
    async sendMessage(chatId, text) {
      const messageId = nextMessageId++;
      sentMessages.push({ chatId: String(chatId), text, messageId });
      return { message_id: messageId };
    },
    async restrictChatMember(chatId, userId, permissions) {
      restrictedCalls.push({ chatId: String(chatId), userId, permissions });
    },
    async exportChatInviteLink() {
      return "https://t.me/+mockInvite";
    },
  };

  return {
    gateway,
    members,
    deletedMessages,
    sentMessages,
    restrictedCalls,
  };
}

test("toPgPlaceholders converts ? to $1, $2 while ignoring string literals", () => {
  assert.equal(
    toPgPlaceholders("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?"),
    "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2"
  );
});

test("parseChatIdentifierAndLink parses usernames, t.me links, and ID + invite", () => {
  assert.deepEqual(parseChatIdentifierAndLink("@mychannel"), {
    chatIdentifier: "@mychannel",
    inviteLink: undefined,
  });

  assert.deepEqual(parseChatIdentifierAndLink("https://t.me/uz_news/123"), {
    chatIdentifier: "@uz_news",
    inviteLink: undefined,
  });

  assert.deepEqual(
    parseChatIdentifierAndLink("-1001234567890 https://t.me/+AbCdEf123"),
    {
      chatIdentifier: "-1001234567890",
      inviteLink: "https://t.me/+AbCdEf123",
    }
  );
});

test("BotRepository manages admins, targets, groups, and custom overrides", async () => {
  const db = await openDatabase(":memory:");
  const repo = new BotRepository(db);

  await repo.syncSuperAdmins([6616832324]);
  assert.equal(await repo.isAdmin(6616832324), true);
  assert.equal((await repo.removeAdmin(6616832324)).removed, false);

  await repo.upsertAdmin({ userId: 222, username: "mod", addedBy: 6616832324 });
  assert.equal(await repo.isAdmin(222), true);
  assert.equal((await repo.removeAdmin(222)).removed, true);
  assert.equal(await repo.isAdmin(222), false);

  const t1 = await repo.upsertTarget({
    chatId: "-1001",
    title: "Kanal 1",
    username: "kanal1",
    inviteLink: "https://t.me/kanal1",
    chatType: "channel",
    botIsAdmin: true,
  });
  const t2 = await repo.upsertTarget({
    chatId: "-1002",
    title: "Kanal 2",
    username: "kanal2",
    inviteLink: "https://t.me/kanal2",
    chatType: "channel",
    botIsAdmin: true,
  });

  await repo.upsertGroup({
    chatId: "-10099",
    title: "Guruh",
    botIsAdmin: true,
    canDeleteMessages: true,
    canRestrictMembers: true,
    memberStatus: "administrator",
  });

  assert.equal((await repo.getEffectiveTargetsForGroup("-10099")).length, 2);
  await repo.setGroupUseGlobalTargets("-10099", false);
  assert.equal((await repo.getEffectiveTargetsForGroup("-10099")).length, 0);

  await repo.toggleGroupCustomTarget("-10099", t2.id);
  const custom = await repo.getEffectiveTargetsForGroup("-10099");
  assert.equal(custom.length, 1);
  assert.equal(custom[0].id, t2.id);
  assert.notEqual(custom[0].id, t1.id);

  await db.close();
});

test("SubscriptionService blocks unsubscribed user, mutes, then unmutes on verify", async () => {
  const db = await openDatabase(":memory:");
  const repo = new BotRepository(db);
  const mock = createMockGateway();
  const service = new SubscriptionService(repo, mock.gateway, 30);

  await repo.upsertTarget({
    chatId: "-10010",
    title: "Rasmiy Kanal",
    username: "rasmiy_kanal",
    inviteLink: "https://t.me/rasmiy_kanal",
    chatType: "channel",
    botIsAdmin: true,
  });
  await repo.upsertGroup({
    chatId: "-10020",
    title: "Asosiy Guruh",
    botIsAdmin: true,
    canDeleteMessages: true,
    canRestrictMembers: true,
    memberStatus: "administrator",
  });

  // Unsubscribed user sends a message -> deleted + muted + warned
  const res1 = await service.enforceOnGroupMessage({
    groupChatId: "-10020",
    messageId: 77,
    user: { id: 5001, firstName: "Ali", isBot: false },
    botUsername: "test_bot",
  });
  assert.equal(res1.action, "blocked");
  assert.equal(res1.deleted, true);
  assert.equal(res1.muted, true);
  assert.equal(mock.deletedMessages.length, 1);
  assert.equal(mock.sentMessages.length, 1);
  assert.equal(mock.restrictedCalls[0].permissions.can_send_messages, false);

  // Second message within 10s deletes message without duplicate warning spam
  const res2 = await service.enforceOnGroupMessage({
    groupChatId: "-10020",
    messageId: 78,
    user: { id: 5001, firstName: "Ali", isBot: false },
  });
  assert.equal(res2.action, "blocked");
  assert.equal(mock.deletedMessages.length, 2);
  assert.equal(mock.sentMessages.length, 1);

  // Verify before subscribing fails
  const vFail = await service.verifyAndUnmute("-10020", 5001, "Ali");
  assert.equal(vFail.ok, false);
  assert.equal(vFail.missing.length, 1);

  // User subscribes and clicks verify -> unmuted + warning deleted
  mock.members.set("-10010:5001", { status: "member" });
  const vOk = await service.verifyAndUnmute("-10020", 5001, "Ali");
  assert.equal(vOk.ok, true);
  assert.equal(vOk.unmuted, true);
  assert.equal(mock.restrictedCalls.at(-1)?.permissions.can_send_messages, true);
  assert.equal(mock.deletedMessages.some((d) => d.messageId === 500), true);
  assert.equal(await repo.getRestrictedUser("-10020", 5001), null);

  service.dispose();
  await db.close();
});

test("SubscriptionService exempts group admins & anonymous admins and auto-unmutes on channel join", async () => {
  const db = await openDatabase(":memory:");
  const repo = new BotRepository(db);
  const mock = createMockGateway();
  const service = new SubscriptionService(repo, mock.gateway, 30);

  await repo.upsertTarget({
    chatId: "-10010",
    title: "Kanal",
    username: "kanal",
    inviteLink: "https://t.me/kanal",
    chatType: "channel",
    botIsAdmin: true,
  });
  await repo.upsertGroup({
    chatId: "-10020",
    title: "Guruh",
    botIsAdmin: true,
    canDeleteMessages: true,
    canRestrictMembers: true,
    memberStatus: "administrator",
  });

  // Group admin is exempt
  mock.members.set("-10020:9001", { status: "administrator" });
  const adminRes = await service.enforceOnGroupMessage({
    groupChatId: "-10020",
    messageId: 10,
    user: { id: 9001, firstName: "GroupAdmin", isBot: false },
  });
  assert.equal(adminRes.action, "exempt");

  // Anonymous admin is exempt
  const anonRes = await service.enforceOnGroupMessage({
    groupChatId: "-10020",
    messageId: 11,
    user: { id: 1087968824, firstName: "Group", isBot: true },
    senderChatId: -10020,
  });
  assert.equal(anonRes.action, "exempt");

  // Regular user gets muted
  await service.enforceOnGroupMessage({
    groupChatId: "-10020",
    messageId: 12,
    user: { id: 5002, firstName: "Vali", isBot: false },
  });
  assert.equal((await repo.listRestrictedGroupsForUser(5002)).length, 1);

  // User joins channel -> chat_member triggers handleTargetChannelJoin -> auto-unmuted!
  mock.members.set("-10010:5002", { status: "member" });
  const unmutedCount = await service.handleTargetChannelJoin(5002, "-10010", "Vali");
  assert.equal(unmutedCount, 1);
  assert.equal((await repo.listRestrictedGroupsForUser(5002)).length, 0);
  assert.equal((await repo.getStats()).autoUnmutedUsers, 1);

  service.dispose();
  await db.close();
});
