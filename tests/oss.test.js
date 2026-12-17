import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { createOss } from "../worker/oss.js";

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
