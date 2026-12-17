import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateway, validateBackendOrigin } from "../esa/gateway.js";

const backendOrigin = "https://sanzhong-origin.pages.dev";
const publicOrigin = "https://memories.example.com";
const request = (path, init) => new Request(publicOrigin + path, init);

test("ESA build requires a fixed HTTPS backend origin", () => {
  assert.equal(validateBackendOrigin(backendOrigin + "/"), backendOrigin);
  for (const value of [
    undefined,
    "",
    "http://example.com",
    "https://u:p@example.com",
    backendOrigin + "/api",
    backendOrigin + "?url=x",
    backendOrigin + "#x",
  ])
    assert.throws(() => validateBackendOrigin(value));
});

test("ESA ping stays local and unsupported paths never proxy", async () => {
  const gateway = createGateway({
    backendOrigin,
    fetch: () => {
      throw new Error("Must not fetch");
    },
  });
  for (const method of ["GET", "HEAD"]) {
    const response = await gateway.fetch(
      request("/api/ping?t=123", { method }),
    );
    assert.equal(response.status, 204);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    assert.equal(response.headers.get("Set-Cookie"), null);
  }
  assert.equal((await gateway.fetch(request("/not-a-route"))).status, 404);
  assert.equal((await gateway.fetch(request("/media/not-an-id"))).status, 404);
  const recursive = createGateway({ backendOrigin: publicOrigin });
  assert.equal((await recursive.fetch(request("/api/config"))).status, 503);
});

test("ESA validates the public origin before forwarding a streaming upload", async () => {
  let calls = 0;
  const bytes = new Uint8Array([1, 2, 3, 255]);
  const gateway = createGateway({
    backendOrigin,
    fetch: async (url, options) => {
      calls++;
      assert.equal(url, backendOrigin + "/api/uploads?name=photo.png");
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "manual");
      assert.equal(options.headers.get("Origin"), backendOrigin);
      assert.equal(options.headers.get("User-Agent"), "test-device");
      assert.equal(options.headers.get("X-SanZhong"), "1");
      assert.equal(
        options.headers.get("Cookie"),
        "sanzhong_session=anonymous; sanzhong_admin=admin-token",
      );
      for (const key of [
        "Authorization",
        "CF-Connecting-IP",
        "X-Forwarded-For",
        "Forwarded",
        "Referer",
      ])
        assert.equal(options.headers.get(key), null);
      assert.deepEqual(
        new Uint8Array(await new Response(options.body).arrayBuffer()),
        bytes,
      );
      const headers = new Headers({
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      });
      headers.append(
        "Set-Cookie",
        "sanzhong_session=new-token; Domain=sanzhong-origin.pages.dev; Path=/; HttpOnly; Secure; SameSite=Lax",
      );
      headers.append(
        "Set-Cookie",
        "sanzhong_admin=new-admin; Path=/; HttpOnly; Secure; SameSite=Strict",
      );
      headers.append("Set-Cookie", "unrelated=private; Path=/");
      return new Response('{"id":"uploaded"}', { status: 201, headers });
    },
  });
  for (const headers of [
    { Origin: "https://attacker.example", "X-SanZhong": "1" },
    { Origin: publicOrigin },
  ])
    assert.equal(
      (
        await gateway.fetch(
          request("/api/uploads?name=photo.png", {
            method: "POST",
            body: bytes,
            headers,
          }),
        )
      ).status,
      403,
    );
  assert.equal(calls, 0);
  const response = await gateway.fetch(
    request("/api/uploads?name=photo.png", {
      method: "POST",
      body: bytes,
      headers: {
        Origin: publicOrigin,
        "X-SanZhong": "1",
        "Content-Type": "image/png",
        "User-Agent": "test-device",
        Cookie:
          "tracking=one; sanzhong_session=anonymous; sanzhong_admin=admin-token; other=two",
        Authorization: "private",
        "CF-Connecting-IP": "forged",
        "X-Forwarded-For": "forged",
        Forwarded: "forged",
        Referer: publicOrigin + "/admin",
      },
    }),
  );
  assert.equal(response.status, 201);
  assert.equal(await response.text(), '{"id":"uploaded"}');
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.ok(
    cookies.every(
      (cookie) => /HttpOnly/.test(cookie) && !/Domain=/i.test(cookie),
    ),
  );
  assert.equal(calls, 1);
});

test("ESA preserves video byte ranges, conditional responses and backend errors", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const gateway = createGateway({
    backendOrigin,
    fetch: async (url, options) => {
      assert.equal(url, `${backendOrigin}/media/${id}`);
      assert.equal(options.headers.get("Range"), "bytes=2-4");
      return new Response(new Uint8Array([2, 3, 4]), {
        status: 206,
        headers: {
          "Content-Range": "bytes 2-4/5",
          "Content-Length": "3",
          "Content-Type": "video/mp4",
          ETag: '"test"',
        },
      });
    },
  });
  const response = await gateway.fetch(
    request(`/media/${id}`, { headers: { Range: "bytes=2-4" } }),
  );
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Range"), "bytes 2-4/5");
  assert.deepEqual(
    new Uint8Array(await response.arrayBuffer()),
    new Uint8Array([2, 3, 4]),
  );
  const conditional = createGateway({
    backendOrigin,
    fetch: async () =>
      new Response(null, { status: 304, headers: { ETag: '"test"' } }),
  });
  assert.equal((await conditional.fetch(request(`/media/${id}`))).status, 304);
  const invalid = createGateway({
    backendOrigin,
    fetch: async () =>
      new Response('{"error":"请输入昵称。"}', {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
  });
  assert.equal((await invalid.fetch(request("/api/memories"))).status, 400);
  const redirect = createGateway({
    backendOrigin,
    fetch: async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://elsewhere.example" },
      }),
  });
  assert.equal((await redirect.fetch(request("/api/config"))).status, 502);
  const unavailable = createGateway({
    backendOrigin,
    fetch: async () => {
      throw new Error("private upstream failure");
    },
  });
  const failure = await unavailable.fetch(request("/api/config"));
  assert.equal(failure.status, 502);
  assert.equal(
    (await failure.text()).includes("private upstream failure"),
    false,
  );
});
