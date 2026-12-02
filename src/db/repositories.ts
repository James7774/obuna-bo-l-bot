import { DatabaseClient, DEFAULT_WARNING_TEMPLATE } from "./database.js";

export type EnforcementMode = "mute_and_delete" | "delete_only";

export interface AdminRecord {
  userId: number;
  username: string | null;
  fullName: string | null;
  isSuper: boolean;
  addedBy: number | null;
  createdAt: string;
}

export interface RequiredTarget {
  id: number;
  chatId: string;
  title: string;
  username: string | null;
  inviteLink: string | null;
  chatType: "channel" | "group" | "supergroup";
  isActive: boolean;
  botIsAdmin: boolean;
  addedBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ManagedGroup {
  chatId: string;
  title: string;
  username: string | null;
  isEnabled: boolean;
  useGlobalTargets: boolean;
  botIsAdmin: boolean;
  canDeleteMessages: boolean;
  canRestrictMembers: boolean;
  memberStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface RestrictedUser {
  groupChatId: string;
  userId: number;
  fullName: string | null;
  username: string | null;
  warningMessageId: number | null;
  lastWarnedAt: string;
  isMuted: boolean;
}

export interface BotSettings {
  enforcementMode: EnforcementMode;
  warningTemplate: string;
  autoDeleteSeconds: number;
  warnOnJoin: boolean;
}

export interface AuditLog {
  id: number;
  eventType: string;
  groupChatId: string | null;
  userId: number | null;
  details: string;
  createdAt: string;
}

export interface BotStats {
  blockedMessages: number;
  mutedUsers: number;
  verifiedUsers: number;
  autoUnmutedUsers: number;
  activeTargets: number;
  totalTargets: number;
  activeGroups: number;
  totalGroups: number;
  currentlyMutedCount: number;
}

function nowIso(): string {
  return new Date().toISOString();
}

export class BotRepository {
  constructor(private readonly db: DatabaseClient) {}

  // ==================== ADMINS ====================

  async syncSuperAdmins(superAdminIds: number[]): Promise<void> {
    const ts = nowIso();
    for (const id of superAdminIds) {
      await this.db.run(
        `INSERT INTO admins (user_id, is_super, created_at)
         VALUES (?, 1, ?)
         ON CONFLICT(user_id) DO UPDATE SET is_super = 1`,
        [id, ts]
      );
    }
  }

  async isAdmin(userId: number): Promise<boolean> {
    const row = await this.db.get<{ ok?: number }>(
      "SELECT 1 AS ok FROM admins WHERE user_id = ?",
      [userId]
    );
    return Boolean(row?.ok);
  }

  async listAdmins(): Promise<AdminRecord[]> {
    const rows = await this.db.all<{
      user_id: number | string;
      username: string | null;
      full_name: string | null;
      is_super: number;
      added_by: number | string | null;
      created_at: string;
    }>(
      "SELECT user_id, username, full_name, is_super, added_by, created_at FROM admins ORDER BY is_super DESC, created_at ASC"
    );

    return rows.map((r) => ({
      userId: Number(r.user_id),
      username: r.username,
      fullName: r.full_name,
      isSuper: Number(r.is_super) === 1,
      addedBy: r.added_by !== null && r.added_by !== undefined ? Number(r.added_by) : null,
      createdAt: r.created_at,
    }));
  }

  async upsertAdmin(params: {
    userId: number;
    username?: string | null;
    fullName?: string | null;
    isSuper?: boolean;
    addedBy?: number | null;
  }): Promise<void> {
    const existing = await this.db.get<{ is_super: number }>(
      "SELECT is_super FROM admins WHERE user_id = ?",
      [params.userId]
    );

    if (existing) {
      await this.db.run(
        `UPDATE admins
         SET username = COALESCE(?, username),
             full_name = COALESCE(?, full_name),
             is_super = CASE WHEN ? = 1 THEN 1 ELSE is_super END
         WHERE user_id = ?`,
        [
          params.username ?? null,
          params.fullName ?? null,
          params.isSuper ? 1 : 0,
          params.userId,
        ]
      );
      return;
    }

    await this.db.run(
      `INSERT INTO admins (user_id, username, full_name, is_super, added_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        params.userId,
        params.username ?? null,
        params.fullName ?? null,
        params.isSuper ? 1 : 0,
        params.addedBy ?? null,
        nowIso(),
      ]
    );
  }

  async removeAdmin(userId: number): Promise<{ removed: boolean; reason?: string }> {
    const row = await this.db.get<{ is_super: number }>(
      "SELECT is_super FROM admins WHERE user_id = ?",
      [userId]
    );

    if (!row) {
      return { removed: false, reason: "Admin topilmadi" };
    }
    if (Number(row.is_super) === 1) {
      return { removed: false, reason: "Super adminni o'chirib bo'lmaydi" };
    }

    await this.db.run("DELETE FROM admins WHERE user_id = ?", [userId]);
    return { removed: true };
  }

  // ==================== REQUIRED TARGETS ====================

  async listTargets(onlyActive = false): Promise<RequiredTarget[]> {
    const sql = onlyActive
      ? "SELECT * FROM required_targets WHERE is_active = 1 ORDER BY id ASC"
      : "SELECT * FROM required_targets ORDER BY id ASC";
    const rows = await this.db.all<Record<string, unknown>>(sql);
    return rows.map(mapTarget);
  }

  async getTargetById(id: number): Promise<RequiredTarget | null> {
    const row = await this.db.get<Record<string, unknown>>(
      "SELECT * FROM required_targets WHERE id = ?",
      [id]
    );
    return row ? mapTarget(row) : null;
  }

  async getTargetByChatId(chatId: string): Promise<RequiredTarget | null> {
    const row = await this.db.get<Record<string, unknown>>(
      "SELECT * FROM required_targets WHERE chat_id = ?",
      [chatId]
    );
    return row ? mapTarget(row) : null;
  }

  async upsertTarget(params: {
    chatId: string;
    title: string;
    username?: string | null;
    inviteLink?: string | null;
    chatType: "channel" | "group" | "supergroup";
    botIsAdmin: boolean;
    addedBy?: number | null;
  }): Promise<RequiredTarget> {
    const ts = nowIso();
    const existing = await this.getTargetByChatId(params.chatId);

    if (existing) {
      await this.db.run(
        `UPDATE required_targets
         SET title = ?,
             username = ?,
             invite_link = COALESCE(?, invite_link),
             chat_type = ?,
             bot_is_admin = ?,
             is_active = 1,
             updated_at = ?
         WHERE chat_id = ?`,
        [
          params.title,
          params.username ?? null,
          params.inviteLink ?? null,
          params.chatType,
          params.botIsAdmin ? 1 : 0,
          ts,
          params.chatId,
        ]
      );
      return (await this.getTargetByChatId(params.chatId))!;
    }

    const inserted = await this.db.get<{ id: number | string }>(
      `INSERT INTO required_targets
       (chat_id, title, username, invite_link, chat_type, is_active, bot_is_admin, added_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
       RETURNING id`,
      [
        params.chatId,
        params.title,
        params.username ?? null,
        params.inviteLink ?? null,
        params.chatType,
        params.botIsAdmin ? 1 : 0,
        params.addedBy ?? null,
        ts,
        ts,
      ]
    );

    return (await this.getTargetById(Number(inserted!.id)))!;
  }

  async setTargetActive(id: number, active: boolean): Promise<void> {
    await this.db.run(
      "UPDATE required_targets SET is_active = ?, updated_at = ? WHERE id = ?",
      [active ? 1 : 0, nowIso(), id]
    );
  }

  async updateTargetInviteLink(id: number, inviteLink: string | null): Promise<void> {
    await this.db.run(
      "UPDATE required_targets SET invite_link = ?, updated_at = ? WHERE id = ?",
      [inviteLink, nowIso(), id]
    );
  }

  async updateTargetBotAdminStatus(chatId: string, botIsAdmin: boolean): Promise<void> {
    await this.db.run(
      "UPDATE required_targets SET bot_is_admin = ?, updated_at = ? WHERE chat_id = ?",
      [botIsAdmin ? 1 : 0, nowIso(), chatId]
    );
  }

  async deleteTarget(id: number): Promise<boolean> {
    const res = await this.db.run("DELETE FROM required_targets WHERE id = ?", [id]);
    return res.rowCount > 0;
  }

  // ==================== MANAGED GROUPS ====================

  async listGroups(): Promise<ManagedGroup[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      "SELECT * FROM managed_groups ORDER BY updated_at DESC"
    );
    return rows.map(mapGroup);
  }

  async getGroup(chatId: string): Promise<ManagedGroup | null> {
    const row = await this.db.get<Record<string, unknown>>(
      "SELECT * FROM managed_groups WHERE chat_id = ?",
      [chatId]
    );
    return row ? mapGroup(row) : null;
  }

  async upsertGroup(params: {
    chatId: string;
    title: string;
    username?: string | null;
    botIsAdmin: boolean;
    canDeleteMessages: boolean;
    canRestrictMembers: boolean;
    memberStatus: string;
    defaultEnabled?: boolean;
  }): Promise<ManagedGroup> {
    const ts = nowIso();
    const existing = await this.getGroup(params.chatId);

    if (existing) {
      await this.db.run(
        `UPDATE managed_groups
         SET title = ?,
             username = ?,
             bot_is_admin = ?,
             can_delete_messages = ?,
             can_restrict_members = ?,
             member_status = ?,
             updated_at = ?
         WHERE chat_id = ?`,
        [
          params.title,
          params.username ?? null,
          params.botIsAdmin ? 1 : 0,
          params.canDeleteMessages ? 1 : 0,
          params.canRestrictMembers ? 1 : 0,
          params.memberStatus,
          ts,
          params.chatId,
        ]
      );
      return (await this.getGroup(params.chatId))!;
    }

    await this.db.run(
      `INSERT INTO managed_groups
       (chat_id, title, username, is_enabled, use_global_targets, bot_is_admin, can_delete_messages, can_restrict_members, member_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
      [
        params.chatId,
        params.title,
        params.username ?? null,
        params.defaultEnabled === false ? 0 : 1,
        params.botIsAdmin ? 1 : 0,
        params.canDeleteMessages ? 1 : 0,
        params.canRestrictMembers ? 1 : 0,
        params.memberStatus,
        ts,
        ts,
      ]
    );
    return (await this.getGroup(params.chatId))!;
  }

  async setGroupEnabled(chatId: string, enabled: boolean): Promise<void> {
    await this.db.run(
      "UPDATE managed_groups SET is_enabled = ?, updated_at = ? WHERE chat_id = ?",
      [enabled ? 1 : 0, nowIso(), chatId]
    );
  }

  async setGroupUseGlobalTargets(chatId: string, useGlobal: boolean): Promise<void> {
    await this.db.run(
      "UPDATE managed_groups SET use_global_targets = ?, updated_at = ? WHERE chat_id = ?",
      [useGlobal ? 1 : 0, nowIso(), chatId]
    );
  }

  async deleteGroup(chatId: string): Promise<void> {
    await this.db.run("DELETE FROM managed_groups WHERE chat_id = ?", [chatId]);
  }

  async getGroupCustomTargetIds(groupChatId: string): Promise<number[]> {
    const rows = await this.db.all<{ target_id: number | string }>(
      "SELECT target_id FROM group_targets WHERE group_chat_id = ?",
      [groupChatId]
    );
    return rows.map((r) => Number(r.target_id));
  }

  async toggleGroupCustomTarget(groupChatId: string, targetId: number): Promise<boolean> {
    const exists = await this.db.get<{ ok?: number }>(
      "SELECT 1 AS ok FROM group_targets WHERE group_chat_id = ? AND target_id = ?",
      [groupChatId, targetId]
    );

    if (exists?.ok) {
      await this.db.run(
        "DELETE FROM group_targets WHERE group_chat_id = ? AND target_id = ?",
        [groupChatId, targetId]
      );
      return false;
    }

    await this.db.run(
      "INSERT INTO group_targets (group_chat_id, target_id) VALUES (?, ?)",
      [groupChatId, targetId]
    );
    return true;
  }

  async getEffectiveTargetsForGroup(groupChatId: string): Promise<RequiredTarget[]> {
    const group = await this.getGroup(groupChatId);
    if (group && !group.useGlobalTargets) {
      const rows = await this.db.all<Record<string, unknown>>(
        `SELECT rt.*
         FROM required_targets rt
         INNER JOIN group_targets gt ON gt.target_id = rt.id
         WHERE gt.group_chat_id = ? AND rt.is_active = 1
         ORDER BY rt.id ASC`,
        [groupChatId]
      );
      return rows.map(mapTarget);
    }

    return this.listTargets(true);
  }

  // ==================== RESTRICTED USERS ====================

  async getRestrictedUser(
    groupChatId: string,
    userId: number
  ): Promise<RestrictedUser | null> {
    const row = await this.db.get<Record<string, unknown>>(
      "SELECT * FROM restricted_users WHERE group_chat_id = ? AND user_id = ?",
      [groupChatId, userId]
    );
    return row ? mapRestricted(row) : null;
  }

  async listRestrictedGroupsForUser(userId: number): Promise<RestrictedUser[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      "SELECT * FROM restricted_users WHERE user_id = ? AND is_muted = 1 ORDER BY last_warned_at DESC",
      [userId]
    );
    return rows.map(mapRestricted);
  }

  async upsertRestrictedUser(params: {
    groupChatId: string;
    userId: number;
    fullName?: string | null;
    username?: string | null;
    warningMessageId?: number | null;
    isMuted: boolean;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO restricted_users
       (group_chat_id, user_id, full_name, username, warning_message_id, last_warned_at, is_muted)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(group_chat_id, user_id) DO UPDATE SET
         full_name = COALESCE(excluded.full_name, restricted_users.full_name),
         username = COALESCE(excluded.username, restricted_users.username),
         warning_message_id = COALESCE(excluded.warning_message_id, restricted_users.warning_message_id),
         last_warned_at = excluded.last_warned_at,
         is_muted = excluded.is_muted`,
      [
        params.groupChatId,
        params.userId,
        params.fullName ?? null,
        params.username ?? null,
        params.warningMessageId ?? null,
        nowIso(),
        params.isMuted ? 1 : 0,
      ]
    );
  }

  async clearRestrictedUser(
    groupChatId: string,
    userId: number
  ): Promise<RestrictedUser | null> {
    const existing = await this.getRestrictedUser(groupChatId, userId);
    await this.db.run(
      "DELETE FROM restricted_users WHERE group_chat_id = ? AND user_id = ?",
      [groupChatId, userId]
    );
    return existing;
  }

  async clearRestrictedWarningMessage(
    groupChatId: string,
    userId: number
  ): Promise<void> {
    await this.db.run(
      "UPDATE restricted_users SET warning_message_id = NULL WHERE group_chat_id = ? AND user_id = ?",
      [groupChatId, userId]
    );
  }

  // ==================== SETTINGS ====================

  async getSettings(): Promise<BotSettings> {
    const rows = await this.db.all<{ key: string; value: string }>(
      "SELECT key, value FROM settings"
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));

    const mode = map.get("enforcement_mode");
    const enforcementMode: EnforcementMode =
      mode === "delete_only" ? "delete_only" : "mute_and_delete";
    const warningTemplate = map.get("warning_template") || DEFAULT_WARNING_TEMPLATE;
    const autoDeleteSeconds = Math.max(
      0,
      Number.parseInt(map.get("auto_delete_seconds") ?? "120", 10) || 0
    );
    const warnOnJoin = (map.get("warn_on_join") ?? "true") === "true";

    return {
      enforcementMode,
      warningTemplate,
      autoDeleteSeconds,
      warnOnJoin,
    };
  }

  async updateSetting(key: string, value: string): Promise<void> {
    await this.db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, value]
    );
  }

  // ==================== STATS & AUDIT LOGS ====================

  async incrementStat(
    key: "blocked_messages" | "muted_users" | "verified_users" | "auto_unmuted_users",
    by = 1
  ): Promise<void> {
    await this.db.run(
      "INSERT INTO stats (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = stats.value + excluded.value",
      [key, by]
    );
  }

  async addLog(params: {
    eventType:
      | "blocked"
      | "verified"
      | "auto_unmuted"
      | "admin_action"
      | "group_update"
      | "error";
    groupChatId?: string | null;
    userId?: number | null;
    details: string;
  }): Promise<void> {
    await this.db.run(
      "INSERT INTO audit_logs (event_type, group_chat_id, user_id, details, created_at) VALUES (?, ?, ?, ?, ?)",
      [
        params.eventType,
        params.groupChatId ?? null,
        params.userId ?? null,
        params.details,
        nowIso(),
      ]
    );

    await this.db.exec(
      "DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 500)"
    );
  }

  async listLogs(limit = 30): Promise<AuditLog[]> {
    const rows = await this.db.all<{
      id: number | string;
      event_type: string;
      group_chat_id: string | null;
      user_id: number | string | null;
      details: string;
      created_at: string;
    }>("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", [limit]);

    return rows.map((r) => ({
      id: Number(r.id),
      eventType: r.event_type,
      groupChatId: r.group_chat_id,
      userId: r.user_id !== null && r.user_id !== undefined ? Number(r.user_id) : null,
      details: r.details,
      createdAt: r.created_at,
    }));
  }

  async getStats(): Promise<BotStats> {
    const statRows = await this.db.all<{ key: string; value: number | string }>(
      "SELECT key, value FROM stats"
    );
    const statMap = new Map(statRows.map((r) => [r.key, Number(r.value)]));

    const targetCounts = (await this.db.get<{
      total: number | string;
      active: number | string;
    }>(
      "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active FROM required_targets"
    )) ?? { total: 0, active: 0 };

    const groupCounts = (await this.db.get<{
      total: number | string;
      active: number | string;
    }>(
      "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_enabled = 1 AND member_status = 'administrator' THEN 1 ELSE 0 END), 0) AS active FROM managed_groups"
    )) ?? { total: 0, active: 0 };

    const mutedCount = (await this.db.get<{ cnt: number | string }>(
      "SELECT COUNT(*) AS cnt FROM restricted_users WHERE is_muted = 1"
    )) ?? { cnt: 0 };

    return {
      blockedMessages: statMap.get("blocked_messages") ?? 0,
      mutedUsers: statMap.get("muted_users") ?? 0,
      verifiedUsers: statMap.get("verified_users") ?? 0,
      autoUnmutedUsers: statMap.get("auto_unmuted_users") ?? 0,
      activeTargets: Number(targetCounts.active),
      totalTargets: Number(targetCounts.total),
      activeGroups: Number(groupCounts.active),
      totalGroups: Number(groupCounts.total),
      currentlyMutedCount: Number(mutedCount.cnt),
    };
  }
}

function mapTarget(row: Record<string, unknown>): RequiredTarget {
  return {
    id: Number(row.id),
    chatId: String(row.chat_id),
    title: String(row.title),
    username: row.username ? String(row.username) : null,
    inviteLink: row.invite_link ? String(row.invite_link) : null,
    chatType: String(row.chat_type) as "channel" | "group" | "supergroup",
    isActive: Number(row.is_active) === 1,
    botIsAdmin: Number(row.bot_is_admin) === 1,
    addedBy: row.added_by !== null && row.added_by !== undefined ? Number(row.added_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapGroup(row: Record<string, unknown>): ManagedGroup {
  return {
    chatId: String(row.chat_id),
    title: String(row.title),
    username: row.username ? String(row.username) : null,
    isEnabled: Number(row.is_enabled) === 1,
    useGlobalTargets: Number(row.use_global_targets) === 1,
    botIsAdmin: Number(row.bot_is_admin) === 1,
    canDeleteMessages: Number(row.can_delete_messages) === 1,
    canRestrictMembers: Number(row.can_restrict_members) === 1,
    memberStatus: String(row.member_status),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapRestricted(row: Record<string, unknown>): RestrictedUser {
  return {
    groupChatId: String(row.group_chat_id),
    userId: Number(row.user_id),
    fullName: row.full_name ? String(row.full_name) : null,
    username: row.username ? String(row.username) : null,
    warningMessageId:
      row.warning_message_id !== null && row.warning_message_id !== undefined
        ? Number(row.warning_message_id)
        : null,
    lastWarnedAt: String(row.last_warned_at),
    isMuted: Number(row.is_muted) === 1,
  };
}
