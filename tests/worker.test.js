import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import worker from "../worker/index.js";
import { DEFAULT_CONFIG } from "../worker/admin.js";
import { adminStatements } from "../worker/schema.js";
import { describeDevice } from "../shared/device.js";
import {
  MAX_FILE_SIZE,
  PAGE_SIZE,
  matchesSignature,
  mediaType,
} from "../shared/limits.js";

const schema = await fs.readFile(
  new URL("../migrations/0001_initial.sql", import.meta.url),
  "utf8",
);
const storageSchema = await fs.readFile(
  new URL("../migrations/0002_media_storage.sql", import.meta.url),
  "utf8",
);
function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  db.exec(storageSchema);
  for (const sql of adminStatements) db.exec(sql);
  db.prepare(
    "INSERT INTO app_settings(id,password_hash,password_salt,config,updated_at) VALUES(1,?,?,?,?)",
  ).run(
    "unused",
    "test",
    JSON.stringify({ ...DEFAULT_CONFIG, storageProvider: "r2" }),
    1,
  );
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind(...values) {
      return prepare(sql, values);
    },
    async first() {
      return db.prepare(sql).get(...args) || null;
    },
    async all() {
      return { results: db.prepare(sql).all(...args) };
    },
    async run() {
      const result = db.prepare(sql).run(...args);
      return { meta: { changes: Number(result.changes) }, results: [] };
    },
  });
  return {
    prepare,
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const result = statements.map((item) => {
          const statement = db.prepare(item.sql);
          if (statement.columns().length)
            return { results: statement.all(...item.args) };
          const result = statement.run(...item.args);
          return { results: [], meta: { changes: Number(result.changes) } };
        });
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      db.close();
    },
  };
}
function bucket() {
  const files = new Map();
  return {
    files,
    async put(key, bytes, options) {
      files.set(key, {
        bytes: bytes.slice(),
        httpEtag: '"test-etag"',
        size: bytes.length,
        httpMetadata: options.httpMetadata,
      });
    },
    async head(key) {
      return files.get(key) || null;
    },
    async get(key, options = {}) {
      const file = files.get(key);
      if (!file) return null;
      const range = options.range;
      return {
        ...file,
        body: range
          ? file.bytes.slice(range.offset, range.offset + range.length)
          : file.bytes,
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) files.delete(key);
    },
  };
}
function fixture() {
  const DB = database();
  const R2 = bucket();
  const tasks = [];
  const env = { DB, R2, ADMIN_TOKEN: "test-admin" };
  let configured = false;
  const cookies = new Map();
  let ip = 0;
  const client =
    (id = "one") =>
    async (path, { method = "GET", body, headers = {} } = {}) => {
      if (!configured) {
        const config = {
          ...DEFAULT_CONFIG,
          storageProvider: env.STORAGE_PROVIDER || "r2",
          webdavUrl: env.WEBDAV_URL || "",
          webdavUsername: env.WEBDAV_USERNAME || "",
          webdavPassword: env.WEBDAV_PASSWORD || "",
        };
        await DB.prepare("UPDATE app_settings SET config=? WHERE id=1")
          .bind(JSON.stringify(config))
          .run();
        configured = true;
      }
      const requestHeaders = {
        "CF-Connecting-IP": `127.0.0.${ip}`,
        "X-SanZhong": "1",
        Origin: "https://school.test",
        ...headers,
      };
      if (cookies.has(id)) requestHeaders.Cookie = cookies.get(id);
      if (headers.Authorization === "Bearer test-admin") {
        const token = "a".repeat(64);
        const hash = [
          ...new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(token),
            ),
          ),
        ]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");
        await DB.prepare(
          "INSERT OR IGNORE INTO admin_sessions(token_hash,expires_at) VALUES(?,?)",
        )
          .bind(hash, Date.now() + 60000)
          .run();
        requestHeaders.Cookie =
          (requestHeaders.Cookie ? requestHeaders.Cookie + "; " : "") +
          `sanzhong_admin=${token}`;
      }
      if (body && !(body instanceof Uint8Array)) {
        body = JSON.stringify(body);
        requestHeaders["Content-Type"] = "application/json";
      }
      const response = await worker.fetch(
        new Request(`https://school.test${path}`, {
          method,
          headers: requestHeaders,
          body,
        }),
        env,
        {
          waitUntil(task) {
            tasks.push(task);
          },
        },
      );
      const cookie = response.headers.get("Set-Cookie");
      if (cookie) cookies.set(id, cookie.split(";")[0]);
      return response;
    };
  return {
    DB,
    R2,
    env,
    client,
    nextIp() {
      ip++;
    },
    async close() {
      await Promise.all(tasks);
      DB.close();
    },
  };
}
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const post = (overrides = {}) => ({
  id: crypto.randomUUID(),
  nickname: "小林",
  text: "我们都要好好的",
  mediaIds: [],
  ...overrides,
});

test("latency probe bypasses database and storage and cannot be cached", async () => {
  for (const method of ["GET", "HEAD"]) {
    const response = await worker.fetch(
      new Request("https://school.test/api/ping?t=123", { method }),
      {},
      {},
    );
    assert.equal(response.status, 204);
    assert.ok(response.headers.get("Cache-Control").includes("no-store"));
    assert.equal(response.headers.get("Set-Cookie"), null);
    assert.equal(await response.text(), "");
  }
});

test("shared posts, escaping-safe payloads, idempotent publishing and persistent likes", async () => {
  const f = fixture();
  try {
    const a = f.client("a"),
      b = f.client("b");
    const entry = post({ text: '<img src=x onerror="alert(1)">' });
    assert.equal(
      (await a("/api/memories", { method: "POST", body: entry })).status,
      201,
    );
    assert.equal(
      (await a("/api/memories", { method: "POST", body: entry })).status,
      200,
    );
    const list = await (await b("/api/memories")).json();
    assert.equal(list.total, 1);
    assert.equal(list.posts[0].text, entry.text);
    for (let i = 0; i < 2; i++)
      assert.equal(
        (
          await (
            await a(`/api/memories/${entry.id}/like`, {
              method: "PUT",
              body: { liked: true },
            })
          ).json()
        ).likes,
        1,
      );
    assert.equal(
      (await (await a("/api/memories")).json()).posts[0].liked,
      true,
    );
    const other = await (await b("/api/memories")).json();
    assert.equal(other.posts[0].likes, 1);
    assert.equal(other.posts[0].liked, false);
    assert.equal(
      (
        await (
          await a(`/api/memories/${entry.id}/like`, {
            method: "PUT",
            body: { liked: false },
          })
        ).json()
      ).likes,
      0,
    );
  } finally {
    await f.close();
  }
});

test("uploads belong to the uploader, only published media is public, byte ranges work", async () => {
  const f = fixture();
  try {
    const a = f.client("a"),
      b = f.client("b");
    const upload = await a("/api/uploads?name=test.png", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: png,
    });
    assert.equal(upload.status, 201);
    const media = await upload.json();
    assert.equal((await b(`/media/${media.id}`)).status, 404);
    assert.equal(
      (
        await b("/api/memories", {
          method: "POST",
          body: post({ mediaIds: [media.id] }),
        })
      ).status,
      400,
    );
    const entry = post({ text: "", mediaIds: [media.id] });
    assert.equal(
      (await a("/api/memories", { method: "POST", body: entry })).status,
      201,
    );
    assert.equal(
      (
        await a("/api/memories", {
          method: "POST",
          body: post({ mediaIds: [media.id] }),
        })
      ).status,
      400,
    );
    const file = await b(`/media/${media.id}`);
    assert.equal(file.headers.get("Content-Type"), "image/png");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), png);
    const range = await b(`/media/${media.id}`, {
      headers: { Range: "bytes=2-5" },
    });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("Content-Range"), `bytes 2-5/${png.length}`);
    assert.deepEqual(
      new Uint8Array(await range.arrayBuffer()),
      png.slice(2, 6),
    );
    const suffix = await b(`/media/${media.id}`, {
      headers: { Range: "bytes=-3" },
    });
    assert.deepEqual(new Uint8Array(await suffix.arrayBuffer()), png.slice(-3));
    assert.equal(
      (await b(`/media/${media.id}`, { headers: { Range: "bytes=999-1000" } }))
        .status,
      416,
    );
    assert.equal(
      (await b(`/media/${media.id}`, { headers: { Range: "bytes=-0" } }))
        .status,
      416,
    );
    assert.equal(
      (
        await b(`/media/${media.id}`, {
          headers: { "If-None-Match": '"test-etag"' },
        })
      ).status,
      304,
    );
    const head = await b(`/media/${media.id}`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.equal(
      (await (await b("/api/memories?type=image")).json()).posts.length,
      1,
    );
    assert.equal(
      (await (await b("/api/memories?type=text")).json()).posts.length,
      0,
    );
    assert.equal(
      (
        await b(`/api/admin/memories/${entry.id}`, {
          method: "DELETE",
          headers: { Authorization: "Bearer bad" },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await b(`/api/admin/memories/${entry.id}`, {
          method: "DELETE",
          headers: { Authorization: "Bearer test-admin" },
        })
      ).status,
      200,
    );
    assert.equal((await b(`/media/${media.id}`)).status, 404);
    assert.equal(f.R2.files.size, 0);
  } finally {
    await f.close();
  }
});

test("publishing records coarse device information from headers without exposing raw identity", async () => {
  const f = fixture();
  try {
    const a = f.client("device-author");
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";
    const entry = post({ device: { os: "forged", ip: "private" } });
    assert.equal(
      (
        await a("/api/memories", {
          method: "POST",
          body: entry,
          headers: { "User-Agent": ua },
        })
      ).status,
      201,
    );
    const first = (await (await a("/api/memories")).json()).posts[0];
    assert.deepEqual(first.device, {
      type: "手机",
      os: "iOS / iPadOS",
      browser: "Safari",
    });
    assert.equal(JSON.stringify(first).includes(ua), false);
    assert.equal(first.device.ip, undefined);
    await a("/api/memories", {
      method: "POST",
      body: entry,
      headers: { "User-Agent": "Windows Chrome/150" },
    });
    assert.deepEqual(
      (await (await a("/api/memories")).json()).posts[0].device,
      first.device,
    );
    const blank = post();
    assert.equal(
      (await a("/api/memories", { method: "POST", body: blank })).status,
      201,
    );
    assert.equal(
      (await (await a("/api/memories")).json()).posts.find(
        (item) => item.id === blank.id,
      ).device,
      null,
    );
    assert.deepEqual(
      describeDevice(
        "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/150.0 Safari/537.36",
      ),
      { type: "平板", os: "Android", browser: "Chrome" },
    );
    assert.deepEqual(
      describeDevice(
        "Mozilla/5.0 (Windows NT 10.0) Chrome/150.0 Safari/537.36 Edg/150.0",
      ),
      { type: "电脑", os: "Windows", browser: "Edge" },
    );
    assert.equal(
      describeDevice("iPhone Mobile MicroMessenger/8").browser,
      "微信",
    );
  } finally {
    await f.close();
  }
});

test("server validates origin, empty posts, nickname, attachment bytes and upload size", async () => {
  const f = fixture();
  try {
    const a = f.client();
    assert.equal(
      (
        await a("/api/memories", {
          method: "POST",
          headers: { Origin: "https://elsewhere.test" },
          body: post(),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await a("/api/memories", {
          method: "POST",
          headers: { "X-SanZhong": "" },
          body: post(),
        })
      ).status,
      403,
    );
    for (const entry of [
      post({ nickname: "  " }),
      post({ nickname: "x".repeat(21) }),
      post({ text: "" }),
      post({ text: "x".repeat(2001) }),
      post({ mediaIds: Array(10).fill(crypto.randomUUID()) }),
    ])
      assert.equal(
        (await a("/api/memories", { method: "POST", body: entry })).status,
        400,
      );
    assert.equal(
      (
        await a("/api/uploads", {
          method: "POST",
          headers: { "Content-Type": "image/svg+xml" },
          body: png,
        })
      ).status,
      415,
    );
    assert.equal(
      (
        await a("/api/uploads", {
          method: "POST",
          headers: { "Content-Type": "image/png" },
          body: new Uint8Array([1, 2, 3]),
        })
      ).status,
      415,
    );
    assert.equal(
      (
        await a("/api/uploads", {
          method: "POST",
          headers: {
            "Content-Type": "image/png",
            "Content-Length": String(MAX_FILE_SIZE + 1),
          },
          body: png,
        })
      ).status,
      413,
    );
    const invalid = await a("/api/memories?sort=bad");
    assert.equal(invalid.status, 400);
    assert.equal((await a("/api/memories?cursor=invalid")).status, 400);
    assert.equal(
      (await a(`/api/memories?cursor=${encodeURIComponent(btoa("null"))}`))
        .status,
      400,
    );
    assert.equal(
      (
        await a("/api/memories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: new TextEncoder().encode("null"),
        })
      ).status,
      400,
    );
  } finally {
    await f.close();
  }
});

test("pagination remains complete when timestamps tie and applies filters on the server", async () => {
  const f = fixture();
  try {
    const a = f.client();
    const ids = [];
    for (let i = 0; i < PAGE_SIZE + 3; i++) {
      const id = crypto.randomUUID();
      ids.push(id);
      await f.DB.prepare(
        "INSERT INTO memories(id,owner_id,nickname,text,color,created_at) VALUES(?,?,?,?,?,?)",
      )
        .bind(id, "test", "同学", `第${i}条`, "green", 1000)
        .run();
    }
    const first = await (await a("/api/memories")).json();
    assert.equal(first.posts.length, PAGE_SIZE);
    assert.equal(first.total, PAGE_SIZE + 3);
    assert.ok(first.nextCursor);
    const second = await (
      await a(`/api/memories?cursor=${encodeURIComponent(first.nextCursor)}`)
    ).json();
    assert.equal(second.posts.length, 3);
    assert.equal(second.nextCursor, null);
    assert.equal(
      new Set([...first.posts, ...second.posts].map((item) => item.id)).size,
      ids.length,
    );
    assert.equal(
      (
        await a(
          `/api/memories?sort=oldest&cursor=${encodeURIComponent(first.nextCursor)}`,
        )
      ).status,
      400,
    );
    assert.equal(
      (await (await a("/api/memories?type=video")).json()).posts.length,
      0,
    );
    const oldest = await (await a("/api/memories?sort=oldest")).json();
    assert.equal(oldest.posts[0].id, [...ids].sort()[0]);
  } finally {
    await f.close();
  }
});

test("rate limits are shared across anonymous sessions", async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 120; i++)
      assert.equal(
        (
          await f.client(`user${i}`)("/api/memories", {
            method: "POST",
            body: post(),
          })
        ).status,
        201,
      );
    assert.equal(
      (
        await f.client("new-session")("/api/memories", {
          method: "POST",
          body: post(),
        })
      ).status,
      429,
    );
  } finally {
    await f.close();
  }
});

test("format detection supports mobile filenames and rejects disguised markup", () => {
  assert.equal(mediaType({ name: "手机.MOV", type: "" }), "video/quicktime");
  assert.equal(mediaType({ name: "x.svg", type: "image/svg+xml" }), null);
  assert.equal(
    matchesSignature(new TextEncoder().encode("<svg>"), "image/png"),
    false,
  );
});

test("WebDAV selection needs no R2 binding and health never exposes credentials", async () => {
  const f = fixture();
  try {
    delete f.env.R2;
    Object.assign(f.env, {
      STORAGE_PROVIDER: "webdav",
      WEBDAV_URL: "https://dav.example/class/",
      WEBDAV_USERNAME: "student",
      WEBDAV_PASSWORD: "do-not-expose",
    });
    const a = f.client();
    const health = await a("/api/health");
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, storage: "webdav" });
    assert.equal(
      (await a("/api/memories", { method: "POST", body: post() })).status,
      201,
    );
    assert.equal((await (await a("/api/memories")).json()).total, 1);
  } finally {
    await f.close();
  }
});

test("WebDAV API saves provider ownership, serves media after switching defaults, and deletes files", async (t) => {
  const f = fixture();
  const objects = new Map();
  const base = "https://dav.example/class/";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.startsWith(base));
    assert.equal(options.redirect, "manual");
    assert.equal(
      options.headers.Authorization,
      `Basic ${btoa("student:app-password")}`,
    );
    if (options.method === "MKCOL") return new Response(null, { status: 405 });
    if (options.method === "PUT") {
      objects.set(url, options.body.slice());
      return new Response(null, { status: 201 });
    }
    const content = objects.get(url);
    if (!content) return new Response(null, { status: 404 });
    if (options.method === "DELETE") {
      objects.delete(url);
      return new Response(null, { status: 204 });
    }
    // Deliberately ignore Range to exercise the streaming fallback through the public API.
    return new Response(options.method === "HEAD" ? null : content, {
      headers: { "Content-Length": String(content.length) },
    });
  });
  try {
    delete f.env.R2;
    Object.assign(f.env, {
      STORAGE_PROVIDER: "webdav",
      WEBDAV_URL: base,
      WEBDAV_USERNAME: "student",
      WEBDAV_PASSWORD: "app-password",
    });
    const a = f.client("uploader"),
      b = f.client("viewer");
    const uploaded = await a("/api/uploads?name=class.png", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: png,
    });
    assert.equal(uploaded.status, 201);
    const media = await uploaded.json();
    assert.equal(
      (
        await f.DB.prepare("SELECT storage FROM media WHERE id = ?")
          .bind(media.id)
          .first()
      ).storage,
      "webdav",
    );
    assert.equal((await b(`/media/${media.id}`)).status, 404);
    const entry = post({ mediaIds: [media.id] });
    assert.equal(
      (await a("/api/memories", { method: "POST", body: entry })).status,
      201,
    );
    assert.equal((await b("/api/memories")).status, 200);
    f.env.STORAGE_PROVIDER = "r2";
    const range = await b(`/media/${media.id}`, {
      headers: { Range: "bytes=3-6" },
    });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("Content-Range"), `bytes 3-6/${png.length}`);
    assert.deepEqual(
      new Uint8Array(await range.arrayBuffer()),
      png.slice(3, 7),
    );
    assert.equal(
      (
        await b(`/api/admin/memories/${entry.id}`, {
          method: "DELETE",
          headers: { Authorization: "Bearer test-admin" },
        })
      ).status,
      200,
    );
    assert.equal(objects.size, 0);
  } finally {
    await f.close();
  }
});
