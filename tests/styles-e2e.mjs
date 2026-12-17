import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8794";
const origin = new URL(base).origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === "win32"
      ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
      : undefined),
});
const photo = await fs.readFile(
  new URL("./fixtures/classroom.jpg", import.meta.url),
);
const external = [];
const errors = [];
try {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      // An unavailable font CDN must not hold up the site's stylesheet or scripts.
      external.push(url.href);
      return;
    }
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: {
          initialized: true,
          siteTitle: "那年 · 我们",
          wallTitle: "把我们，留在这里。",
          maxFileSize: 31457280,
          maxAttachments: 9,
          maxTextLength: 2000,
          mobileColumns: 2,
          publishingEnabled: true,
          allowImages: true,
          allowVideos: true,
        },
      });
    if (url.pathname === "/api/memories")
      return route.fulfill({
        json: {
          total: 2,
          nextCursor: null,
          posts: Array.from({ length: 2 }, (_, i) => ({
            id: `style-fixture-${i}`,
            nickname: "同学",
            text: "图片完整展示",
            createdAt: Date.now(),
            media: Array.from({ length: 4 }, () => ({
              type: "image",
              url: `${base}/style-fixture.jpg`,
            })),
          })),
        },
      });
    if (url.pathname === "/api/admin/session")
      return route.fulfill({
        json: { initialized: true, authenticated: false },
      });
    if (url.pathname === "/api/ping") return route.fulfill({ status: 204 });
    if (url.pathname === "/style-fixture.jpg")
      return route.fulfill({ contentType: "image/jpeg", body: photo });
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.locator(".memory-card").first().waitFor();
    const appearance = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundImage,
      grid: getComputedStyle(document.querySelector("#memory-grid")).display,
      columns: getComputedStyle(
        document.querySelector("#memory-grid"),
      ).gridTemplateColumns.split(" ").length,
      mobileButton: getComputedStyle(document.querySelector(".mobile-publish"))
        .display,
      desktopButton: getComputedStyle(
        document.querySelector(".desktop-publish"),
      ).display,
      gallery: getComputedStyle(
        document.querySelector(".gallery-grid"),
      ).gridTemplateColumns.split(" ").length,
      fit: getComputedStyle(document.querySelector(".card-media img"))
        .objectFit,
    }));
    assert.notEqual(appearance.background, "none");
    assert.equal(appearance.grid, "grid");
    assert.equal(appearance.columns, width === 390 ? 2 : 3);
    assert.equal(appearance.mobileButton, width === 390 ? "grid" : "none");
    assert.equal(appearance.desktopButton, width === 390 ? "none" : "flex");
    assert.equal(appearance.gallery, 2);
    assert.equal(appearance.fit, "contain");
    await page.screenshot({ path: `preview-styles-${width}.png` });
    await page.goto(`${base}/admin`, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    await page.locator("#auth-panel").waitFor({ state: "visible" });
    assert.ok(
      await page
        .locator("#auth-panel")
        .evaluate(
          (panel) =>
            Number.parseInt(getComputedStyle(panel).borderRadius) >= 20,
        ),
    );
  }
  assert.deepEqual(
    external,
    [],
    "Rendering should make no third-party requests",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Styles browser passed: homepage and admin at mobile/desktop widths, all external services unavailable, glass backgrounds, columns, publish buttons, full-image galleries and no third-party requests.",
  );
} finally {
  await browser.close();
}
