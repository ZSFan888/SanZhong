import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import worker from "../worker/index.js";
import { ensureDatabase } from "../worker/database.js";

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind(...values) {
      return prepare(sql, values);
    },
    async first() {
      return sqlite.prepare(sql).get(...args) || null;
    },
    async all() {
      return { results: sqlite.prepare(sql).all(...args) };
    },
    async run() {
      const result = sqlite.prepare(sql).run(...args);
      return { meta: { changes: Number(result.changes) }, results: [] };
    },
  });
  const DB = {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map(({ sql, args }) => {
          const item = sqlite.prepare(sql);
          return item.columns().length
            ? { results: item.all(...args) }
            : {
                results: [],
                meta: { changes: Number(item.run(...args).changes) },
              };
        });
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    DB,
    ASSETS: { fetch: async () => new Response("<html>Home</html>") },
    R2: {},
  };
  const cookies = new Map();
  const client =
    (id = "admin") =>
    async (path, method = "GET", body) => {
      const headers = {
        "X-SanZhong": "1",
        Origin: "https://site.test",
        "CF-Connecting-IP": id,
      };
      if (cookies.has(id))
        headers.Cookie = [...cookies.get(id)]
          .map(([key, value]) => `${key}=${value}`)
          .join("; ");
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const response = await worker.fetch(
        new Request("https://site.test" + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        env,
        { waitUntil() {} },
      );
      const cookie = response.headers.get("Set-Cookie");
      if (cookie) {
        const [key, value] = cookie.split(";")[0].split("=");
        if (!cookies.has(id)) cookies.set(id, new Map());
        cookies.get(id).set(key, value);
      }
      return response;
    };
  return { sqlite, env, DB, client, close: () => sqlite.close() };
}
const password = "a-long-admin-password";
test("first homepage visit creates empty database automatically and setup is single-use", async () => {
  const f = fixture();
  try {
    const a = f.client(),
      outsider = f.client("visitor");
    assert.equal((await a("/")).status, 200);
    assert.deepEqual(await (await a("/api/config")).json(), {
      initialized: false,
    });
    assert.equal((await a("/api/memories", "POST", {})).status, 409);
    assert.equal(
      f.sqlite.prepare("SELECT COUNT(*) AS count FROM d1_migrations").get()
        .count,
      3,
    );
    assert.equal(
      (await a("/api/setup", "POST", { password: "short" })).status,
      400,
    );
    assert.equal((await a("/api/setup", "POST", { password })).status, 201);
    assert.equal(
      (await outsider("/api/setup", "POST", { password: "another-password" }))
        .status,
      409,
    );
    assert.equal((await outsider("/api/admin/settings")).status, 401);
    const saved = f.sqlite.prepare("SELECT * FROM app_settings").get();
    assert.notEqual(saved.password_hash, password);
    assert.equal(saved.password_hash.length, 64);
    assert.equal((await a("/api/admin/settings")).status, 200);
    await Promise.all([ensureDatabase(f.DB), ensureDatabase(f.DB)]);
    assert.equal(
      f.sqlite.prepare("SELECT COUNT(*) AS count FROM app_settings").get()
        .count,
      1,
    );
  } finally {
    f.close();
  }
});
test("admin settings persist, mask passwords, apply limits and stay private", async () => {
  const f = fixture();
  try {
    const a = f.client(),
      visitor = f.client("visitor");
    await a("/api/setup", "POST", { password });
    const settings = {
      storageProvider: "webdav",
      webdavUrl: "https://dav.example/class/",
      webdavUsername: "student",
      webdavPassword: "private-app-password",
      siteTitle: "班级纪念册",
      wallTitle: "我们的回忆",
      maxFileMiB: 5,
      maxAttachments: 2,
      postsPer10Min: 1,
    };
    assert.equal((await a("/api/admin/settings", "PUT", settings)).status, 200);
    const publicResponse = await (await visitor("/api/config")).json();
    assert.deepEqual(
      Object.fromEntries(
        [
          "initialized",
          "siteTitle",
          "wallTitle",
          "maxFileSize",
          "maxAttachments",
        ].map((key) => [key, publicResponse[key]]),
      ),
      {
        initialized: true,
        siteTitle: "班级纪念册",
        wallTitle: "我们的回忆",
        maxFileSize: 5 * 1024 * 1024,
        maxAttachments: 2,
      },
    );
    const secret = await (await a("/api/admin/settings")).json();
    assert.equal(secret.webdavPasswordSet, true);
    assert.equal(secret.webdavPassword, undefined);
    assert.equal(
      (await visitor("/api/admin/settings", "PUT", settings)).status,
      401,
    );
    assert.equal(
      (
        await a("/api/admin/settings", "PUT", {
          webdavPassword: "",
          maxAttachments: 1,
        })
      ).status,
      200,
    );
    assert.equal(
      JSON.parse(
        f.sqlite.prepare("SELECT config FROM app_settings").get().config,
      ).webdavPassword,
      "private-app-password",
    );
    assert.equal(
      (await a("/api/admin/settings", "PUT", { maxFileMiB: 31 })).status,
      400,
    );
    assert.equal(
      (
        await visitor("/api/memories", "POST", {
          id: crypto.randomUUID(),
          nickname: "同学",
          text: "留言",
          mediaIds: [],
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await visitor("/api/memories", "POST", {
          id: crypto.randomUUID(),
          nickname: "同学",
          text: "留言",
          mediaIds: [],
        })
      ).status,
      429,
    );
  } finally {
    f.close();
  }
});

test("appearance and publishing rules validate, persist, and apply on the server", async () => {
  const f = fixture();
  try {
    const a = f.client(),
      guest = f.client("guest");
    await a("/api/setup", "POST", { password });
    const config = {
      storageProvider: "r2",
      accentTheme: "lilac",
      glassOpacity: 55,
      glassBlur: 30,
      mobileColumns: 2,
      desktopColumns: 4,
      announcement: "公告",
      footerText: "下次见",
      showLikes: false,
      showDates: false,
      showFooter: false,
      animationsEnabled: false,
      publishingEnabled: false,
      pageSize: 12,
      maxTextLength: 10,
      allowImages: false,
      allowVideos: false,
    };
    assert.equal((await a("/api/admin/settings", "PUT", config)).status, 200);
    const shown = await (await guest("/api/config")).json();
    assert.equal(shown.accentTheme, "lilac");
    assert.equal(shown.publishingEnabled, false);
    assert.equal(shown.mobileColumns, 2);
    const oldConfig = JSON.parse(
      f.sqlite.prepare("SELECT config FROM app_settings").get().config,
    );
    delete oldConfig.mobileLayoutVersion;
    oldConfig.mobileColumns = 1;
    f.sqlite
      .prepare("UPDATE app_settings SET config=? WHERE id=1")
      .run(JSON.stringify(oldConfig));
    assert.equal((await (await guest("/api/config")).json()).mobileColumns, 2);
    await a("/api/admin/settings", "PUT", { mobileColumns: 1 });
    assert.equal((await (await guest("/api/config")).json()).mobileColumns, 1);
    assert.equal(shown.webdavPassword, undefined);
    assert.equal(
      (
        await guest("/api/memories", "POST", {
          id: crypto.randomUUID(),
          nickname: "同学",
          text: "留言",
          mediaIds: [],
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await guest(`/api/memories/${crypto.randomUUID()}/like`, "PUT", {
          liked: true,
        })
      ).status,
      403,
    );
    await a("/api/admin/settings", "PUT", { publishingEnabled: true });
    assert.equal(
      (
        await guest("/api/memories", "POST", {
          id: crypto.randomUUID(),
          nickname: "同学",
          text: "x".repeat(11),
          mediaIds: [],
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await guest("/api/memories", "POST", {
          id: crypto.randomUUID(),
          nickname: "同学",
          text: "短留言",
          mediaIds: [],
        })
      ).status,
      201,
    );
    for (const value of [
      { accentTheme: "unknown" },
      { glassBlur: 100 },
      { glassOpacity: 0 },
      { showDates: "yes" },
      { mobileColumns: 3 },
      { pageSize: 1 },
      { maxTextLength: 2001 },
    ])
      assert.equal((await a("/api/admin/settings", "PUT", value)).status, 400);
  } finally {
    f.close();
  }
});
test("login, password rotation, logout and unauthorized deletion", async () => {
  const f = fixture();
  try {
    const a = f.client(),
      b = f.client("second"),
      guest = f.client("guest");
    await a("/api/setup", "POST", { password });
    assert.equal(
      (await b("/api/admin/login", "POST", { password: "incorrect-password" }))
        .status,
      401,
    );
    assert.equal(
      (await b("/api/admin/login", "POST", { password })).status,
      200,
    );
    assert.equal(
      (
        await a("/api/admin/password", "PUT", {
          currentPassword: password,
          newPassword: "new-password-12345",
        })
      ).status,
      200,
    );
    assert.equal((await b("/api/admin/settings")).status, 401);
    assert.equal(
      (await guest(`/api/admin/memories/${crypto.randomUUID()}`, "DELETE"))
        .status,
      401,
    );
    assert.equal((await a("/api/admin/settings")).status, 200);
    assert.equal((await a("/api/admin/logout", "POST")).status, 200);
    assert.equal((await a("/api/admin/settings")).status, 401);
    assert.equal(
      (await b("/api/admin/login", "POST", { password })).status,
      401,
    );
    assert.equal(
      (await b("/api/admin/login", "POST", { password: "new-password-12345" }))
        .status,
      200,
    );
  } finally {
    f.close();
  }
});
test("automatic upgrade preserves old media and imports legacy configuration on setup", async () => {
  const f = fixture();
  try {
    f.sqlite.exec(
      await fs.readFile(
        new URL("../migrations/0001_initial.sql", import.meta.url),
        "utf8",
      ),
    );
    f.sqlite.exec(
      "INSERT INTO media(id,owner_id,name,mime,size,created_at) VALUES('old','owner','photo','image/png',20,1)",
    );
    Object.assign(f.env, {
      STORAGE_PROVIDER: "webdav",
      WEBDAV_URL: "https://dav.example/",
      WEBDAV_USERNAME: "old-user",
      WEBDAV_PASSWORD: "old-pass",
    });
    const a = f.client();
    assert.equal((await a("/")).status, 200);
    assert.equal((await a("/api/setup", "POST", { password })).status, 201);
    assert.equal(
      f.sqlite.prepare("SELECT storage FROM media WHERE id='old'").get()
        .storage,
      "r2",
    );
    assert.equal(
      (await (await a("/api/admin/settings")).json()).webdavUsername,
      "old-user",
    );
  } finally {
    f.close();
  }
});

test("admin login is rate-limited and storage tests do not disclose or persist submitted passwords", async (t) => {
  const f = fixture();
  const files = new Map();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(
      options.headers.Authorization,
      `Basic ${btoa("student:secret-for-test")}`,
    );
    if (options.method === "MKCOL") return new Response(null, { status: 405 });
    if (options.method === "PUT") {
      files.set(url, options.body);
      return new Response(null, { status: 201 });
    }
    if (options.method === "DELETE") {
      files.delete(url);
      return new Response(null, { status: 204 });
    }
    const data = files.get(url);
    return new Response(options.method === "HEAD" ? null : data, {
      headers: { "Content-Length": String(data.length) },
    });
  });
  try {
    const admin = f.client(),
      guest = f.client("guest");
    await admin("/api/setup", "POST", { password });
    const test = await admin("/api/admin/storage-test", "POST", {
      storageProvider: "webdav",
      webdavUrl: "https://dav.example/",
      webdavUsername: "student",
      webdavPassword: "secret-for-test",
    });
    assert.deepEqual(await test.json(), { ok: true });
    assert.equal(files.size, 0);
    assert.equal(
      JSON.parse(
        f.sqlite.prepare("SELECT config FROM app_settings").get().config,
      ).webdavPassword,
      "",
    );
    assert.equal(
      (await guest("/api/admin/storage-test", "POST", {})).status,
      401,
    );
    for (let i = 0; i < 10; i++)
      assert.equal(
        (
          await guest("/api/admin/login", "POST", {
            password: "incorrect-password",
          })
        ).status,
        401,
      );
    assert.equal(
      (await guest("/api/admin/login", "POST", { password })).status,
      429,
    );
  } finally {
    f.close();
  }
});
