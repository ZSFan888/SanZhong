import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createStorage, storageProvider } from "../worker/storage.js";

const id = "11111111-1111-4111-8111-111111111111";
const key = `uploads/${id}`;
const config = {
  STORAGE_PROVIDER: "webdav",
  WEBDAV_URL: "https://dav.example/remote.php/dav/files/student/纪念册/",
  WEBDAV_USERNAME: "同学",
  WEBDAV_PASSWORD: "test-app-password",
};
const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);

async function fixture(options = {}) {
  const files = new Map();
  const calls = [];
  const server = createServer(async (request, response) => {
    calls.push({
      method: request.method,
      path: request.url,
      auth: request.headers.authorization,
      range: request.headers.range,
    });
    if (options.redirect) {
      response.writeHead(302, { Location: "https://other.example/" });
      response.end();
      return;
    }
    const expected = `Basic ${Buffer.from(`${config.WEBDAV_USERNAME}:${config.WEBDAV_PASSWORD}`).toString("base64")}`;
    if (request.headers.authorization !== expected || options.deny) {
      response.writeHead(401);
      response.end();
      return;
    }
    if (request.method === "MKCOL") {
      response.writeHead(405);
      response.end();
      return;
    }
    if (request.method === "PUT") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      files.set(request.url, Buffer.concat(chunks));
      response.writeHead(options.failPut ? 507 : 201);
      response.end();
      return;
    }
    const file = files.get(request.url);
    if (!file) {
      response.writeHead(404);
      response.end();
      return;
    }
    if (request.method === "DELETE") {
      files.delete(request.url);
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method === "HEAD" && options.noHead) {
      response.writeHead(405);
      response.end();
      return;
    }
    const headers = options.noEtag ? {} : { ETag: '"dav-etag"' };
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
    if (range && !options.ignoreRange) {
      const start = Number(range[1]),
        end = Number(range[2]);
      response.writeHead(206, {
        ...headers,
        "Content-Range": `bytes ${options.badRange ? start + 1 : start}-${end}/${file.length}`,
        "Content-Length": end - start + 1,
      });
      response.end(file.subarray(start, end + 1));
      return;
    }
    response.writeHead(200, { ...headers, "Content-Length": file.length });
    response.end(request.method === "HEAD" ? undefined : file);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const transport = (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, "https://dav.example");
    assert.equal(options.redirect, "manual");
    return fetch(`http://127.0.0.1:${port}${target.pathname}`, options);
  };
  return {
    storage: createStorage(config, "webdav", transport),
    calls,
    files,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WebDAV writes, reads, ranges and deletes through authenticated HTTP without R2", async () => {
  const f = await fixture();
  try {
    await f.storage.put(key, bytes, "image/png");
    assert.equal(f.calls[0].method, "MKCOL");
    assert.ok(
      f.calls[0].path.endsWith("/%E7%BA%AA%E5%BF%B5%E5%86%8C/uploads/"),
    );
    assert.equal((await f.storage.head(key, bytes.length)).size, bytes.length);
    assert.deepEqual(
      new Uint8Array(
        await new Response((await f.storage.get(key)).body).arrayBuffer(),
      ),
      bytes,
    );
    assert.deepEqual(
      new Uint8Array(
        await new Response(
          (await f.storage.get(key, { offset: 2, length: 3 })).body,
        ).arrayBuffer(),
      ),
      bytes.slice(2, 5),
    );
    await f.storage.delete([key, key]);
    assert.equal(await f.storage.head(key, bytes.length), null);
    assert.equal(f.files.size, 0);
  } finally {
    await f.close();
  }
});

test("WebDAV without HEAD, ETag or Range still supports exact streamed video ranges", async () => {
  const f = await fixture({ noHead: true, ignoreRange: true, noEtag: true });
  try {
    await f.storage.put(key, bytes, "video/mp4");
    const head = await f.storage.head(key, bytes.length);
    assert.equal(head.httpEtag, `"${id}-${bytes.length}"`);
    assert.equal(head.size, bytes.length);
    const range = await f.storage.get(key, { offset: 3, length: 3 });
    assert.deepEqual(
      new Uint8Array(await new Response(range.body).arrayBuffer()),
      bytes.slice(3, 6),
    );
  } finally {
    await f.close();
  }
});

test("WebDAV rejects malformed ranges, redirects, authentication and storage errors", async () => {
  for (const options of [
    { badRange: true },
    { redirect: true },
    { deny: true },
    { failPut: true },
  ]) {
    const f = await fixture(options);
    try {
      if (options.badRange) {
        await f.storage.put(key, bytes, "video/mp4");
        await assert.rejects(
          f.storage.get(key, { offset: 2, length: 3 }),
          (error) => error.status === 502,
        );
      } else
        await assert.rejects(
          f.storage.put(key, bytes, "image/png"),
          (error) =>
            error.status === 502 &&
            !error.message.includes(config.WEBDAV_PASSWORD),
        );
    } finally {
      await f.close();
    }
  }
});

test("WebDAV configuration is explicit, HTTPS-only, and never reads frontend credentials", () => {
  assert.equal(storageProvider({}), "r2");
  assert.equal(storageProvider(config), "webdav");
  for (const changes of [
    { WEBDAV_URL: "http://dav.example/" },
    { WEBDAV_URL: "https://user:pass@dav.example/" },
    { WEBDAV_URL: "https://dav.example/?token=secret" },
    { WEBDAV_PASSWORD: "" },
    { WEBDAV_USERNAME: "a:b" },
  ])
    assert.throws(
      () => createStorage({ ...config, ...changes }),
      (error) => error.status === 503,
    );
  assert.throws(
    () => createStorage({ STORAGE_PROVIDER: "wrong" }),
    (error) => error.status === 503,
  );
  assert.doesNotThrow(() => createStorage(config));
});
