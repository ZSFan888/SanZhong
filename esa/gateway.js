const MEDIA = /^\/media\/[0-9a-f-]{36}$/i;
const COOKIES = new Set(["sanzhong_session", "sanzhong_admin"]);

export function validateBackendOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      "请设置 SANZHONG_BACKEND_ORIGIN，例如 https://你的项目.pages.dev",
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "SANZHONG_BACKEND_ORIGIN 需要是 HTTPS 站点根地址，不能包含路径、参数或账号密码。",
    );
  return url.origin;
}

function json(error, status) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function cookieName(value) {
  return value.slice(0, value.indexOf("=")).trim();
}

export function createGateway({
  backendOrigin,
  fetch: upstreamFetch = globalThis.fetch,
}) {
  const origin = validateBackendOrigin(backendOrigin);
  return {
    async fetch(request) {
      const url = new URL(request.url);
      if (
        url.pathname === "/api/ping" &&
        ["GET", "HEAD"].includes(request.method)
      )
        return new Response(null, {
          status: 204,
          headers: {
            "Cache-Control": "no-store, max-age=0",
            "X-Content-Type-Options": "nosniff",
          },
        });
      const api = url.pathname.startsWith("/api/");
      if (!api && !MEDIA.test(url.pathname))
        return json("没有找到这个页面。", 404);
      if (url.origin === origin)
        return json(
          "后端地址不能填写 ESA 访问域名，请填写原 Cloudflare Pages 地址。",
          503,
        );
      const writing = !["GET", "HEAD"].includes(request.method);
      const requestOrigin = request.headers.get("Origin");
      if (
        writing &&
        (request.headers.get("X-SanZhong") !== "1" ||
          (requestOrigin && requestOrigin !== url.origin))
      )
        return json("请从本站提交内容。", 403);
      if (!api && writing) return json("不支持此请求。", 405);

      const headers = new Headers(request.headers);
      for (const key of [
        "Host",
        "CF-Connecting-IP",
        "True-Client-IP",
        "X-Real-IP",
        "X-Forwarded-For",
        "X-Forwarded-Host",
        "Forwarded",
        "Authorization",
      ])
        headers.delete(key);
      headers.set("Cache-Control", "no-cache");
      // Validate against the browser's actual origin before rewriting for the backend.
      if (requestOrigin) headers.set("Origin", origin);
      headers.delete("Referer");
      const cookies = (headers.get("Cookie") || "")
        .split(";")
        .map((value) => value.trim())
        .filter((value) => COOKIES.has(cookieName(value)));
      if (cookies.length) headers.set("Cookie", cookies.join("; "));
      else headers.delete("Cookie");
      const upstream = new URL(origin);
      upstream.pathname = url.pathname;
      upstream.search = url.search;
      try {
        const response = await upstreamFetch(upstream.href, {
          method: request.method,
          headers,
          body: writing ? request.body : undefined,
          ...(writing ? { duplex: "half" } : {}),
          redirect: "manual",
        });
        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.status !== 304
        ) {
          await response.body?.cancel();
          return json(
            "后端发生跳转，请使用可直接访问的 Cloudflare Pages HTTPS 地址。",
            502,
          );
        }
        const resultHeaders = new Headers(response.headers);
        // Dynamic responses and private sessions must never be shared between visitors.
        resultHeaders.set(
          "Cache-Control",
          api ? "no-store" : "public, max-age=0, must-revalidate",
        );
        resultHeaders.set("X-Content-Type-Options", "nosniff");
        resultHeaders.delete("Set-Cookie");
        const setCookies =
          typeof response.headers.getSetCookie === "function"
            ? response.headers.getSetCookie()
            : (response.headers.get("Set-Cookie") || "").split(
                /,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/g,
              );
        for (const cookie of setCookies) {
          if (!COOKIES.has(cookieName(cookie))) continue;
          resultHeaders.append(
            "Set-Cookie",
            cookie
              .split(";")
              .filter((part) => !/^\s*Domain\s*=/i.test(part))
              .join(";"),
          );
        }
        resultHeaders.delete("Access-Control-Allow-Origin");
        resultHeaders.delete("Access-Control-Allow-Credentials");
        return new Response(request.method === "HEAD" ? null : response.body, {
          status: response.status,
          statusText: response.statusText,
          headers: resultHeaders,
        });
      } catch {
        return json(
          "暂时无法连接后端，请检查 Cloudflare Pages 地址和 ESA 回源网络。",
          502,
        );
      }
    },
  };
}
