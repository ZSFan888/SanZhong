import assert from "node:assert/strict";
import fs from "node:fs/promises";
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
const photo = await fs.readFile(
  new URL("./fixtures/classroom.jpg", import.meta.url),
);
const video = await fs.readFile(
  new URL("./fixtures/garden.mp4", import.meta.url),
);
const config = {
  initialized: true,
  siteTitle: "那年 · 我们",
  wallTitle: "把我们，留在这里。",
  maxFileSize: 31457280,
  maxAttachments: 9,
  maxTextLength: 2000,
  publishingEnabled: true,
  allowImages: true,
  allowVideos: true,
  showLikes: true,
  animationsEnabled: true,
};
const post = {
  id: "animation-fixture",
  nickname: "动画测试",
  text: "窗口交互",
  createdAt: Date.now(),
  likes: 0,
  liked: false,
  media: [
    { type: "image", url: `${base}/dialog-fixture/photo.jpg` },
    { type: "video", url: `${base}/dialog-fixture/video.mp4` },
  ],
};
let checks = 0;
const check = (value, message) => {
  assert.ok(value, message);
  checks++;
};
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  let deleted = 0;
  let publishResponse;
  await context.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let json;
    if (path === "/api/config") json = config;
    else if (path === "/api/memories" && request.method() === "POST") {
      await new Promise((resolve) => (publishResponse = resolve));
      json = { ok: true };
    } else if (path === "/api/memories" || path === "/api/admin/memories")
      json = { posts: deleted ? [] : [post], total: deleted ? 0 : 1 };
    else if (path === "/api/admin/session")
      json = { authenticated: true, initialized: true };
    else if (path === "/api/admin/settings")
      json = { ...config, storageProvider: "r2" };
    else if (
      path === `/api/admin/memories/${post.id}` &&
      request.method() === "DELETE"
    ) {
      deleted++;
      json = { ok: true };
    } else json = { ok: true };
    await route.fulfill({ json });
  });
  await context.route("**/dialog-fixture/**", (route) =>
    route.fulfill({
      contentType: route.request().url().endsWith(".mp4")
        ? "video/mp4"
        : "image/jpeg",
      body: route.request().url().endsWith(".mp4") ? video : photo,
    }),
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(".memory-card").waitFor();
  const composer = page.locator("#composer-dialog");
  const preview = page.locator("#lightbox-dialog");
  async function clickNow(selector) {
    await page.locator(selector).evaluate((element) => element.click());
  }
  async function closing(dialog, trigger) {
    await dialog.evaluate((d) => {
      window.dialogExit = new Promise((resolve) => {
        const result = { modal: false, faded: false };
        d.addEventListener(
          "dialog-closing",
          () => {
            result.modal = d.open && d.matches(":modal");
            // Sample the actual midpoint deterministically even when headless frames are throttled.
            queueMicrotask(() => {
              const animation = d
                .getAnimations()
                .find((a) => a.animationName?.endsWith("-out"));
              if (!animation) return;
              animation.pause();
              animation.currentTime =
                animation.effect.getComputedTiming().duration / 2;
              const opacity = Number(getComputedStyle(d).opacity);
              result.faded = opacity > 0.05 && opacity < 0.95;
              animation.play();
            });
            function sample() {
              if (!d.open) return;
              const opacity = Number(getComputedStyle(d).opacity);
              if (opacity > 0.05 && opacity < 0.95) result.faded = true;
              requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
          },
          { once: true },
        );
        d.addEventListener("close", () => resolve(result), { once: true });
      });
    });
    await trigger();
    const result = await page.evaluate(() => window.dialogExit);
    check(result.modal, "Window stays modal during exit");
    check(result.faded, "Window visibly fades before closing");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(
      () => !document.body.classList.contains("dialog-open"),
    );
    check(
      !(await dialog.evaluate((d) => d.classList.contains("is-closing"))),
      "Closing state is cleaned up",
    );
  }

  // Opening and button feedback, followed by all user-facing exit paths.
  await page.locator(".desktop-publish").click();
  await page.waitForFunction(() => {
    const opacity = Number(
      getComputedStyle(document.querySelector("#composer-dialog")).opacity,
    );
    return opacity > 0.05 && opacity < 0.95;
  });
  checks++;
  await page.locator("#nickname").fill("同学");
  await page.locator("#memory-text").fill("关闭后保留草稿");
  await closing(composer, () => clickNow(".close-dialog"));
  check(
    await page
      .locator(".desktop-publish")
      .evaluate((b) => b === document.activeElement),
    "Focus returns to publishing button",
  );
  await page.locator(".desktop-publish").click();
  check((await page.locator("#memory-text").inputValue()) === "关闭后保留草稿");
  await closing(composer, () => page.keyboard.press("Escape"));
  await page.locator(".desktop-publish").click();
  await closing(composer, () => page.mouse.click(5, 5));
  // Double close requests must not leave a stale timer or stuck scroll lock.
  await page.locator(".desktop-publish").click();
  await closing(composer, () =>
    page.evaluate(() => {
      document.querySelector(".close-dialog").click();
      document.querySelector(".close-dialog").click();
    }),
  );
  await page.locator(".desktop-publish").click();
  // Closing while still opening must also settle.
  await closing(composer, () => clickNow(".close-dialog"));
  await page.locator(".desktop-publish").hover();
  await page.mouse.down();
  await page.waitForFunction(
    () =>
      Number(
        getComputedStyle(document.querySelector(".desktop-publish")).scale,
      ) < 1,
  );
  checks++;
  await page.mouse.up();
  await composer.waitFor({ state: "visible" });

  // A delayed publish still blocks Escape/backdrop and closes with an exit after success.
  await page.locator("#submit-memory").click();
  await page.waitForFunction(
    () =>
      document.querySelector("#submit-memory").getAttribute("aria-busy") ===
      "true",
  );
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  check(
    await composer.evaluate(
      (d) => d.open && !d.classList.contains("is-closing"),
    ),
  );
  while (!publishResponse)
    await new Promise((resolve) => setTimeout(resolve, 10));
  await closing(composer, async () => {
    publishResponse();
    await page.waitForFunction(() =>
      document
        .querySelector("#composer-dialog")
        .classList.contains("is-closing"),
    );
  });

  await page.locator('[data-media-index="0"]').click();
  await preview.waitFor({ state: "visible" });
  await page.keyboard.press("ArrowRight");
  await page.locator("#lightbox-content video").evaluate((v) => v.play());
  await closing(preview, async () => {
    const result = await page.evaluate(() => {
      document.querySelector(".lightbox-close").click();
      const paused = document.querySelector("#lightbox-content video").paused;
      document
        .querySelector("#lightbox-dialog")
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
      return {
        paused,
        unchanged: !!document.querySelector("#lightbox-content video"),
      };
    });
    check(result.paused, "Video pauses at start of exit");
    check(result.unchanged, "Gallery cannot change while closing");
  });
  check(
    (await page
      .locator("#lightbox-content img, #lightbox-content video")
      .count()) === 0,
  );
  await page.locator('[data-media-index="0"]').click();
  await closing(preview, () => page.keyboard.press("Escape"));
  await page.locator('[data-media-index="0"]').click();
  await closing(preview, () => page.mouse.click(5, 5));

  // Site animation switch and OS preference both remove exit waits.
  for (const reduced of [false, true]) {
    await page.emulateMedia({
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    await page.evaluate(
      (reduced) =>
        (document.documentElement.dataset.motion = reduced ? "on" : "off"),
      reduced,
    );
    await page.locator(".desktop-publish").click();
    check(await composer.evaluate((d) => d.getAnimations().length === 0));
    await clickNow(".close-dialog");
    check(
      !(await composer.evaluate((d) => d.open)),
      "No animation means synchronous native close",
    );
    await page.waitForFunction(
      () => !document.body.classList.contains("dialog-open"),
    );
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => (document.documentElement.dataset.motion = "on"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".mobile-publish").click();
  await composer.evaluate((d) =>
    Promise.allSettled(d.getAnimations().map((a) => a.finished)),
  );
  await page.screenshot({ path: "preview-dialog-mobile.png" });
  check(
    await composer.evaluate(
      (d) => d.getBoundingClientRect().width <= innerWidth,
    ),
  );
  await closing(composer, () => clickNow(".close-dialog"));
  await page.locator('[data-media-index="0"]').click();
  await closing(preview, () => clickNow(".lightbox-close"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/admin`, { waitUntil: "domcontentloaded" });
  await page.locator(".delete-post").waitFor();
  const confirmation = page.locator("#delete-dialog");
  await page.locator(".delete-post").click();
  await closing(confirmation, () => clickNow("#cancel-delete"));
  check(deleted === 0);
  await page.locator(".delete-post").click();
  await closing(confirmation, () => page.keyboard.press("Escape"));
  check(deleted === 0);
  await page.locator(".delete-post").click();
  await closing(confirmation, () => page.mouse.click(5, 5));
  check(deleted === 0);
  await page.locator(".delete-post").click();
  await confirmation.evaluate((d) =>
    Promise.allSettled(d.getAnimations().map((a) => a.finished)),
  );
  await page.screenshot({ path: "preview-dialog-admin.png" });
  await closing(confirmation, () => clickNow("#confirm-delete"));
  await page.locator(".post-row").waitFor({ state: "hidden" });
  check(deleted === 1, "One confirmation deletes exactly once");
  assert.deepEqual(errors, []);
  console.log(
    `Dialog browser checks passed: ${checks}; open/exit, modal lock, focus, draft, repeated closing, submit protection, video pause, reduced motion and admin confirmation.`,
  );
} finally {
  await browser.close();
}
