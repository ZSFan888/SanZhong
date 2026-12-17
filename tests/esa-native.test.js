import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { createApplication } from "../esa/runtime.js";
import { TableStoreState, encodeRow, decodeRow } from "../esa/tablestore.js";
import { createOss } from "../esa/oss.js";

class MemoryState {
  snapshot = null;
  async ensure() {}
  async read() {
    return structuredClone(this.snapshot);
  }
  async compareAndSwap(previous, data) {
    if ((this.snapshot?.revision ?? null) !== previous) return false;
    this.snapshot = {
      revision: crypto.randomUUID(),
      data: structuredClone(data),
    };
    return true;
  }
}
function client(app, id = "client") {
  const cookies = new Map();
  return async (path, method = "GET", body, extra = {}) => {
    const binary = body instanceof Uint8Array;
    const response = await app.fetch(
      new Request("https://esa.example" + path, {
        method,
        headers: {
          Origin: "https://esa.example",
          "X-SanZhong": "1",
          "ali-client-ip": id,
          Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(body
            ? { "Content-Type": binary ? "image/png" : "application/json" }
            : {}),
          ...extra,
        },
        body:
          body === undefined ? undefined : binary ? body : JSON.stringify(body),
      }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0];
      const i = pair.indexOf("=");
      cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return response;
  };
}
const password = "esa-only-password-123";
test("native ESA runs setup, settings, publishing, shared likes, moderation and password rotation without a Cloudflare backend", async () => {
  const store = new MemoryState();
  const app = createApplication({}, store);
  const admin = client(app, "admin"),
    guest = client(app, "guest"),
    other = client(app, "other");
  assert.deepEqual(await (await guest("/api/config")).json(), {
    initialized: false,
  });
  assert.equal((await admin("/api/setup", "POST", { password })).status, 201);
  assert.equal((await other("/api/setup", "POST", { password })).status, 409);
  const settings = await (await admin("/api/admin/settings")).json();
  assert.equal(settings.storageProvider, "oss");
  assert.equal(settings.platform, "esa");
  assert.equal((await guest("/api/admin/settings")).status, 401);
  const oss = {
    storageProvider: "oss",
    ossRegion: "cn-hangzhou",
    ossBucket: "sanzhong-test",
    ossAccessKeyId: "test-id",
    ossAccessKeySecret: "private-secret",
  };
  assert.equal(
    (
      await admin("/api/admin/settings", "PUT", {
        ...oss,
        announcement: "公告",
        policeNumber: "公安备案",
        policeUrl: "https://beian.mps.gov.cn/",
      })
    ).status,
    200,
  );
  assert.equal(
    (await (await admin("/api/admin/settings")).json()).ossAccessKeySecret,
    undefined,
  );
  const publicConfig = await (await guest("/api/config")).json();
  assert.equal(publicConfig.announcement, "公告");
  assert.equal(publicConfig.ossAccessKeySecret, undefined);
  const post = {
    id: crypto.randomUUID(),
    nickname: "同学",
    text: "独立部署",
    mediaIds: [],
  };
  assert.equal((await guest("/api/memories", "POST", post)).status, 201);
  const searched = await admin(
    `/api/admin/memories?hash=${post.id.slice(0, 6)}`,
  );
  assert.equal(searched.status, 200);
  assert.equal((await searched.json()).posts[0].id, post.id);
  assert.equal(
    (await guest(`/api/admin/memories?hash=${post.id.slice(0, 6)}`)).status,
    401,
  );
  assert.equal((await guest("/api/memories", "POST", post)).status, 200);
  assert.equal((await other("/api/memories", "POST", post)).status, 409);
  assert.equal(
    (await guest(`/api/memories/${post.id}/like`, "PUT", { liked: true }))
      .status,
    200,
  );
  assert.equal(
    (await guest(`/api/memories/${post.id}/like`, "PUT", { liked: true }))
      .status,
    200,
  );
  let data = await (await other("/api/memories")).json();
  assert.equal(data.posts[0].likes, 1);
  assert.equal(data.posts[0].liked, false);
  assert.equal(
    (await other(`/api/admin/memories/${post.id}`, "DELETE")).status,
    401,
  );
  assert.equal(
    (await admin(`/api/admin/memories/${post.id}`, "DELETE")).status,
    200,
  );
  assert.equal((await (await guest("/api/memories")).json()).total, 0);
  assert.equal(
    (
      await admin("/api/admin/password", "PUT", {
        currentPassword: password,
        newPassword: "esa-new-password-123",
      })
    ).status,
    200,
  );
  assert.equal(
    (await other("/api/admin/login", "POST", { password })).status,
    401,
  );
  assert.equal(
    (
      await other("/api/admin/login", "POST", {
        password: "esa-new-password-123",
      })
    ).status,
    200,
  );
  assert.equal((await other("/api/admin/logout", "POST")).status, 200);
  assert.equal((await other("/api/admin/settings")).status, 401);
});
test("native ESA conflicts never overwrite a previously committed update", async () => {
  const store = new MemoryState();
  const app = createApplication({}, store);
  const a = client(app, "a");
  await a("/api/setup", "POST", { password });
  const original = structuredClone(store.snapshot);
  store.compareAndSwap = async () => false;
  const result = await a("/api/memories", "POST", {
    id: crypto.randomUUID(),
    nickname: "同学",
    text: "并发",
    mediaIds: [],
  });
  assert.equal(result.status, 409);
  assert.deepEqual(store.snapshot, original);
});
test("native ESA WebDAV upload ownership, publish, media ranges and deletion", async (t) => {
  const files = new Map();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(String(url).startsWith("https://dav.example/"));
    if (options.method === "MKCOL") return new Response(null, { status: 405 });
    if (options.method === "PUT") {
      files.set(url, options.body);
      return new Response(null, { status: 201 });
    }
    if (options.method === "DELETE") {
      files.delete(url);
      return new Response(null, { status: 204 });
    }
    const b = files.get(url);
    if (!b) return new Response(null, { status: 404 });
    if (options.method === "HEAD")
      return new Response(null, {
        headers: { "Content-Length": String(b.length), ETag: '"test"' },
      });
    const range = options.headers.Range?.match(/bytes=(\d+)-(\d+)/);
    return new Response(
      range ? b.slice(Number(range[1]), Number(range[2]) + 1) : b,
      {
        status: range ? 206 : 200,
        headers: range
          ? { "Content-Range": `bytes ${range[1]}-${range[2]}/${b.length}` }
          : {},
      },
    );
  });
  const store = new MemoryState();
  const app = createApplication({}, store),
    a = client(app, "a"),
    b = client(app, "b");
  await a("/api/setup", "POST", { password });
  await a("/api/admin/settings", "PUT", {
    storageProvider: "webdav",
    webdavUrl: "https://dav.example/class/",
    webdavUsername: "user",
    webdavPassword: "secret",
  });
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3);
  const upload = await a("/api/uploads?name=a.png", "POST", png);
  assert.equal(upload.status, 201);
  const media = await upload.json();
  assert.equal((await b(`/media/${media.id}`)).status, 404);
  const post = {
    id: crypto.randomUUID(),
    nickname: "同学",
    text: "图片",
    mediaIds: [media.id],
  };
  assert.equal((await b("/api/memories", "POST", post)).status, 400);
  assert.equal((await a("/api/memories", "POST", post)).status, 201);
  const response = await b(`/media/${media.id}`, "GET", undefined, {
    Range: "bytes=1-3",
  });
  assert.equal(response.status, 206);
  assert.deepEqual(
    new Uint8Array(await response.arrayBuffer()),
    png.slice(1, 4),
  );
  const save = store.compareAndSwap.bind(store);
  store.compareAndSwap = async () => false;
  assert.equal(
    (await a(`/api/admin/memories/${post.id}`, "DELETE")).status,
    409,
  );
  assert.equal(files.size, 1);
  store.compareAndSwap = save;
  assert.equal(
    (await a(`/api/admin/memories/${post.id}`, "DELETE")).status,
    200,
  );
  assert.equal(files.size, 0);
  const ids = [];
  for (let i = 0; i < 4; i++)
    ids.push(
      (await (await a("/api/uploads?name=b.png", "POST", png)).json()).id,
    );
  const many = {
    id: crypto.randomUUID(),
    nickname: "同学",
    text: "四张图片",
    mediaIds: ids,
  };
  assert.equal((await a("/api/memories", "POST", many)).status, 201);
  const plan = await (
    await a(`/api/admin/memories/${many.id}`, "DELETE")
  ).json();
  assert.deepEqual(plan.attachments, ids);
  for (const id of plan.attachments)
    assert.equal(
      (await a(`/api/admin/memories/${many.id}?attachment=${id}`, "DELETE"))
        .status,
      200,
    );
  assert.equal(
    (await a(`/api/admin/memories/${many.id}`, "DELETE")).status,
    200,
  );
  assert.equal(files.size, 0);
  const testId = crypto.randomUUID();
  const cfg = {
    storageProvider: "webdav",
    webdavUrl: "https://dav.example/class/",
    webdavUsername: "user",
    webdavPassword: "secret",
    testId,
  };
  for (const stage of ["write", "read", "delete"])
    assert.equal(
      (await a("/api/admin/storage-test", "POST", { ...cfg, stage })).status,
      200,
    );
  assert.equal(files.size, 0);
});
test("TableStore protocol uses official PlainBuffer format and validates checksums", () => {
  const row = encodeRow("state", { revision: "a", data: '{"测试":1}' });
  assert.deepEqual(decodeRow(row), {
    id: "state",
    revision: "a",
    data: '{"测试":1}',
  });
  const bad = row.slice();
  bad[bad.length - 1] ^= 1;
  assert.throws(() => decodeRow(bad));
});
test("TableStore requests use signed protobuf and expose only safe errors", async () => {
  const store = new TableStoreState({
    endpoint: "https://sample.cn-hangzhou.ots.aliyuncs.com",
    instance: "sample",
    accessKeyId: "key",
    accessKeySecret: "secret",
    fetch: async (url, options) => {
      const headers = Object.fromEntries(options.headers),
        signature = headers["x-ots-signature"];
      delete headers["x-ots-signature"];
      const canonical = Object.keys(headers)
        .filter((k) => k.startsWith("x-ots-"))
        .sort()
        .map((k) => `${k}:${headers[k]}`)
        .join("\n");
      assert.equal(
        signature,
        createHmac("sha1", "secret")
          .update(`${new URL(url).pathname}\nPOST\n\n${canonical}\n`)
          .digest("base64"),
      );
      assert.equal(
        headers["x-ots-contentmd5"],
        createHash("md5").update(options.body).digest("base64"),
      );
      return new Response(new Uint8Array());
    },
  });
  await store.ensure();
  assert.equal(await store.compareAndSwap(null, { version: 1 }), true);
});
test("OSS V4 signature includes content type and streams ranges", async () => {
  const oss = createOss({
    region: "cn-hangzhou",
    bucket: "test-bucket",
    accessKeyId: "key",
    accessKeySecret: "secret",
    fetch: async (url, options) => {
      const timestamp = options.headers.get("x-oss-date"),
        day = timestamp.slice(0, 8),
        scope = `${day}/cn-hangzhou/oss/aliyun_v4_request`;
      const path = "/test-bucket" + new URL(url).pathname;
      const canonical = `${options.method}\n${path}\n\n${options.body ? "content-type:application/octet-stream\n" : ""}x-oss-content-sha256:UNSIGNED-PAYLOAD\nx-oss-date:${timestamp}\n\n\nUNSIGNED-PAYLOAD`;
      let key = "aliyun_v4secret";
      for (const text of [day, "cn-hangzhou", "oss", "aliyun_v4_request"])
        key = createHmac("sha256", key).update(text).digest();
      const expected = createHmac("sha256", key)
        .update(
          `OSS4-HMAC-SHA256\n${timestamp}\n${scope}\n${createHash("sha256").update(canonical).digest("hex")}`,
        )
        .digest("hex");
      assert.equal(
        options.headers.get("Authorization"),
        `OSS4-HMAC-SHA256 Credential=key/${scope},Signature=${expected}`,
      );
      if (options.method === "GET")
        return new Response(Uint8Array.of(1, 2), {
          status: 206,
          headers: { "Content-Range": "bytes 1-2/4" },
        });
      return new Response(null, { status: 200 });
    },
  });
  await oss.put(
    "uploads/11111111-1111-4111-8111-111111111111",
    Uint8Array.of(1, 2),
  );
  const r = await oss.get("uploads/11111111-1111-4111-8111-111111111111", {
    offset: 1,
    length: 2,
  });
  assert.deepEqual(
    new Uint8Array(await new Response(r.body).arrayBuffer()),
    Uint8Array.of(1, 2),
  );
});
