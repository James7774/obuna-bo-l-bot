import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/db/database.js";
import { BotRepository } from "../src/db/repositories.js";
import { WebAdminServer } from "../src/web/server.js";

test("WebAdminServer serves dashboard, enforces auth, and updates settings/admins", async () => {
  const db = await openDatabase(":memory:");
  const repo = new BotRepository(db);
  await repo.syncSuperAdmins([101]);

  const web = new WebAdminServer({
    host: "127.0.0.1",
    port: 0,
    password: "super-secret-password",
    repo,
  });

  const { port } = await web.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Majburiy Obuna Bot/);

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);

    const unauthRes = await fetch(`${baseUrl}/api/state`);
    assert.equal(unauthRes.status, 401);

    const badLogin = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong" }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "super-secret-password" }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get("set-cookie");
    assert.ok(setCookie);
    const cookie = setCookie.split(";")[0];

    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: cookie },
    });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as {
      admins: Array<{ userId: number }>;
      settings: { enforcementMode: string };
    };
    assert.equal(state.admins.length, 1);
    assert.equal(state.settings.enforcementMode, "mute_and_delete");

    const setRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        enforcementMode: "delete_only",
        autoDeleteSeconds: 60,
        warnOnJoin: false,
      }),
    });
    assert.equal(setRes.status, 200);
    assert.equal((await repo.getSettings()).enforcementMode, "delete_only");
    assert.equal((await repo.getSettings()).autoDeleteSeconds, 60);
    assert.equal((await repo.getSettings()).warnOnJoin, false);

    const addAdminRes = await fetch(`${baseUrl}/api/admins`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({ userId: 303, fullName: "Ali" }),
    });
    assert.equal(addAdminRes.status, 201);
    assert.equal(await repo.isAdmin(303), true);

    const delAdminRes = await fetch(`${baseUrl}/api/admins/303`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(delAdminRes.status, 200);
    assert.equal(await repo.isAdmin(303), false);
  } finally {
    await web.stop();
    await db.close();
  }
});
