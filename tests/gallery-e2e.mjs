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
const posts = Array.from({ length: 9 }, (_, i) => ({
  id: `gallery-${i + 1}`,
  nickname: `${i + 1} 张照片`,
  text: `${i + 1} 张照片的宫格`,
  createdAt: Date.now(),
  likes: 0,
  liked: false,
  color: "blue",
  media: Array.from({ length: i + 1 }, (_, n) => ({
    type: "image",
    url: `${base}/gallery-fixture/${i + 1}-${n + 1}.jpg`,
  })),
}));
posts.push({
  ...posts[0],
  id: "mixed",
  nickname: "混合投稿",
  text: "图片和视频",
  media: [posts[0].media[0], { type: "video", url: `base-video` }],
});
posts.at(-1).media[1].url = `${base}/gallery-fixture/video.mp4`;
let checks = 0;
const check = (value) => {
  assert.ok(value);
  checks++;
};
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/config", (r) =>
    r.fulfill({
      json: {
        initialized: true,
        siteTitle: "那年 · 我们",
        wallTitle: "把我们，留在这里。",
        maxFileSize: 31457280,
        maxAttachments: 9,
        maxTextLength: 2000,
        mobileColumns: 2,
        showDates: true,
        showLikes: true,
        showFooter: true,
        publishingEnabled: true,
        allowImages: true,
        allowVideos: true,
        footerText: "我们各自向前，也永远是我们。",
      },
    }),
  );
  await page.route("**/api/memories?*", (r) =>
    r.fulfill({ json: { posts, total: posts.length, nextCursor: null } }),
  );
  await page.route("**/gallery-fixture/**", (r) =>
    r.fulfill({
      status: 200,
      contentType: r.request().url().endsWith(".mp4")
        ? "video/mp4"
        : "image/jpeg",
      body: r.request().url().endsWith(".mp4") ? video : photo,
    }),
  );
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () =>
      document.querySelector("#memory-grid").getAttribute("aria-busy") ===
      "false",
  );
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (let n = 1; n <= 9; n++) {
      const gallery = page.locator(`.media-gallery[data-count="${n}"]`).first();
      check((await gallery.locator("[data-media-index]").count()) === n);
      if (n > 1) {
        const columns = n === 2 || n === 4 ? 2 : 3;
        check(
          await gallery.evaluate(
            (g, expected) =>
              getComputedStyle(g).gridTemplateColumns.split(" ").length ===
              expected,
            columns,
          ),
        );
        check(
          await gallery
            .locator(".card-media")
            .evaluateAll((items) =>
              items.every(
                (item) =>
                  Math.abs(
                    item.getBoundingClientRect().width -
                      item.getBoundingClientRect().height,
                  ) < 1,
              ),
            ),
        );
      }
      check(
        await gallery
          .locator("img")
          .evaluateAll((images) =>
            images.every(
              (image) => getComputedStyle(image).objectFit === "contain",
            ),
          ),
      );
    }
    check(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".card-media img").evaluateAll(async (images) => {
    await Promise.all(
      images.map((image) => {
        image.loading = "eager";
        return image.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              image.addEventListener("load", resolve, { once: true });
              image.addEventListener("error", resolve, { once: true });
            });
      }),
    );
  });
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  check(
    await page
      .locator(".memory-card")
      .evaluateAll((cards) =>
        cards.every((card) => card.getBoundingClientRect().height > 100),
      ),
  );
  await page.screenshot({ path: "preview-gallery-mobile.png", fullPage: true });
  await page.screenshot({ path: "preview-gallery-mobile-top.png" });
  const nine = page.locator('.media-gallery[data-count="9"]');
  await nine.locator('[data-media-index="4"]').tap();
  await page.locator("#lightbox-content img").waitFor();
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "5 / 9",
  );
  check(
    (await page.locator("#lightbox-content img").getAttribute("src")).endsWith(
      "9-5.jpg",
    ),
  );
  const cdp = await context.newCDPSession(page);
  async function swipe(x1, y1, x2, y2) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: x1, y: y1 }],
    });
    for (let i = 1; i <= 6; i++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x: x1 + ((x2 - x1) * i) / 6, y: y1 + ((y2 - y1) * i) / 6 },
        ],
      });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  await swipe(295, 370, 80, 370);
  await page.waitForFunction(
    () =>
      document.querySelector("#lightbox-caption span").textContent === "6 / 9",
  );
  checks++;
  check(await page.locator("#lightbox-dialog").evaluate((d) => d.open));
  await swipe(80, 370, 295, 370);
  await page.waitForFunction(
    () =>
      document.querySelector("#lightbox-caption span").textContent === "5 / 9",
  );
  checks++;
  await swipe(180, 360, 185, 465);
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "5 / 9",
  );
  await swipe(180, 365, 190, 365);
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "5 / 9",
  );
  check(await page.evaluate(() => Math.abs(visualViewport.scale - 1) < 0.01));
  // Desktop dragging, buttons, keyboard, wrapping and exact thumbnail selection.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.mouse.move(850, 450);
  await page.mouse.down();
  await page.mouse.move(600, 450, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(
    () =>
      document.querySelector("#lightbox-caption span").textContent === "6 / 9",
  );
  checks++;
  await page.keyboard.press("ArrowLeft");
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "5 / 9",
  );
  await page.keyboard.press("ArrowRight");
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "6 / 9",
  );
  await page.keyboard.press("Escape");
  await page.locator("#lightbox-dialog").waitFor({ state: "hidden" });
  await nine.locator('[data-media-index="8"]').click();
  await page.keyboard.press("ArrowRight");
  check(
    (await page.locator("#lightbox-caption span").textContent()) === "1 / 9",
  );
  await page.locator(".lightbox-close").click();
  const single = page.locator(".gallery-single").first();
  await single.locator(".card-media").click();
  check((await page.locator(".lightbox-prev,.lightbox-next").count()) === 0);
  await page.keyboard.press("Escape");
  const mixed = page.locator(".memory-card").filter({ hasText: "图片和视频" });
  await mixed.locator('[data-media-index="1"]').click();
  await page
    .locator("#lightbox-content video")
    .evaluate((video) => video.play());
  check(
    await page.locator("#lightbox-content video").evaluate((v) => !v.paused),
  );
  await page.keyboard.press("ArrowLeft");
  check((await page.locator("#lightbox-content video").count()) === 0);
  check((await page.locator("#lightbox-content img").count()) === 1);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    document
      .querySelectorAll(".card-media img")
      .forEach((image) => (image.loading = "eager"));
    scrollTo({ top: 0, behavior: "instant" });
  });
  await page.screenshot({
    path: "preview-gallery-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await nine.locator('[data-media-index="4"]').click();
  await page.screenshot({ path: "preview-gallery-viewer.png" });
  assert.deepEqual(errors, []);
  console.log(
    `Gallery browser checks passed: ${checks}; 1–9 media, 4/6/9 grids, real touch swipes, desktop dragging, exact indices, no page zoom, mixed video playback, keyboard and arrows.`,
  );
} finally {
  await browser.close();
}
