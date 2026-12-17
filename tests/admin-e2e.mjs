import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8790";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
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
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/admin(?:\.html)?$/);
  await page.locator("#auth-panel").waitFor({ state: "visible" });
  assert.equal(await page.locator("#auth-title").textContent(), "初始化网站");
  await page.locator("#admin-password").fill("admin-browser-test-123");
  await page.locator("#confirm-password").fill("admin-browser-test-123");
  await page.locator("#auth-submit").click();
  await page.locator("#dashboard").waitFor({ state: "visible" });
  await page.locator("#storage-provider").selectOption("r2");
  await page.locator("#site-title").fill("我们的纪念册");
  await page.locator("#wall-title").fill("留下我们的故事");
  await page.locator("#max-file").fill("12");
  await page.locator("#test-storage").click();
  await page.waitForFunction(() =>
    document.querySelector("#storage-result").textContent.includes("正常"),
  );
  await page.locator("#save-settings").click();
  await page.waitForFunction(() =>
    document.querySelector("#toast").textContent.includes("已保存"),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#dashboard").waitFor({ state: "visible" });
  assert.equal(await page.locator("#site-title").inputValue(), "我们的纪念册");
  await page.screenshot({ path: "preview-admin-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "preview-admin-mobile.png", fullPage: true });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const visitor = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const wall = await visitor.newPage();
  await wall.goto(base, { waitUntil: "domcontentloaded" });
  await wall.waitForFunction(
    () =>
      document.querySelector("#memory-grid")?.getAttribute("aria-busy") ===
      "false",
  );
  assert.equal(
    await wall.locator("#wall-title").textContent(),
    "留下我们的故事",
  );
  await wall.locator(".mobile-publish").click();
  await wall.locator("#nickname").fill("后台测试同学");
  await wall.locator("#memory-text").fill("后台设置已生效");
  await wall.locator("#submit-memory").click();
  await wall.locator("#composer-dialog").waitFor({ state: "hidden" });
  await page.locator("#refresh-posts").click();
  await page.locator(".post-row").first().waitFor();
  assert.ok(
    (await page.locator(".post-row").first().textContent()).includes(
      "后台设置已生效",
    ),
  );
  await page.locator(".delete-post").first().click();
  await page.locator("#cancel-delete").click();
  await page.locator("#delete-dialog").waitFor({ state: "hidden" });
  assert.ok(await page.locator(".post-row").first().isVisible());
  await page.locator(".delete-post").first().click();
  await page.locator("#confirm-delete").click();
  await page.waitForFunction(() =>
    document.querySelector("#toast").textContent.includes("已删除"),
  );
  await page.locator("#logout").click();
  await page.locator("#auth-panel").waitFor({ state: "visible" });
  assert.equal(await page.locator("#auth-title").textContent(), "管理登录");
  assert.deepEqual(errors, []);
  console.log(
    "Admin browser passed: empty database boot, setup, R2 storage test, persistent settings, responsive layout, visitor publish, moderation, logout.",
  );
} finally {
  await browser.close();
}
