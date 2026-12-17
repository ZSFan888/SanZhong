import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { DEFAULT_CONFIG } from "../worker/admin.js";

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5185";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const photo = await fs.readFile(
  new URL("./fixtures/classroom.jpg", import.meta.url),
);
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === "win32"
      ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
      : undefined),
});
let checks = 0;
const check = (value, message) => {
  assert.ok(value, message);
  checks++;
};
try {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
  });
  let config = {
    ...DEFAULT_CONFIG,
    initialized: true,
    maxFileSize: 31457280,
    storageProvider: "r2",
    announcementTitle: "同学们，看这里",
    announcement: "这是我们共同的纪念册。\n下次见面，记得分享新故事。",
    icpNumber: "测试ICP备123号",
    icpUrl: "https://beian.miit.gov.cn/",
    policeNumber: "测试公网安备456号",
    policeUrl: "https://beian.mps.gov.cn/#/query/webSearch",
    policeLogoUrl: "https://logo.example/beian.png",
  };
  const long =
    "一起度过的每一天，都想认真留下。<img src=x onerror=alert(1)>\n".repeat(18);
  const posts = [
    {
      id: "long",
      nickname: "小林",
      text: long,
      device: { type: "手机", os: "iOS / iPadOS", browser: "Safari" },
      createdAt: Date.now(),
      likes: 0,
      liked: false,
      media: Array.from({ length: 9 }, () => ({
        type: "image",
        url: `${base}/features-photo.jpg`,
      })),
    },
    {
      id: "short",
      nickname: "老同学",
      text: "下次见",
      device: null,
      createdAt: Date.now(),
      likes: 0,
      liked: false,
      media: [],
    },
  ];
  const pingTimes = [];
  let inFlight = 0,
    peak = 0,
    pingDelay = 15;
  await context.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json;
    if (path === "/api/ping") {
      pingTimes.push(Date.now());
      peak = Math.max(peak, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, pingDelay));
      inFlight--;
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === "/api/config" || path === "/api/admin/settings") {
      if (route.request().method() === "PUT")
        config = { ...config, ...route.request().postDataJSON() };
      json = config;
    } else if (path === "/api/admin/session")
      json = { authenticated: true, initialized: true };
    else if (path === "/api/memories" || path === "/api/admin/memories")
      json = { posts, total: posts.length, nextCursor: null };
    else json = { ok: true };
    await route.fulfill({ json });
  });
  await context.route("**/features-photo.jpg", (route) =>
    route.fulfill({ contentType: "image/jpeg", body: photo }),
  );
  await context.route("https://logo.example/**", (route) =>
    route.fulfill({ contentType: "image/png", body: photo }),
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(".memory-card").first().waitFor();
  check(await page.locator("#announcement").isVisible());
  check(
    (await page.locator("#announcement-title").textContent()) ===
      config.announcementTitle,
  );
  check(
    (await page.locator("#announcement-content").textContent()) ===
      config.announcement,
  );
  check(
    await page
      .locator("#announcement")
      .evaluate((a) => getComputedStyle(a).backdropFilter !== "none"),
  );
  await page.locator("#close-announcement").click();
  await page.locator("#announcement").waitFor({ state: "hidden" });
  const card = page.locator('[data-post-id="long"]');
  const expand = card.locator("[data-expand]");
  await expand.waitFor({ state: "visible" });
  const collapsed = await card
    .locator(".card-text")
    .evaluate((e) => e.clientHeight);
  check(
    await card
      .locator(".card-text")
      .evaluate((e) => e.scrollHeight > e.clientHeight),
  );
  check(
    !(await page.locator('[data-post-id="short"] [data-expand]').isVisible()),
  );
  await expand.click();
  check((await expand.getAttribute("aria-expanded")) === "true");
  check(
    (await card.locator(".card-text").evaluate((e) => e.clientHeight)) >
      collapsed * 2,
  );
  check(!(await page.locator("#detail-dialog").isVisible()));
  await expand.click();
  check((await expand.getAttribute("aria-expanded")) === "false");
  await card.locator("[data-detail]").click();
  const detail = page.locator("#detail-dialog");
  await detail.waitFor({ state: "visible" });
  check((await detail.locator(".detail-text").textContent()) === long);
  check((await detail.locator(".detail-text img").count()) === 0);
  check(
    (await detail.locator(".device-info").textContent()).includes("Safari"),
  );
  check((await detail.locator("[data-view]").count()) === 9);
  await detail.locator('[data-media-index="4"]').click();
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "5 / 9",
  );
  await page.keyboard.press("ArrowRight");
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "6 / 9",
  );
  await page.keyboard.press("Escape");
  await page.locator("#lightbox-dialog").waitFor({ state: "hidden" });
  check(await detail.isVisible());
  check(
    await page.evaluate(() => document.body.classList.contains("dialog-open")),
  );
  await page.screenshot({ path: "preview-features-detail.png" });
  await page.locator("#close-detail").click();
  await detail.waitFor({ state: "hidden" });
  check(
    !(await page.evaluate(() =>
      document.body.classList.contains("dialog-open"),
    )),
  );
  await page.locator('[data-post-id="short"] .card-text').click();
  check(
    (await detail.locator(".device-info").textContent()).includes("未记录"),
  );
  await page.keyboard.press("Escape");
  await detail.waitFor({ state: "hidden" });
  await card.focus();
  await page.keyboard.press("Enter");
  check(await detail.isVisible());
  await page.keyboard.press("Escape");
  await detail.waitFor({ state: "hidden" });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    check(await card.evaluate((e) => getComputedStyle(e).padding === "0px"));
    check(
      await card
        .locator(".gallery-grid")
        .evaluate((e) => getComputedStyle(e).gap === "3px"),
    );
    check(
      await card
        .locator(".card-media")
        .evaluateAll((cells) =>
          cells.every(
            (e) =>
              getComputedStyle(e).borderWidth === "0px" &&
              getComputedStyle(e).borderRadius === "0px",
          ),
        ),
    );
    check(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: "preview-features-home.png", fullPage: true });
  const records = page.locator("#footer-records a");
  check((await records.count()) === 2);
  check((await records.nth(0).getAttribute("href")) === config.icpUrl);
  check((await records.nth(1).getAttribute("href")) === config.policeUrl);
  check(
    (await records.nth(1).locator("img").getAttribute("src")) ===
      config.policeLogoUrl,
  );
  check((await records.nth(1).getAttribute("rel")).includes("noopener"));
  await page.waitForFunction(() =>
    document.querySelector(".latency-badge").textContent.includes("ms"),
  );
  const pingStart = pingTimes.length;
  await page.waitForTimeout(1500);
  check(pingTimes.length - pingStart >= 4, "0.3-second ping cadence");
  pingDelay = 420;
  await page.waitForTimeout(1000);
  check(peak === 1, "Latency requests never overlap");
  pingDelay = 15;

  await page.goto(`${base}/admin`, { waitUntil: "domcontentloaded" });
  await page.locator("#dashboard").waitFor({ state: "visible" });
  check(
    (await page.locator("#announcement").inputValue()) === config.announcement,
  );
  check(
    (await page.locator("#police-logo-url").inputValue()) ===
      config.policeLogoUrl,
  );
  await page.locator("#announcement-enabled").uncheck();
  await page.locator("#save-settings").click();
  await page.waitForFunction(() =>
    document.querySelector("#toast").textContent.includes("已保存"),
  );
  check(config.announcementEnabled === false);
  check(config.announcement.includes("下次见面"));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(".memory-card").first().waitFor();
  check(!(await page.locator("#announcement").isVisible()));
  config = {
    ...config,
    announcementEnabled: true,
    announcement: "更新后的公告",
    announcementTitle: "新公告",
    icpNumber: "",
    policeNumber: "",
  };
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".memory-card").first().waitFor();
  check(
    (await page.locator("#announcement-content").textContent()) ===
      "更新后的公告",
  );
  check(!(await page.locator("#footer-records").isVisible()));
  assert.deepEqual(errors, []);
  console.log(
    `Features browser passed: ${checks}; announcement editing/toggle, footer links/logo, long-text folding, detail/media/device info, tight grids, 0.3s non-overlapping latency probes, mobile and desktop.`,
  );
} finally {
  await browser.close();
}
