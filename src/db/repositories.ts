import { DatabaseSync } from "node:sqlite";
import { DEFAULT_WARNING_TEMPLATE } from "./database.js";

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
  constructor(private readonly db: DatabaseSync) {}

  // ==================== ADMINS ====================

  syncSuperAdmins(superAdminIds: number[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO admins (user_id, is_super, created_at)
      VALUES (?, 1, ?)
      ON CONFLICT(user_id) DO UPDATE SET is_super = 1
    `);
    const ts = nowIso();
    for (const id of superAdminIds) {
      stmt.run(id, ts);
    }
  }

  isAdmin(userId: number): boolean {
    const row = this.db
      .prepare("SELECT 1 AS ok FROM admins WHERE user_id = ?")
      .get(userId) as { ok?: number } | undefined;
    return Boolean(row?.ok);
  }

  listAdmins(): AdminRecord[] {
    const rows = this.db
      .prepare(
        "SELECT user_id, username, full_name, is_super, added_by, created_at FROM admins ORDER BY is_super DESC, created_at ASC"
      )
      .all() as Array<{
      user_id: number;
      username: string | null;
      full_name: string | null;
      is_super: number;
      added_by: number | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      userId: r.user_id,
      username: r.username,
      fullName: r.full_name,
      isSuper: r.is_super === 1,
      addedBy: r.added_by,
      createdAt: r.created_at,
    }));
  }

  upsertAdmin(params: {
    userId: number;
    username?: string | null;
    fullName?: string | null;
    isSuper?: boolean;
    addedBy?: number | null;
  }): void {
    const existing = this.db
      .prepare("SELECT is_super FROM admins WHERE user_id = ?")
      .get(params.userId) as { is_super: number } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE admins
           SET username = COALESCE(?, username),
               full_name = COALESCE(?, full_name),
               is_super = CASE WHEN ? = 1 THEN 1 ELSE is_super END
           WHERE user_id = ?`
        )
        .run(
          params.username ?? null,
          params.fullName ?? null,
          params.isSuper ? 1 : 0,
          params.userId
        );
      return;
    }

    this.db
      .prepare(
        `INSERT INTO admins (user_id, username, full_name, is_super, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.userId,
        params.username ?? null,
        params.fullName ?? null,
        params.isSuper ? 1 : 0,
        params.addedBy ?? null,
        nowIso()
      );
  }

  removeAdmin(userId: number): { removed: boolean; reason?: string } {
    const row = this.db
      .prepare("SELECT is_super FROM admins WHERE user_id = ?")
      .get(userId) as { is_super: number } | undefined;

    if (!row) {
      return { removed: false, reason: "Admin topilmadi" };
    }
    if (row.is_super === 1) {
      return { removed: false, reason: "Super adminni o'chirib bo'lmaydi" };
    }

    this.db.prepare("DELETE FROM admins WHERE user_id = ?").run(userId);
    return { removed: true };
  }

  // ==================== REQUIRED TARGETS ====================

  listTargets(onlyActive = false): RequiredTarget[] {
    const sql = onlyActive
      ? "SELECT * FROM required_targets WHERE is_active = 1 ORDER BY id ASC"
      : "SELECT * FROM required_targets ORDER BY id ASC";
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map(mapTarget);
  }

  getTargetById(id: number): RequiredTarget | null {
    const row = this.db
      .prepare("SELECT * FROM required_targets WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapTarget(row) : null;
  }

  getTargetByChatId(chatId: string): RequiredTarget | null {
    const row = this.db
      .prepare("SELECT * FROM required_targets WHERE chat_id = ?")
      .get(chatId) as Record<string, unknown> | undefined;
    return row ? mapTarget(row) : null;
  }

  upsertTarget(params: {
    chatId: string;
    title: string;
    username?: string | null;
    inviteLink?: string | null;
    chatType: "channel" | "group" | "supergroup";
    botIsAdmin: boolean;
    addedBy?: number | null;
  }): RequiredTarget {
    const ts = nowIso();
    const existing = this.getTargetByChatId(params.chatId);

    if (existing) {
      this.db
        .prepare(
          `UPDATE required_targets
           SET title = ?,
               username = ?,
               invite_link = COALESCE(?, invite_link),
               chat_type = ?,
               bot_is_admin = ?,
               is_active = 1,
               updated_at = ?
           WHERE chat_id = ?`
        )
        .run(
          params.title,
          params.username ?? null,
          params.inviteLink ?? null,
          params.chatType,
          params.botIsAdmin ? 1 : 0,
          ts,
          params.chatId
        );
      return this.getTargetByChatId(params.chatId)!;
    }

    const res = this.db
      .prepare(
        `INSERT INTO required_targets
         (chat_id, title, username, invite_link, chat_type, is_active, bot_is_admin, added_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
      )
      .run(
        params.chatId,
        params.title,
        params.username ?? null,
        params.inviteLink ?? null,
        params.chatType,
        params.botIsAdmin ? 1 : 0,
        params.addedBy ?? null,
        ts,
        ts
      );

    return this.getTargetById(Number(res.lastInsertRowid))!;
  }

  setTargetActive(id: number, active: boolean): void {
    this.db
      .prepare("UPDATE required_targets SET is_active = ?, updated_at = ? WHERE id = ?")
      .run(active ? 1 : 0, nowIso(), id);
  }

  updateTargetInviteLink(id: number, inviteLink: string | null): void {
    this.db
      .prepare("UPDATE required_targets SET invite_link = ?, updated_at = ? WHERE id = ?")
      .run(inviteLink, nowIso(), id);
  }

  updateTargetBotAdminStatus(chatId: string, botIsAdmin: boolean): void {
    this.db
      .prepare("UPDATE required_targets SET bot_is_admin = ?, updated_at = ? WHERE chat_id = ?")
      .run(botIsAdmin ? 1 : 0, nowIso(), chatId);
  }

  deleteTarget(id: number): boolean {
    const res = this.db.prepare("DELETE FROM required_targets WHERE id = ?").run(id);
    return res.changes > 0;
  }

  // ==================== MANAGED GROUPS ====================

  listGroups(): ManagedGroup[] {
    const rows = this.db
      .prepare("SELECT * FROM managed_groups ORDER BY updated_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapGroup);
  }

  getGroup(chatId: string): ManagedGroup | null {
    const row = this.db
      .prepare("SELECT * FROM managed_groups WHERE chat_id = ?")
      .get(chatId) as Record<string, unknown> | undefined;
    return row ? mapGroup(row) : null;
  }

  upsertGroup(params: {
    chatId: string;
    title: string;
    username?: string | null;
    botIsAdmin: boolean;
    canDeleteMessages: boolean;
    canRestrictMembers: boolean;
    memberStatus: string;
    defaultEnabled?: boolean;
  }): ManagedGroup {
    const ts = nowIso();
    const existing = this.getGroup(params.chatId);

    if (existing) {
      this.db
        .prepare(
          `UPDATE managed_groups
           SET title = ?,
               username = ?,
               bot_is_admin = ?,
               can_delete_messages = ?,
               can_restrict_members = ?,
               member_status = ?,
               updated_at = ?
           WHERE chat_id = ?`
        )
        .run(
          params.title,
          params.username ?? null,
          params.botIsAdmin ? 1 : 0,
          params.canDeleteMessages ? 1 : 0,
          params.canRestrictMembers ? 1 : 0,
          params.memberStatus,
          ts,
          params.chatId
        );
      return this.getGroup(params.chatId)!;
    }

    this.db
      .prepare(
        `INSERT INTO managed_groups
         (chat_id, title, username, is_enabled, use_global_targets, bot_is_admin, can_delete_messages, can_restrict_members, member_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.chatId,
        params.title,
        params.username ?? null,
        params.defaultEnabled === false ? 0 : 1,
        params.botIsAdmin ? 1 : 0,
        params.canDeleteMessages ? 1 : 0,
        params.canRestrictMembers ? 1 : 0,
        params.memberStatus,
        ts,
        ts
      );
    return this.getGroup(params.chatId)!;
  }

  setGroupEnabled(chatId: string, enabled: boolean): void {
    this.db
      .prepare("UPDATE managed_groups SET is_enabled = ?, updated_at = ? WHERE chat_id = ?")
      .run(enabled ? 1 : 0, nowIso(), chatId);
  }

  setGroupUseGlobalTargets(chatId: string, useGlobal: boolean): void {
    this.db
      .prepare(
        "UPDATE managed_groups SET use_global_targets = ?, updated_at = ? WHERE chat_id = ?"
      )
      .run(useGlobal ? 1 : 0, nowIso(), chatId);
  }

  deleteGroup(chatId: string): void {
    this.db.prepare("DELETE FROM managed_groups WHERE chat_id = ?").run(chatId);
  }

  getGroupCustomTargetIds(groupChatId: string): number[] {
    const rows = this.db
      .prepare("SELECT target_id FROM group_targets WHERE group_chat_id = ?")
      .all(groupChatId) as Array<{ target_id: number }>;
    return rows.map((r) => r.target_id);
  }

  toggleGroupCustomTarget(groupChatId: string, targetId: number): boolean {
    const exists = this.db
      .prepare(
        "SELECT 1 AS ok FROM group_targets WHERE group_chat_id = ? AND target_id = ?"
      )
      .get(groupChatId, targetId) as { ok?: number } | undefined;

    if (exists?.ok) {
      this.db
        .prepare("DELETE FROM group_targets WHERE group_chat_id = ? AND target_id = ?")
        .run(groupChatId, targetId);
      return false;
    }

    this.db
      .prepare("INSERT INTO group_targets (group_chat_id, target_id) VALUES (?, ?)")
      .run(groupChatId, targetId);
    return true;
  }

  getEffectiveTargetsForGroup(groupChatId: string): RequiredTarget[] {
    const group = this.getGroup(groupChatId);
    if (group && !group.useGlobalTargets) {
      const rows = this.db
        .prepare(
          `SELECT rt.*
           FROM required_targets rt
           INNER JOIN group_targets gt ON gt.target_id = rt.id
           WHERE gt.group_chat_id = ? AND rt.is_active = 1
           ORDER BY rt.id ASC`
        )
        .all(groupChatId) as Array<Record<string, unknown>>;
      return rows.map(mapTarget);
    }

    return this.listTargets(true);
  }

  // ==================== RESTRICTED USERS ====================

  getRestrictedUser(groupChatId: string, userId: number): RestrictedUser | null {
    const row = this.db
      .prepare("SELECT * FROM restricted_users WHERE group_chat_id = ? AND user_id = ?")
      .get(groupChatId, userId) as Record<string, unknown> | undefined;
    return row ? mapRestricted(row) : null;
  }

  listRestrictedGroupsForUser(userId: number): RestrictedUser[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM restricted_users WHERE user_id = ? AND is_muted = 1 ORDER BY last_warned_at DESC"
      )
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map(mapRestricted);
  }

  upsertRestrictedUser(params: {
    groupChatId: string;
    userId: number;
    fullName?: string | null;
    username?: string | null;
    warningMessageId?: number | null;
    isMuted: boolean;
  }): void {
    this.db
      .prepare(
        `INSERT INTO restricted_users
         (group_chat_id, user_id, full_name, username, warning_message_id, last_warned_at, is_muted)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_chat_id, user_id) DO UPDATE SET
           full_name = COALESCE(excluded.full_name, restricted_users.full_name),
           username = COALESCE(excluded.username, restricted_users.username),
           warning_message_id = COALESCE(excluded.warning_message_id, restricted_users.warning_message_id),
           last_warned_at = excluded.last_warned_at,
           is_muted = excluded.is_muted`
      )
      .run(
        params.groupChatId,
        params.userId,
        params.fullName ?? null,
        params.username ?? null,
        params.warningMessageId ?? null,
        nowIso(),
        params.isMuted ? 1 : 0
      );
  }

  clearRestrictedUser(groupChatId: string, userId: number): RestrictedUser | null {
    const existing = this.getRestrictedUser(groupChatId, userId);
    this.db
      .prepare("DELETE FROM restricted_users WHERE group_chat_id = ? AND user_id = ?")
      .run(groupChatId, userId);
    return existing;
  }

  clearRestrictedWarningMessage(groupChatId: string, userId: number): void {
    this.db
      .prepare(
        "UPDATE restricted_users SET warning_message_id = NULL WHERE group_chat_id = ? AND user_id = ?"
      )
      .run(groupChatId, userId);
  }

  // ==================== SETTINGS ====================

  getSettings(): BotSettings {
    const rows = this.db.prepare("SELECT key, value FROM settings").all() as Array<{
      key: string;
      value: string;
    }>;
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

  updateSetting(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(key, value);
  }

  // ==================== STATS & AUDIT LOGS ====================

  incrementStat(
    key: "blocked_messages" | "muted_users" | "verified_users" | "auto_unmuted_users",
    by = 1
  ): void {
    this.db
      .prepare(
        "INSERT INTO stats (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + ?"
      )
      .run(key, by, by);
  }

  addLog(params: {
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
  }): void {
    this.db
      .prepare(
        "INSERT INTO audit_logs (event_type, group_chat_id, user_id, details, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .run(
        params.eventType,
        params.groupChatId ?? null,
        params.userId ?? null,
        params.details,
        nowIso()
      );

    // Keep last 500 logs to prevent unbounded database growth
    this.db.exec(
      "DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 500)"
    );
  }

  listLogs(limit = 30): AuditLog[] {
    const rows = this.db
      .prepare("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<{
      id: number;
      event_type: string;
      group_chat_id: string | null;
      user_id: number | null;
      details: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      groupChatId: r.group_chat_id,
      userId: r.user_id,
      details: r.details,
      createdAt: r.created_at,
    }));
  }

  getStats(): BotStats {
    const statRows = this.db.prepare("SELECT key, value FROM stats").all() as Array<{
      key: string;
      value: number;
    }>;
    const statMap = new Map(statRows.map((r) => [r.key, r.value]));

    const targetCounts = this.db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active FROM required_targets"
      )
      .get() as { total: number; active: number };

    const groupCounts = this.db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_enabled = 1 AND member_status = 'administrator' THEN 1 ELSE 0 END), 0) AS active FROM managed_groups"
      )
      .get() as { total: number; active: number };

    const mutedCount = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM restricted_users WHERE is_muted = 1")
      .get() as { cnt: number };

    return {
      blockedMessages: statMap.get("blocked_messages") ?? 0,
      mutedUsers: statMap.get("muted_users") ?? 0,
      verifiedUsers: statMap.get("verified_users") ?? 0,
      autoUnmutedUsers: statMap.get("auto_unmuted_users") ?? 0,
      activeTargets: targetCounts.active,
      totalTargets: targetCounts.total,
      activeGroups: groupCounts.active,
      totalGroups: groupCounts.total,
      currentlyMutedCount: mutedCount.cnt,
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
