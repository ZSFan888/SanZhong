import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8788";
assert.ok(
  ["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname),
  "Browser tests only run against localhost to avoid creating live test posts.",
);
const executablePath =
  process.env.CHROME_PATH ||
  (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : undefined);
const browser = await chromium.launch({ executablePath, headless: true });
const errors = [];
let passed = 0;
const check = (value) => {
  assert.ok(value);
  passed++;
};
const image = fileURLToPath(
  new URL("./fixtures/classroom.jpg", import.meta.url),
);
const video = fileURLToPath(new URL("./fixtures/garden.mp4", import.meta.url));
try {
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const a = await desktop.newPage(),
    b = await mobile.newPage();
  for (const page of [a, b])
    page.on("pageerror", (error) => errors.push(error.message));
  const config = await (await a.request.get(base + "/api/config")).json();
  assert.ok(
    config.initialized,
    "Initialize the local site and configure test storage in /admin before running browser checks.",
  );
  await a.goto(base, { waitUntil: "domcontentloaded" });
  await a.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check((await a.locator(".hero,.site-header").count()) === 0);
  check(await a.locator(".desktop-publish").isVisible());
  const start = (await (await a.request.get(base + "/api/memories")).json())
    .total;
  await a.locator(".desktop-publish").click();
  await a.locator("#nickname").fill("接口体验同学");
  await a.locator("#submit-memory").click();
  check((await a.locator("#form-error").textContent()).includes("写一句话"));
  await a
    .locator("#memory-text")
    .fill("我们的故事 <img src=x onerror=alert(1)>");
  await a.locator("#media-input").setInputFiles([image, video]);
  check((await a.locator(".attachment").count()) === 2);
  await a.locator("#submit-memory").click();
  await a
    .locator("#composer-dialog")
    .waitFor({ state: "hidden", timeout: 30000 });
  await a.waitForFunction(
    () =>
      document.querySelector(".card-text")?.textContent ===
      "我们的故事 <img src=x onerror=alert(1)>",
  );
  const card = a.locator(".memory-card").first();
  check((await card.locator(".card-text").textContent()).includes("<img"));
  check((await card.locator("img").count()) === 1);
  await card.locator("img").evaluate((image) =>
    image.complete
      ? Promise.resolve()
      : new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = reject;
        }),
  );
  check(
    await card
      .locator("img")
      .evaluate((image) => image.complete && image.naturalWidth > 0),
  );
  await a.reload({ waitUntil: "domcontentloaded" });
  await a.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check(
    (await (await a.request.get(base + "/api/memories")).json()).total ===
      start + 1,
  );
  await a.locator(".desktop-publish").click();
  check((await a.locator("#nickname").inputValue()) === "接口体验同学");
  await a.keyboard.press("Escape");
  await a.locator("#composer-dialog").waitFor({ state: "hidden" });
  await b.goto(base, { waitUntil: "domcontentloaded" });
  await b.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check(
    (await (await b.request.get(base + "/api/memories")).json()).total ===
      start + 1,
  );
  check(
    (await b
      .locator(".memory-card")
      .first()
      .locator(".author-copy strong")
      .textContent()) === "接口体验同学",
  );
  const plus = await b.locator(".mobile-publish").boundingBox();
  check(plus.width === 46 && Math.abs(plus.x + plus.width / 2 - 195) < 1);
  check(
    await b
      .locator(".mobile-publish")
      .evaluate((button) =>
        getComputedStyle(button).backdropFilter.includes("blur"),
      ),
  );
  await a.locator(".like-button").first().click();
  await a.waitForFunction(
    () =>
      document.querySelector(".like-button").getAttribute("aria-pressed") ===
      "true",
  );
  await b.reload({ waitUntil: "domcontentloaded" });
  await b.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check(
    (await b.locator(".like-button").first().locator("span").textContent()) ===
      "1",
  );
  check(
    (await b.locator(".like-button").first().getAttribute("aria-pressed")) ===
      "false",
  );
  await a.locator('[data-media-index="1"]').first().click();
  await a.locator("#lightbox-content video").evaluate((video) => video.play());
  check(
    await a
      .locator("#lightbox-content video")
      .evaluate((video) => !video.paused && video.readyState >= 2),
  );
  await a.keyboard.press("Escape");
  await a.waitForFunction(
    () => !document.querySelector("#lightbox-content video"),
  );
  check(
    (await b.locator('[data-filter],#sort-order,a[href*="admin"]').count()) ===
      0,
  );
  await b.locator(".mobile-publish").click();
  await b.locator("#nickname").fill("手机同学");
  await b.locator("#memory-text").fill("以后也要常联系！");
  await b.locator("#submit-memory").click();
  await b.locator("#composer-dialog").waitFor({ state: "hidden" });
  await b.waitForFunction(
    () =>
      document.querySelector(".card-text")?.textContent === "以后也要常联系！",
  );
  await a.reload({ waitUntil: "domcontentloaded" });
  await a.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  check(
    (await a
      .locator(".memory-card")
      .first()
      .locator(".author-copy strong")
      .textContent()) === "手机同学",
  );
  for (const width of [320, 375, 390, 690, 768, 1024, 1440]) {
    await b.setViewportSize({ width, height: 900 });
    check(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const trigger = b.locator(
      width <= 690 ? ".mobile-publish" : ".desktop-publish",
    );
    await trigger.click();
    check(
      await b.locator("#composer-dialog").evaluate((dialog) => {
        const r = dialog.getBoundingClientRect();
        return (
          r.left >= 0 &&
          r.right <= innerWidth &&
          r.top >= 0 &&
          r.bottom <= innerHeight
        );
      }),
    );
    await b.keyboard.press("Escape");
    await b.locator("#composer-dialog").waitFor({ state: "hidden" });
  }
  // Failed requests preserve the draft for a retry.
  await a.locator(".desktop-publish").click();
  await a.locator("#memory-text").fill("网络恢复后重新发");
  await a.route("**/api/memories", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "暂时无法发布，请重试。" }),
        })
      : route.continue(),
  );
  await a.locator("#submit-memory").click();
  await a.waitForFunction(() =>
    document.querySelector("#form-error").textContent.includes("重试"),
  );
  check((await a.locator("#memory-text").inputValue()) === "网络恢复后重新发");
  check(!(await a.locator("#submit-memory").isDisabled()));
  assert.deepEqual(errors, []);
  console.log(
    `Browser checks passed: ${passed}; independent browsers, images, video, text, shared likes, nickname, failed publish, responsive layout.`,
  );
} finally {
  await browser.close();
}
