import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, extname } from "node:path";
import { chromium } from "playwright";
import worker from "../worker/index.js";
import { createTestDatabase } from "./helpers/sqlite.js";

const DB = createTestDatabase();
const backgroundTasks = new Set();
const app = {
  fetch(request) {
    return worker.fetch(
      request,
      { DB },
      {
        waitUntil(task) {
          backgroundTasks.add(task);
          task.finally(() => backgroundTasks.delete(task));
        },
      },
    );
  },
};
const root = resolve("dist");
const photo = await fs.readFile(
  new URL("./fixtures/classroom.jpg", import.meta.url),
);
let mediaRequests = 0;
const originalFetch = globalThis.fetch;
const files = new Map();
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith("https://test-dav.example/"))
    return originalFetch(url, options);
  if (options.method === "MKCOL") return new Response(null, { status: 405 });
  if (options.method === "PUT") {
    files.set(String(url), options.body);
    return new Response(null, { status: 201 });
  }
  if (options.method === "DELETE") {
    files.delete(String(url));
    return new Response(null, { status: 204 });
  }
  const bytes = files.get(String(url));
  if (!bytes) return new Response(null, { status: 404 });
  return new Response(options.method === "HEAD" ? null : bytes, {
    headers: { "Content-Length": String(bytes.length), ETag: '"photo"' },
  });
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (
      url.pathname.startsWith("/api/") ||
      url.pathname.startsWith("/media/")
    ) {
      if (url.pathname.startsWith("/media/") && req.method === "GET")
        mediaRequests++;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await app.fetch(
        new Request(url, {
          method: req.method,
          headers: req.headers,
          body: ["GET", "HEAD"].includes(req.method)
            ? undefined
            : Buffer.concat(chunks),
        }),
      );
      const headers = Object.fromEntries(response.headers);
      if (response.headers.getSetCookie().length)
        headers["set-cookie"] = response.headers.getSetCookie();
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const path = resolve(
      root,
      "." +
        (url.pathname === "/"
          ? "/index.html"
          : url.pathname === "/admin"
            ? "/admin.html"
            : url.pathname),
    );
    if (!path.startsWith(root + "/") && !path.startsWith(root + "\\")) {
      res.writeHead(403);
      res.end();
      return;
    }
    const bytes = await fs.readFile(path);
    res.writeHead(200, {
      "Content-Type":
        {
          ".html": "text/html",
          ".js": "application/javascript",
          ".css": "text/css",
          ".svg": "image/svg+xml",
        }[extname(path)] || "application/octet-stream",
    });
    res.end(bytes);
  } catch {
    res.writeHead(500);
    res.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === "win32"
      ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
      : undefined),
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/admin$/);
  assert.equal(
    await page.locator("#admin-password").getAttribute("minlength"),
    null,
  );
  assert.equal(
    await page.locator("#admin-password").getAttribute("maxlength"),
    null,
  );
  await page.locator("#auth-submit").click();
  await page.locator("#dashboard").waitFor({ state: "visible" });
  const headers = { "X-SanZhong": "1", Origin: base };
  const settings = await context.request.put(base + "/api/admin/settings", {
    headers,
    data: {
      storageProvider: "webdav",
      webdavUrl: "https://test-dav.example/class/",
      webdavUsername: "test",
      webdavPassword: "test",
      announcement: "欢迎留下回忆",
      announcementTitle: "公告",
      icpNumber: "测试ICP备123号",
      icpUrl: "https://beian.miit.gov.cn/",
    },
  });
  assert.equal(settings.status(), 200);
  const mediaIds = [];
  for (let i = 0; i < 2; i++) {
    const upload = await context.request.post(
      base + "/api/uploads?name=photo.jpg",
      { headers: { ...headers, "Content-Type": "image/jpeg" }, data: photo },
    );
    assert.equal(upload.status(), 201);
    mediaIds.push((await upload.json()).id);
  }
  const postId = "abcdef00-1111-4111-8111-111111111111";
  assert.equal(
    (
      await context.request.post(base + "/api/memories", {
        headers,
        data: {
          id: postId,
          nickname: "照片同学",
          text: "收藏这段回忆",
          mediaIds,
        },
      })
    ).status(),
    201,
  );
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator("#announcement").waitFor({ state: "visible" });
  assert.ok(
    await page.locator("#announcement").evaluate((e) => e.matches(":modal")),
  );
  await page.locator("#close-announcement").click();
  await page.locator("#announcement").waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".memory-card").waitFor();
  assert.equal(await page.locator("#announcement").isVisible(), false);
  assert.equal(await page.locator(".lightbox-prev,.lightbox-next").count(), 0);
  await page.locator('[data-media-index="0"]').click();
  await page.keyboard.press("ArrowRight");
  assert.equal(
    await page.locator("#lightbox-caption span").textContent(),
    "2 / 2",
  );
  await page.mouse.click(8, 8);
  await page.locator("#lightbox-dialog").waitFor({ state: "hidden" });
  assert.equal(
    await page.locator("#footer-records .record-mark svg").count(),
    1,
  );
  assert.equal(
    await page
      .locator("#footer-records a")
      .evaluate((e) => getComputedStyle(e).color),
    await page
      .locator("#footer-records .record-mark")
      .evaluate((e) => getComputedStyle(e).color),
  );
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((done) =>
        navigator.serviceWorker.addEventListener("controllerchange", done, {
          once: true,
        }),
      );
    await Promise.all(
      [...document.querySelectorAll(".card-media img")].map(async (image) => {
        await fetch(image.src).then((r) => r.blob());
      }),
    );
  });
  await page.waitForFunction(
    async () =>
      (await (await caches.open("sanzhong-media-v1")).keys()).length === 2,
  );
  const before = mediaRequests;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".memory-card").waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".card-media img")].every(
      (image) => image.complete && image.naturalWidth > 0,
    ),
  );
  assert.equal(
    mediaRequests,
    before,
    "Second visit should reuse stored images without a media download",
  );
  await page.screenshot({ path: "preview-experience-home.png" });
  await page.goto(base + "/admin", { waitUntil: "domcontentloaded" });
  await page.locator("#dashboard").waitFor();
  assert.equal(await page.locator(".admin-media-preview").count(), 0);
  assert.ok(
    (await page.locator(".post-hash").first().textContent()).includes("abcdef"),
  );
  await page.locator("#post-search").fill("ABCDEF");
  await page.locator('#post-search-form button[type="submit"]').click();
  await page.locator(".admin-media-preview").first().waitFor();
  assert.equal(await page.locator(".admin-media-preview").count(), 2);
  await page.screenshot({
    path: "preview-experience-admin.png",
    fullPage: true,
  });
  await page.locator("#clear-search").click();
  await page.waitForFunction(
    () => !document.querySelector(".admin-media-preview"),
  );
  assert.equal(await page.locator(".post-media a").count(), 2);
  await context.request.put(base + "/api/admin/settings", {
    headers,
    data: { announcement: "新的公告" },
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator("#announcement").waitFor({ state: "visible" });
  assert.equal(
    await page.locator("#announcement-content").textContent(),
    "新的公告",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Experience browser passed: empty password, direct admin, announcement dismissal/update, no gallery arrows, blank close, ICP theme icon, short-hash image search, default links and cached second visit with zero image downloads.",
  );
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await Promise.allSettled(backgroundTasks);
  DB.close();
  globalThis.fetch = originalFetch;
}
