import crypto from "node:crypto";
import http, { IncomingMessage, ServerResponse } from "node:http";
import { Api } from "grammy";
import { refreshGroupMetadata, resolveAndSaveTarget } from "../bot/targetResolver.js";
import { BotRepository } from "../db/repositories.js";
import { renderDashboardHtml } from "./dashboardHtml.js";

export interface WebServerOptions {
  host: string;
  port: number;
  password: string;
  repo: BotRepository;
  api?: Api;
  botId?: number;
}

export class WebAdminServer {
  private server: http.Server | null = null;
  private readonly sessionSecret = crypto.randomBytes(32);

  constructor(private readonly options: WebServerOptions) {}

  start(): Promise<{ port: number; host: string }> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res).catch((err) => {
          this.sendJson(res, 500, {
            error: err instanceof Error ? err.message : "Server xatoligi",
          });
        });
      });

      server.on("error", reject);
      server.listen(this.options.port, this.options.host, () => {
        this.server = server;
        const addr = server.address();
        const boundPort =
          addr && typeof addr === "object" ? addr.port : this.options.port;
        resolve({ port: boundPort, host: this.options.host });
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close(() => {
        this.server = null;
        resolve();
      });
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    if (method === "GET" && pathname === "/health") {
      this.sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "GET" && pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderDashboardHtml());
      return;
    }

    if (method === "POST" && pathname === "/api/login") {
      const body = await this.readJsonBody(req);
      const password = String(body.password ?? "");
      if (!this.safeEqual(password, this.options.password)) {
        this.sendJson(res, 401, { error: "Noto'g'ri parol" });
        return;
      }
      const token = this.signToken();
      res.setHeader(
        "Set-Cookie",
        `admin_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=86400`
      );
      this.sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && pathname === "/api/logout") {
      res.setHeader(
        "Set-Cookie",
        "admin_session=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0"
      );
      this.sendJson(res, 200, { ok: true });
      return;
    }

    if (!this.isAuthenticated(req)) {
      this.sendJson(res, 401, { error: "Avtorizatsiya talab qilinadi" });
      return;
    }

    if (method === "GET" && pathname === "/api/state") {
      const rawGroups = await this.options.repo.listGroups();
      const groups = await Promise.all(
        rawGroups.map(async (g) => ({
          ...g,
          customTargetIds: await this.options.repo.getGroupCustomTargetIds(g.chatId),
        }))
      );
      this.sendJson(res, 200, {
        stats: await this.options.repo.getStats(),
        targets: await this.options.repo.listTargets(false),
        groups,
        settings: await this.options.repo.getSettings(),
        admins: await this.options.repo.listAdmins(),
        logs: await this.options.repo.listLogs(40),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/targets") {
      const body = await this.readJsonBody(req);
      const rawInput = String(body.rawInput ?? "").trim();
      const inviteLink = body.inviteLink ? String(body.inviteLink).trim() : undefined;

      if (!rawInput) {
        this.sendJson(res, 400, { error: "Kanal manzili bo'sh bo'lmasligi kerak" });
        return;
      }
      if (!this.options.api || !this.options.botId) {
        this.sendJson(res, 503, { error: "Telegram API ulanmagan" });
        return;
      }

      const result = await resolveAndSaveTarget(
        this.options.api,
        this.options.repo,
        this.options.botId,
        { rawInput, explicitInviteLink: inviteLink }
      );
      if (!result.ok) {
        this.sendJson(res, 400, { error: result.error });
        return;
      }
      this.sendJson(res, 201, result);
      return;
    }

    if (pathname.startsWith("/api/targets/")) {
      const id = Number(pathname.slice("/api/targets/".length));
      if (!Number.isSafeInteger(id)) {
        this.sendJson(res, 400, { error: "Noto'g'ri ID" });
        return;
      }
      if (method === "PATCH") {
        const body = await this.readJsonBody(req);
        if (typeof body.isActive === "boolean") {
          await this.options.repo.setTargetActive(id, body.isActive);
        }
        if (typeof body.inviteLink === "string") {
          await this.options.repo.updateTargetInviteLink(
            id,
            body.inviteLink.trim() || null
          );
        }
        this.sendJson(res, 200, { ok: true });
        return;
      }
      if (method === "DELETE") {
        await this.options.repo.deleteTarget(id);
        this.sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (pathname.startsWith("/api/groups/")) {
      const rest = pathname.slice("/api/groups/".length);
      const segments = rest.split("/");
      const chatId = decodeURIComponent(segments[0] ?? "");
      if (!chatId) {
        this.sendJson(res, 400, { error: "Noto'g'ri guruh ID" });
        return;
      }

      if (segments.length === 1 && method === "PATCH") {
        const body = await this.readJsonBody(req);
        if (typeof body.isEnabled === "boolean") {
          await this.options.repo.setGroupEnabled(chatId, body.isEnabled);
        }
        if (typeof body.useGlobalTargets === "boolean") {
          await this.options.repo.setGroupUseGlobalTargets(chatId, body.useGlobalTargets);
        }
        this.sendJson(res, 200, { ok: true });
        return;
      }

      if (segments.length === 2 && segments[1] === "refresh" && method === "POST") {
        if (!this.options.api || !this.options.botId) {
          this.sendJson(res, 503, { error: "Telegram API ulanmagan" });
          return;
        }
        const resRefresh = await refreshGroupMetadata(
          this.options.api,
          this.options.repo,
          this.options.botId,
          chatId
        );
        this.sendJson(res, resRefresh.ok ? 200 : 400, resRefresh);
        return;
      }

      if (segments.length === 3 && segments[1] === "targets" && method === "POST") {
        const targetId = Number(segments[2]);
        const enabled = await this.options.repo.toggleGroupCustomTarget(chatId, targetId);
        this.sendJson(res, 200, { enabled });
        return;
      }
    }

    if (method === "PUT" && pathname === "/api/settings") {
      const body = await this.readJsonBody(req);
      if (body.enforcementMode === "mute_and_delete" || body.enforcementMode === "delete_only") {
        await this.options.repo.updateSetting("enforcement_mode", body.enforcementMode);
      }
      if (typeof body.autoDeleteSeconds === "number" && body.autoDeleteSeconds >= 0) {
        await this.options.repo.updateSetting(
          "auto_delete_seconds",
          String(Math.floor(body.autoDeleteSeconds))
        );
      }
      if (typeof body.warnOnJoin === "boolean") {
        await this.options.repo.updateSetting("warn_on_join", body.warnOnJoin ? "true" : "false");
      }
      if (typeof body.warningTemplate === "string" && body.warningTemplate.trim()) {
        await this.options.repo.updateSetting("warning_template", body.warningTemplate.trim());
      }
      this.sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && pathname === "/api/admins") {
      const body = await this.readJsonBody(req);
      const userId = Number(body.userId);
      if (!Number.isSafeInteger(userId) || userId <= 0) {
        this.sendJson(res, 400, { error: "Yaroqli User ID kiriting" });
        return;
      }
      await this.options.repo.upsertAdmin({
        userId,
        fullName: body.fullName ? String(body.fullName).trim() : null,
        isSuper: false,
      });
      this.sendJson(res, 201, { ok: true });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/admins/")) {
      const userId = Number(pathname.slice("/api/admins/".length));
      const resDel = await this.options.repo.removeAdmin(userId);
      if (!resDel.removed) {
        this.sendJson(res, 400, { error: resDel.reason ?? "O'chirib bo'lmadi" });
        return;
      }
      this.sendJson(res, 200, { ok: true });
      return;
    }

    this.sendJson(res, 404, { error: "Topilmadi" });
  }

  private signToken(): string {
    const exp = Date.now() + 86_400_000;
    const payload = String(exp);
    const sig = crypto
      .createHmac("sha256", this.sessionSecret)
      .update(payload)
      .digest("hex");
    return `${payload}.${sig}`;
  }

  private isAuthenticated(req: IncomingMessage): boolean {
    const cookieHeader = req.headers.cookie ?? "";
    const match = cookieHeader.match(/(?:^|;\s*)admin_session=([^;]+)/);
    if (!match) return false;
    const [payload, sig] = match[1].split(".");
    if (!payload || !sig) return false;

    const exp = Number(payload);
    if (!Number.isFinite(exp) || exp < Date.now()) return false;

    const expectedSig = crypto
      .createHmac("sha256", this.sessionSecret)
      .update(payload)
      .digest("hex");
    return this.safeEqual(sig, expectedSig);
  }

  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  private readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > 1024 * 1024) {
          reject(new Error("So'rov hajmi juda katta"));
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        if (!raw) {
          resolve({});
          return;
        }
        try {
          resolve(JSON.parse(raw) as Record<string, unknown>);
        } catch {
          reject(new Error("JSON formati noto'g'ri"));
        }
      });
      req.on("error", reject);
    });
  }

  private sendJson(res: ServerResponse, status: number, data: unknown): void {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
  }
}
