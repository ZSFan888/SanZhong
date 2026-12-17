import { requestJson } from "./api.js";
import { notify, busyButton, applyAppearance } from "./ui.js";
import { createDialog } from "./dialog.js";
const $ = (selector) => document.querySelector(selector);
let deleteTarget = null;
const deleteWindow = createDialog($("#delete-dialog"));
$("#cancel-delete").addEventListener("click", () => void deleteWindow.close());
$("#delete-dialog").addEventListener("close", () => {
  if (!$("#delete-dialog").open) deleteTarget = null;
});
$("#confirm-delete").addEventListener("click", async () => {
  if (!deleteTarget || deleteWindow.closing) return;
  const { post, row, remove } = deleteTarget;
  await deleteWindow.close();
  action(remove, async () => {
    const result = await requestJson(`/api/admin/memories/${post.id}`, {
      method: "DELETE",
    });
    if (result.attachments) {
      for (const attachment of result.attachments)
        await requestJson(
          `/api/admin/memories/${post.id}?attachment=${attachment}`,
          { method: "DELETE" },
        );
      await requestJson(`/api/admin/memories/${post.id}`, { method: "DELETE" });
    }
    row.remove();
    navigator.serviceWorker?.controller?.postMessage({
      type: "remove-media",
      urls: post.media.map((file) => file.url),
    });
    status("");
    notify("已删除");
  });
});
const fieldMap = {
  siteTitle: "site-title",
  wallTitle: "wall-title",
  storageProvider: "storage-provider",
  webdavUrl: "webdav-url",
  webdavUsername: "webdav-username",
  webdavPassword: "webdav-password",
  ossRegion: "oss-region",
  ossBucket: "oss-bucket",
  ossAccessKeyId: "oss-access-key-id",
  ossAccessKeySecret: "oss-access-key-secret",
  ossPrefix: "oss-prefix",
  maxFileMiB: "max-file",
  maxAttachments: "max-attachments",
  postsPer10Min: "posts-limit",
  uploadsPer10Min: "uploads-limit",
  uploadMiBPerDay: "daily-limit",
  likesPerMinute: "likes-limit",
  announcement: "announcement",
  announcementTitle: "announcement-title",
  announcementEnabled: "announcement-enabled",
  footerText: "footer-text",
  icpNumber: "icp-number",
  icpUrl: "icp-url",
  icpLogoUrl: "icp-logo-url",
  policeNumber: "police-number",
  policeUrl: "police-url",
  policeLogoUrl: "police-logo-url",
  accentTheme: "accent-theme",
  defaultSort: "default-sort",
  glassOpacity: "glass-opacity",
  glassBlur: "glass-blur",
  desktopColumns: "desktop-columns",
  mobileColumns: "mobile-columns",
  pageSize: "page-size",
  maxTextLength: "max-text-length",
  animationsEnabled: "animations-enabled",
  showDates: "show-dates",
  showLikes: "show-likes",
  showFooter: "show-footer",
  publishingEnabled: "publishing-enabled",
  allowImages: "allow-images",
  allowVideos: "allow-videos",
};
const numbers = new Set([
  "maxFileMiB",
  "maxAttachments",
  "postsPer10Min",
  "uploadsPer10Min",
  "uploadMiBPerDay",
  "likesPerMinute",
  "glassOpacity",
  "glassBlur",
  "desktopColumns",
  "mobileColumns",
  "pageSize",
  "maxTextLength",
]);
const switches = new Set([
  "announcementEnabled",
  "animationsEnabled",
  "showDates",
  "showLikes",
  "showFooter",
  "publishingEnabled",
  "allowImages",
  "allowVideos",
]);
let initialized = false,
  nextCursor = null,
  settings,
  searchHash = "";
function status(text) {
  $("#status").textContent = text;
}
async function action(button, fn) {
  const original = button.textContent;
  button.disabled = true;
  busyButton(button, original);
  try {
    await fn();
  } catch (error) {
    status(error.message);
  } finally {
    button.disabled = false;
    button.textContent = original;
    button.removeAttribute("aria-busy");
  }
}
function toggleStorage() {
  const dav = $("#storage-provider").value === "webdav";
  $("#webdav-fields").hidden = !dav;
  const provider = $("#storage-provider").value;
  $("#r2-note").hidden = provider !== "r2";
  $("#oss-fields").hidden = provider !== "oss";
}
$("#storage-provider").addEventListener("change", toggleStorage);
function config() {
  return Object.fromEntries(
    Object.entries(fieldMap).map(([key, id]) => [
      key,
      switches.has(key)
        ? $("#" + id).checked
        : numbers.has(key)
          ? Number($("#" + id).value)
          : $("#" + id).value,
    ]),
  );
}
function populate(value) {
  settings = value;
  for (const [key, id] of Object.entries(fieldMap)) {
    if (switches.has(key)) $("#" + id).checked = value[key];
    else
      $("#" + id).value = ["webdavPassword", "ossAccessKeySecret"].includes(key)
        ? ""
        : (value[key] ?? "");
  }
  applyAppearance(value);
  const r2Option = document.querySelector(
    '#storage-provider option[value="r2"]',
  );
  r2Option.hidden = value.platform === "esa";
  r2Option.disabled = value.platform === "esa";
  $("#webdav-password").placeholder = value.webdavPasswordSet
    ? "已保存，留空不修改"
    : "未设置";
  $("#oss-access-key-secret").placeholder = value.ossAccessKeySecretSet
    ? "已保存，留空不修改"
    : "未设置";
  toggleStorage();
}
async function boot() {
  const state = await requestJson("/api/admin/session");
  initialized = state.initialized;
  $("#auth-panel").hidden = state.authenticated;
  $("#dashboard").hidden = !state.authenticated;
  $("#logout").hidden = !state.authenticated;
  $("#auth-title").textContent = initialized ? "管理登录" : "初始化网站";
  $("#auth-description").textContent = initialized
    ? ""
    : "数据库已自动准备好，请设置管理密码。";
  $("#confirm-row").hidden = initialized;
  $("#admin-password").autocomplete = initialized
    ? "current-password"
    : "new-password";
  $("#auth-submit").textContent = initialized ? "登录" : "开始设置";
  if (state.authenticated) {
    populate(await requestJson("/api/admin/settings"));
    await loadPosts();
  }
  status("");
}
$("#auth-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action($("#auth-submit"), async () => {
    const password = $("#admin-password").value;
    if (!initialized && password !== $("#confirm-password").value) {
      status("两次输入的密码不一致。");
      return;
    }
    await requestJson(initialized ? "/api/admin/login" : "/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    $("#auth-form").reset();
    await boot();
    if (!settings.webdavPasswordSet && settings.storageProvider === "webdav")
      status("请填写 WebDAV 信息，测试读写后保存。");
  });
});
$("#settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action($("#save-settings"), async () => {
    populate(
      await requestJson("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config()),
      }),
    );
    status("");
    notify("设置已保存");
  });
});
$("#test-storage").addEventListener("click", () =>
  action($("#test-storage"), async () => {
    $("#storage-result").textContent = "正在测试…";
    try {
      const testId = crypto.randomUUID();
      for (const stage of settings.platform === "esa"
        ? ["write", "read", "delete"]
        : [undefined])
        await requestJson("/api/admin/storage-test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...config(), testId, stage }),
        });
      $("#storage-result").textContent = "读写与删除正常";
    } catch (error) {
      $("#storage-result").textContent = "测试失败";
      throw error;
    }
  }),
);
$("#logout").addEventListener("click", () =>
  action($("#logout"), async () => {
    await requestJson("/api/admin/logout", { method: "POST" });
    location.reload();
  }),
);
$("#password-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(event.submitter, async () => {
    await requestJson("/api/admin/password", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPassword: $("#current-password").value,
        newPassword: $("#new-password").value,
      }),
    });
    $("#password-form").reset();
    status("");
    notify("管理密码已修改");
  });
});
function renderPost(post) {
  const row = document.createElement("article");
  row.className = "post-row";
  const shortHash = document.createElement("code");
  shortHash.className = "post-hash";
  shortHash.textContent = `#${post.shortHash || post.id.slice(0, 6)}`;
  const content = document.createElement("div"),
    author = document.createElement("strong"),
    date = document.createElement("small"),
    text = document.createElement("p"),
    media = document.createElement("div");
  media.className = "post-media";
  author.textContent = post.nickname;
  date.textContent = new Date(post.createdAt).toLocaleString("zh-CN");
  text.textContent = post.text;
  const device = document.createElement("small");
  device.textContent = post.device
    ? `${post.device.type} · ${post.device.os} · ${post.device.browser}`
    : "设备信息未记录";
  for (const file of post.media) {
    const link = document.createElement("a");
    link.href = file.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = file.type === "image" ? "查看图片" : "查看视频";
    media.append(link);
    if (searchHash) {
      const preview = document.createElement(
        file.type === "image" ? "img" : "video",
      );
      preview.src = file.url;
      preview.className = "admin-media-preview";
      if (file.type === "image") {
        preview.alt = "投稿照片";
        preview.loading = "lazy";
      } else {
        preview.controls = true;
        preview.preload = "metadata";
        preview.playsInline = true;
      }
      const container = document.createElement("div");
      container.className = "admin-preview-item";
      if (file.type === "image") {
        const imageLink = link.cloneNode();
        imageLink.append(preview);
        container.append(imageLink);
      } else container.append(preview);
      media.append(container);
    }
  }
  content.append(author, shortHash, date, device, text, media);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "delete-post";
  remove.textContent = "删除";
  remove.addEventListener("click", () => {
    if (deleteWindow.open()) deleteTarget = { post, row, remove };
  });
  row.append(content, remove);
  return row;
}
async function loadPosts(append = false) {
  const params = new URLSearchParams({ sort: "newest" });
  if (searchHash) params.set("hash", searchHash);
  if (append && nextCursor) params.set("cursor", nextCursor);
  const data = await requestJson("/api/admin/memories?" + params);
  if (!append) $("#admin-posts").replaceChildren();
  for (const post of data.posts) $("#admin-posts").append(renderPost(post));
  if (!append && !data.posts.length)
    $("#admin-posts").textContent = searchHash
      ? "没有找到对应投稿。"
      : "暂无投稿。";
  nextCursor = data.nextCursor;
  $("#more-posts").hidden = !nextCursor;
}
$("#post-search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  searchHash = $("#post-search").value.trim().toLowerCase();
  action(event.submitter, () => loadPosts());
});
$("#clear-search").addEventListener("click", (event) => {
  searchHash = "";
  $("#post-search").value = "";
  action(event.currentTarget, () => loadPosts());
});
$("#refresh-posts").addEventListener("click", (event) =>
  action(event.currentTarget, () => loadPosts()),
);
$("#more-posts").addEventListener("click", (event) =>
  action(event.currentTarget, () => loadPosts(true)),
);
await boot().catch((error) => status(error.message));
