import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8794";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === "win32"
      ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
      : undefined),
});
const errors = [];
const created = [];
let passed = 0;
function check(value) {
  assert.ok(value);
  passed++;
}
const context = await browser.newContext({
  viewport: { width: 1440, height: 1080 },
});
try {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  const login = await context.request.post(base + "/api/admin/login", {
    headers: { "X-SanZhong": "1", Origin: base },
    data: { password: "admin-browser-test-123" },
  });
  check(login.ok());
  const headers = { "X-SanZhong": "1", Origin: base };
  const oldTests = await (
    await context.request.get(base + "/api/memories?sort=newest")
  ).json();
  for (const post of oldTests.posts)
    if (
      (post.nickname === "接口体验同学" &&
        post.text === "我们的故事 <img src=x onerror=alert(1)>") ||
      (post.nickname === "手机同学" && post.text === "以后也要常联系！")
    )
      await context.request.delete(base + `/api/admin/memories/${post.id}`, {
        headers,
      });
  await context.request.put(base + "/api/admin/settings", {
    headers,
    data: {
      storageProvider: "r2",
      siteTitle: "那年 · 我们",
      wallTitle: "把我们，留在这里。",
      maxFileMiB: 30,
      showDates: true,
      showLikes: true,
      showFooter: true,
      animationsEnabled: true,
      publishingEnabled: true,
      mobileColumns: 2,
      desktopColumns: 3,
      announcement: "",
      accentTheme: "ocean",
    },
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  async function image(width, height) {
    const raw = await page.evaluate(
      ([width, height]) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, "#93bae6");
        gradient.addColorStop(0.5, "#d8b9d3");
        gradient.addColorStop(1, "#edd2b1");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 18;
        ctx.strokeRect(9, 9, width - 18, height - 18);
        ctx.fillStyle = "#fff";
        ctx.font = `${Math.round(width / 20)}px sans-serif`;
        ctx.fillText(`${width} × ${height} · 完整图片`, width / 10, height / 2);
        return canvas.toDataURL("image/png").split(",")[1];
      },
      [width, height],
    );
    const response = await context.request.post(
      base + "/api/uploads?name=layout.png",
      {
        headers: { ...headers, "Content-Type": "image/png" },
        data: Buffer.from(raw, "base64"),
      },
    );
    check(response.ok());
    return (await response.json()).id;
  }
  const wide = await image(1000, 480),
    portrait = await image(600, 900),
    square = await image(700, 700);
  for (const entry of [
    {
      nickname: "小林同学",
      text: "把我们一起看过的风景，留在这里。",
      mediaIds: [wide],
    },
    {
      nickname: "阿橙",
      text: "换一个地方上课，也还是老朋友。\n下次见，记得带上新故事。",
      mediaIds: [],
    },
    {
      nickname: "一颗小星星",
      text: "每一张都好好收藏。",
      mediaIds: [portrait, square],
    },
    {
      nickname: "夏天的风",
      text: "希望再见面时，\n我们都有好多好多话要说。",
      mediaIds: [],
    },
  ]) {
    const id = crypto.randomUUID();
    created.push(id);
    check(
      (
        await context.request.post(base + "/api/memories", {
          headers,
          data: { id, ...entry },
        })
      ).ok(),
    );
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check(
    (await page
      .locator('a[href*="admin"],[data-filter],#sort-order')
      .count()) === 0,
  );
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1080 });
    await page.locator(".card-media img").evaluateAll(async (images) => {
      await Promise.all(
        images.map((image) => {
          image.loading = "eager";
          return image.complete
            ? Promise.resolve()
            : new Promise((resolve) => {
                image.onload = resolve;
                image.onerror = resolve;
              });
        }),
      );
    });
    check(
      await page.locator(".card-media img").evaluateAll((images) =>
        images.every((image) => {
          const style = getComputedStyle(image);
          const ratio =
            image.getBoundingClientRect().width /
            image.getBoundingClientRect().height;
          return (
            image.naturalWidth > 0 &&
            style.objectFit === "contain" &&
            (image.closest(".gallery-grid") ||
              Math.abs(ratio - image.naturalWidth / image.naturalHeight) < 0.01)
          );
        }),
      ),
    );
    check(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  check(
    (await page
      .locator(".memory-card")
      .filter({ hasText: "每一张都好好收藏。" })
      .locator("img")
      .count()) === 2,
  );
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: "preview-glass-desktop.png", fullPage: true });
  await page.screenshot({ path: "preview-glass-desktop-top.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "preview-glass-mobile.png", fullPage: true });
  await page.screenshot({ path: "preview-glass-mobile-top.png" });
  // Hold a publish request while inspecting the exact requested 75% ring.
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await page.route("**/api/memories", async (route) => {
    if (route.request().method() === "POST") {
      await gate;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: '{"id":"preview"}',
      });
    } else await route.continue();
  });
  await page.locator(".mobile-publish").click();
  await page.locator("#nickname").fill("测试同学");
  await page.locator("#memory-text").fill("测试发布动画");
  await page.locator("#submit-memory").click();
  await page.locator("#submit-memory .spinner").waitFor();
  check((await page.locator("#submit-memory").textContent()) === "发布中");
  check(
    await page
      .locator("#submit-memory .spinner")
      .evaluate(
        (ring) =>
          getComputedStyle(ring).borderRightColor === "rgba(0, 0, 0, 0)" &&
          getComputedStyle(ring).animationName === "spin",
      ),
  );
  await page.screenshot({ path: "preview-glass-publishing.png" });
  release();
  await page.locator("#composer-dialog").waitFor({ state: "hidden" });
  await page.unroute("**/api/memories");
  await page.goto(base + "/admin", { waitUntil: "domcontentloaded" });
  await page.locator("#dashboard").waitFor({ state: "visible" });
  await page.locator("#save-settings").click();
  await page.waitForFunction(() =>
    document.querySelector("#toast").classList.contains("show"),
  );
  const before = Date.now();
  check(
    await page
      .locator("#toast")
      .evaluate((toast) => getComputedStyle(toast).pointerEvents === "none"),
  );
  check((await page.locator("#toast").boundingBox()).width > 200);
  await page.waitForFunction(
    () => !document.querySelector("#toast").classList.contains("show"),
  );
  check(Date.now() - before < 2200);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "preview-glass-admin.png", fullPage: true });
  await page.locator("#show-likes").uncheck();
  await page.locator("#publishing-enabled").uncheck();
  await page.locator("#show-dates").uncheck();
  await page.locator("#accent-theme").selectOption("lilac");
  await page.locator("#save-settings").click();
  await page.waitForFunction(() =>
    document.querySelector("#toast").classList.contains("show"),
  );
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check((await page.locator(".like-button,.author-copy time").count()) === 0);
  check(!(await page.locator(".desktop-publish").isVisible()));
  check(
    (await page.evaluate(() => document.documentElement.dataset.theme)) ===
      "lilac",
  );
  await context.request.put(base + "/api/admin/settings", {
    headers,
    data: {
      showLikes: true,
      showDates: true,
      publishingEnabled: true,
      accentTheme: "ocean",
    },
  });
  const reduced = await browser.newContext({ reducedMotion: "reduce" });
  const quiet = await reduced.newPage();
  await quiet.goto(base, { waitUntil: "domcontentloaded" });
  await quiet.waitForFunction(() => document.querySelector(".memory-card"));
  check(
    await quiet
      .locator(".memory-card")
      .first()
      .evaluate((card) => getComputedStyle(card).animationName === "none"),
  );
  assert.deepEqual(errors, []);
  console.log(
    `Glass browser checks passed: ${passed}; full landscape/portrait/multi-image media, no filters/admin link, rotating 75% ring, 1.5s nonblocking toast, settings enforcement, reduced motion.`,
  );
} finally {
  for (const id of created)
    await context.request
      .delete(base + `/api/admin/memories/${id}`, {
        headers: { "X-SanZhong": "1", Origin: base },
      })
      .catch(() => {});
  await browser.close();
}
