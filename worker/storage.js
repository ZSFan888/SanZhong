import { createOss } from "../esa/oss.js";

export class StorageError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function storageProvider(env) {
  const provider = (env.STORAGE_PROVIDER || "r2").trim().toLowerCase();
  if (!["r2", "webdav", "oss"].includes(provider))
    throw new StorageError(503, "存储方式配置不正确，请联系站点维护者。");
  return provider;
}

export function createStorage(
  env,
  provider = storageProvider(env),
  fetcher = env.STORAGE_FETCH || fetch,
) {
  if (provider === "oss") {
    const config = env.SITE_CONFIG || {};
    return createOss({
      region: config.ossRegion,
      bucket: config.ossBucket,
      accessKeyId: config.ossAccessKeyId,
      accessKeySecret: config.ossAccessKeySecret,
      prefix: config.ossPrefix || "sanzhong/",
      fetch: fetcher,
    });
  }
  if (provider === "r2") {
    if (!env.R2) throw new StorageError(503, "R2 尚未配置，请联系站点维护者。");
    return {
      provider,
      put(key, bytes, mime) {
        return env.R2.put(key, bytes, { httpMetadata: { contentType: mime } });
      },
      head: (key) => env.R2.head(key),
      get: (key, range) => env.R2.get(key, range ? { range } : {}),
      delete: (keys) => env.R2.delete(keys),
    };
  }
  if (provider !== "webdav")
    throw new StorageError(503, "附件存储方式不可用。");
  let base;
  try {
    base = new URL(env.WEBDAV_URL);
    if (
      base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      throw new Error("Invalid URL");
    if (!base.pathname.endsWith("/")) base.pathname += "/";
  } catch {
    throw new StorageError(503, "请配置有效的 HTTPS WebDAV 目录地址。");
  }
  if (
    typeof env.WEBDAV_USERNAME !== "string" ||
    !env.WEBDAV_USERNAME ||
    env.WEBDAV_USERNAME.includes(":") ||
    typeof env.WEBDAV_PASSWORD !== "string" ||
    !env.WEBDAV_PASSWORD
  )
    throw new StorageError(503, "WebDAV 账号或密码尚未配置。");
  const credential = new TextEncoder().encode(
    `${env.WEBDAV_USERNAME}:${env.WEBDAV_PASSWORD}`,
  );
  const authorization = `Basic ${btoa(Array.from(credential, (byte) => String.fromCharCode(byte)).join(""))}`;
  const urlFor = (key) => {
    if (!/^uploads\/[a-f0-9-]+$/i.test(key))
      throw new StorageError(500, "附件路径无效。");
    return new URL(key, base).href;
  };
  async function request(url, method, { body, headers = {} } = {}) {
    let response;
    try {
      response = await fetcher(url, {
        method,
        body,
        headers: {
          Authorization: authorization,
          "Accept-Encoding": "identity",
          ...headers,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(120000),
      });
    } catch {
      throw new StorageError(502, "无法连接 WebDAV，请稍后重试。");
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new StorageError(
        502,
        "WebDAV 地址发生跳转，请维护者填写最终目录地址。",
      );
    }
    if ([401, 403].includes(response.status)) {
      await response.body?.cancel();
      throw new StorageError(
        502,
        "WebDAV 认证失败或没有读写权限，请联系站点维护者。",
      );
    }
    return response;
  }
  async function discard(response) {
    await response.body?.cancel();
  }
  async function requireSuccess(response, allowed, message) {
    if (!allowed.includes(response.status)) {
      await discard(response);
      throw new StorageError(502, message);
    }
  }
  return {
    provider,
    async put(key, bytes, mime) {
      // The configured base directory is owned by the operator; only create our child.
      const directory = await request(new URL("uploads/", base).href, "MKCOL");
      await requireSuccess(
        directory,
        [200, 201, 204, 405],
        "WebDAV 无法创建上传目录，请检查目录地址和权限。",
      );
      await discard(directory);
      const response = await request(urlFor(key), "PUT", {
        body: bytes,
        headers: { "Content-Type": mime },
      });
      await requireSuccess(
        response,
        [200, 201, 204],
        "WebDAV 保存文件失败，请稍后重试。",
      );
      await discard(response);
    },
    async head(key, knownSize) {
      let response = await request(urlFor(key), "HEAD");
      if ([405, 501].includes(response.status)) {
        await discard(response);
        response = await request(urlFor(key), "GET", {
          headers: { Range: "bytes=0-0" },
        });
      }
      if (response.status === 404) {
        await discard(response);
        return null;
      }
      await requireSuccess(
        response,
        [200, 206],
        "WebDAV 无法读取附件信息，请稍后重试。",
      );
      const length =
        response.status === 206
          ? response.headers.get("Content-Range")?.match(/\/(\d+)$/)?.[1]
          : response.headers.get("Content-Length");
      const size =
        length === null || length === undefined ? knownSize : Number(length);
      const etag = response.headers.get("ETag");
      await discard(response);
      if (!Number.isSafeInteger(size) || size < 0)
        throw new StorageError(502, "WebDAV 返回的附件大小无效。");
      return {
        size,
        httpEtag:
          etag && /^"[^"\r\n]+"$/.test(etag)
            ? etag
            : `"${key.slice(8)}-${size}"`,
      };
    },
    async get(key, range) {
      const response = await request(urlFor(key), "GET", {
        headers: range
          ? {
              Range: `bytes=${range.offset}-${range.offset + range.length - 1}`,
            }
          : {},
      });
      if (response.status === 404) {
        await discard(response);
        return null;
      }
      await requireSuccess(
        response,
        range ? [200, 206] : [200],
        "WebDAV 读取附件失败，请稍后重试。",
      );
      if (!response.body)
        throw new StorageError(502, "WebDAV 未返回附件内容。");
      if (response.status === 206) {
        const actual = response.headers
          .get("Content-Range")
          ?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
        if (
          !actual ||
          Number(actual[1]) !== range.offset ||
          Number(actual[2]) !== range.offset + range.length - 1
        ) {
          await discard(response);
          throw new StorageError(502, "WebDAV 返回的视频分段不正确。");
        }
      }
      // Some DAV servers ignore Range. Skip upstream bytes without buffering the file.
      return {
        body:
          range && response.status === 200
            ? sliceStream(response.body, range.offset, range.length)
            : response.body,
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        const response = await request(urlFor(key), "DELETE");
        await requireSuccess(
          response,
          [200, 204, 404],
          "WebDAV 删除附件失败，请稍后重试。",
        );
        await discard(response);
      }
    },
  };
}

function sliceStream(body, skip, remaining) {
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        while (remaining > 0) {
          const { done, value } = await reader.read();
          if (done) throw new Error("附件内容不完整。");
          if (skip >= value.byteLength) {
            skip -= value.byteLength;
            continue;
          }
          const chunk = value.subarray(
            skip,
            Math.min(value.byteLength, skip + remaining),
          );
          skip = 0;
          remaining -= chunk.byteLength;
          controller.enqueue(chunk);
          if (!remaining) {
            controller.close();
            await reader.cancel();
          }
          return;
        }
      } catch (error) {
        controller.error(error);
        await reader.cancel().catch(() => {});
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}
