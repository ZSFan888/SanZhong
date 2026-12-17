const encoder = new TextEncoder();
const hex = (value) =>
  [...new Uint8Array(value)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
async function hmac(key, text) {
  const imported = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? encoder.encode(key) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", imported, encoder.encode(text)),
  );
}
const sha = async (text) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
const escape = (value) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
export function createOss({
  region,
  bucket,
  accessKeyId,
  accessKeySecret,
  prefix = "sanzhong/",
  fetch: fetcher = globalThis.fetch,
}) {
  if (
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || "") ||
    !/^[a-z]{2,5}-[a-z0-9-]+$/.test(region || "") ||
    !accessKeyId ||
    !accessKeySecret ||
    !/^[A-Za-z0-9/_-]*$/.test(prefix)
  ) {
    const error = new Error("请在后台填写完整的 OSS 区域、Bucket 和访问凭据。");
    error.status = 503;
    throw error;
  }
  prefix = prefix.replace(/^\/+|\/+$/g, "") + "/";
  async function call(key, method, { body, range } = {}) {
    if (!/^uploads\/[a-f0-9-]+$/i.test(key))
      throw Error("Invalid OSS object key");
    const object = prefix + key;
    const host = `${bucket}.oss-${region}.aliyuncs.com`;
    const timestamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const day = timestamp.slice(0, 8),
      scope = `${day}/${region}/oss/aliyun_v4_request`;
    const headers = new Headers({
      "x-oss-date": timestamp,
      "x-oss-content-sha256": "UNSIGNED-PAYLOAD",
    });
    if (body) {
      headers.set("Content-Type", "application/octet-stream");
      headers.set("Content-Length", String(body.byteLength));
    }
    const canonicalHeaders = `${body ? "content-type:application/octet-stream\n" : ""}x-oss-content-sha256:UNSIGNED-PAYLOAD\nx-oss-date:${timestamp}\n`;
    const uri = `/${bucket}/${object}`.split("/").map(escape).join("/");
    const canonical = `${method}\n${uri}\n\n${canonicalHeaders}\n\nUNSIGNED-PAYLOAD`;
    const signingKey = await hmac(
      await hmac(
        await hmac(await hmac("aliyun_v4" + accessKeySecret, day), region),
        "oss",
      ),
      "aliyun_v4_request",
    );
    const signature = hex(
      await hmac(
        signingKey,
        `OSS4-HMAC-SHA256\n${timestamp}\n${scope}\n${await sha(canonical)}`,
      ),
    );
    headers.set(
      "Authorization",
      `OSS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},Signature=${signature}`,
    );
    if (range)
      headers.set(
        "Range",
        `bytes=${range.offset}-${range.offset + range.length - 1}`,
      );
    const response = await fetcher(
      `https://${host}/${object.split("/").map(escape).join("/")}`,
      {
        method,
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    if (response.status === 404) return response;
    if (!response.ok) {
      await response.body?.cancel();
      const error = new Error("OSS 读写失败，请检查 Bucket 区域与 RAM 权限。");
      error.status = 502;
      throw error;
    }
    return response;
  }
  return {
    provider: "oss",
    async put(key, bytes) {
      const r = await call(key, "PUT", { body: bytes });
      await r.body?.cancel();
      if (r.status === 404) {
        const error = new Error("OSS Bucket 不存在或区域填写不正确。");
        error.status = 502;
        throw error;
      }
    },
    async head(key) {
      const r = await call(key, "HEAD");
      if (r.status === 404) return null;
      return {
        size: Number(r.headers.get("Content-Length")),
        httpEtag: r.headers.get("ETag"),
      };
    },
    async get(key, range) {
      const r = await call(key, "GET", { range });
      if (r.status === 404) return null;
      if (
        range &&
        (r.status !== 206 ||
          r.headers.get("Content-Range")?.split("/")[0] !==
            `bytes ${range.offset}-${range.offset + range.length - 1}`)
      ) {
        await r.body?.cancel();
        const e = new Error("OSS 返回的视频分段不正确。");
        e.status = 502;
        throw e;
      }
      return { body: r.body };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        const r = await call(key, "DELETE");
        await r.body?.cancel();
      }
    },
  };
}
