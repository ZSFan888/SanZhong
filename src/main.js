import { requestJson, uploadFile } from "./api.js";
import { createUploadProgress } from "./progress.js";
import { createDialog } from "./dialog.js";
import { notify as toast, busyButton, applyAppearance } from "./ui.js";
import {
  MAX_FILE_SIZE,
  MAX_ATTACHMENTS,
  mediaType,
  MEDIA_TYPES,
} from "../shared/limits.js";

const icons = {
  "book-heart":
    '<path d="M12 7C8.5 4.5 5 4 2.5 5v15c3-1 6-.5 9.5 2 3.5-2.5 6.5-3 9.5-2V5c-2.5-1-6-.5-9.5 2Z"/><path d="M12 7v15M6 10c-2-2-4 1 0 4 4-3 2-6 0-4Zm10 1h3m-3 4h3"/>',
  "arrow-up-right": '<path d="M7 17 17 7M7 7h10v10"/>',
  "arrow-down": '<path d="M12 4v16m-6-6 6 6 6-6"/>',
  "pen-line":
    '<path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 5ZM12 21h9"/>',
  image:
    '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  video:
    '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 9 5-3v12l-5-3"/>',
  text: '<path d="M5 5h14M5 10h14M5 15h10M5 20h6"/>',
  "arrow-down-wide-narrow":
    '<path d="M4 4v16m-3-3 3 3 3-3M10 5h11M10 10h8M10 15h5M10 20h2"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "chevron-left": '<path d="m15 6-6 6 6 6"/>',
  "chevron-right": '<path d="m9 6 6 6-6 6"/>',
  heart:
    '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  play: '<path d="m8 4 13 8-13 8Z"/>',
  "image-plus":
    '<path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7M16 5h6M19 2v6"/><circle cx="8" cy="8" r="1.5"/><path d="m21 16-5-5L5 21"/>',
  sparkles:
    '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4"/>',
  flower:
    '<path d="M12 8c-7-9-11 1-4 4-9 7 1 11 4 4 7 9 11-1 4-4 9-7-1-11-4-4Z"/><circle cx="12" cy="12" r="2.4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.01"/>',
};

const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.heart}</svg>`;
function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((element) => {
    element.innerHTML = icon(element.dataset.icon);
    if (element.tagName === "SPAN") element.classList.add("icon-wrap");
    element.removeAttribute("data-icon");
  });
}
hydrateIcons();

const grid = document.querySelector("#memory-grid");
const composer = document.querySelector("#composer-dialog");
const lightbox = document.querySelector("#lightbox-dialog");
const announcement = document.querySelector("#announcement");
const announcementWindow = createDialog(announcement);
let announcementKey = "";
document
  .querySelector("#close-announcement")
  .addEventListener("click", () => void announcementWindow.close());
announcement.addEventListener("dialog-closing", () => {
  try {
    localStorage.setItem("sanzhong-dismissed-announcement", announcementKey);
  } catch {}
});
const detail = document.querySelector("#detail-dialog");
const detailWindow = createDialog(detail);
document
  .querySelector("#close-detail")
  .addEventListener("click", () => void detailWindow.close());
const form = document.querySelector("#memory-form");
const nicknameInput = document.querySelector("#nickname");
const textInput = document.querySelector("#memory-text");
const fileInput = document.querySelector("#media-input");
const errorMessage = document.querySelector("#form-error");
const attachmentGrid = document.querySelector("#attachment-grid");
const uploadProgress = createUploadProgress(
  document.querySelector("#upload-progress"),
);
let posts = [];
let nextCursor = null;
let loading = false;
let loadVersion = 0;
let submitting = false;
const composerWindow = createDialog(composer, { canClose: () => !submitting });
const lightboxWindow = createDialog(lightbox, { closeOnSurface: true });
let pendingPostId = null;
let pendingFingerprint = "";
const uploadedFiles = new Map();
let selectedFiles = [];
let mediaUrls = [];
let sort = "newest";
let lightboxItems = [];
let lightboxIndex = 0;
let lightboxAuthor = "";
let siteConfig = {
  showDates: true,
  showLikes: true,
  publishingEnabled: true,
  allowImages: true,
  allowVideos: true,
};
let maxFileSize = MAX_FILE_SIZE,
  maxAttachments = MAX_ATTACHMENTS;
const cardLayoutObserver = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const rows = Math.ceil((target.offsetHeight + 24) / 4);
    target.style.gridRowEnd = `span ${rows}`;
    const text = target.querySelector(".card-text");
    const expand = target.querySelector("[data-expand]");
    if (text && expand && text.classList.contains("is-collapsed"))
      expand.hidden = text.scrollHeight <= text.clientHeight + 1;
  }
});
function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
}

function dateLabel(post) {
  const elapsed = Date.now() - post.createdAt;
  if (elapsed < 60000) return "刚刚留下";
  if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)} 分钟前`;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(post.createdAt);
}

function mediaMarkup(post, loading = true) {
  if (!post.media.length) return "";
  return `<div class="media-gallery ${post.media.length === 1 ? "gallery-single" : "gallery-grid"}" data-count="${post.media.length}" style="--gallery-columns:${post.media.length === 2 || post.media.length === 4 ? 2 : 3}">${post.media.map((item, i) => `<div class="card-media ${loading ? "is-loading" : ""}" role="button" tabindex="0" data-view="${post.id}" data-media-index="${i}" aria-label="查看第 ${i + 1} 个片段">${loading ? '<span class="media-loader spinner" aria-hidden="true"></span>' : ""}${item.type === "video" ? `<video src="${escapeHtml(item.url)}#t=0.1" preload="metadata" muted playsinline></video><span class="video-play">${icon("play")}</span>` : `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(post.nickname)}分享的第 ${i + 1} 张照片" loading="${loading ? "lazy" : "eager"}" />`}</div>`).join("")}</div>`;
}

function openDetail(id) {
  if (detail.open || detailWindow.closing) return;
  const post = posts.find((item) => item.id === id);
  if (!post) return;
  const device = post.device;
  document.querySelector("#detail-content").innerHTML =
    `<div class="detail-author"><strong>${escapeHtml(post.nickname)}</strong><code class="post-hash">#${escapeHtml(post.shortHash || post.id.slice(0, 6))}</code>${siteConfig.showDates ? `<time>${escapeHtml(new Date(post.createdAt).toLocaleString("zh-CN"))}</time>` : ""}</div>${post.text ? `<p class="detail-text">${escapeHtml(post.text)}</p>` : ""}${mediaMarkup(post, false)}<dl class="device-info"><div><dt>设备</dt><dd>${escapeHtml(device?.type || "未记录")}</dd></div><div><dt>系统</dt><dd>${escapeHtml(device?.os || "未记录")}</dd></div><div><dt>浏览器</dt><dd>${escapeHtml(device?.browser || "未记录")}</dd></div></dl>`;
  detailWindow.open();
}
detail.addEventListener("close", () => {
  if (!detail.open) document.querySelector("#detail-content").replaceChildren();
});
detail.addEventListener("click", (event) => {
  const media = event.target.closest("[data-view]");
  if (media) openLightbox(media.dataset.view, Number(media.dataset.mediaIndex));
});
detail.addEventListener("keydown", (event) => {
  if (
    (event.key === "Enter" || event.key === " ") &&
    event.target.matches("[data-view]")
  ) {
    event.preventDefault();
    openLightbox(
      event.target.dataset.view,
      Number(event.target.dataset.mediaIndex),
    );
  }
});

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}
function renderRecords(config) {
  const root = document.querySelector("#footer-records");
  root.replaceChildren();
  for (const [number, href, police, logo] of [
    [config.icpNumber, config.icpUrl, false, config.icpLogoUrl],
    [config.policeNumber, config.policeUrl, true, config.policeLogoUrl],
  ]) {
    if (!number || !httpsUrl(href)) continue;
    const link = document.createElement("a");
    link.href = httpsUrl(href);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "record-link";
    {
      const mark = document.createElement("span");
      mark.className = "record-mark";
      mark.innerHTML = police
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5Z"/><path d="m8 12 3 3 5-6"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8m-8 4h5"/></svg>';
      link.append(mark);
      if (httpsUrl(logo)) {
        const image = document.createElement("img");
        image.src = httpsUrl(logo);
        image.alt = police ? "公安备案" : "ICP 备案";
        image.referrerPolicy = "no-referrer";
        image.loading = "lazy";
        image.addEventListener("load", () => {
          mark.hidden = true;
        });
        image.addEventListener("error", () => image.remove());
        link.append(image);
      }
    }
    link.append(document.createTextNode(number));
    root.append(link);
  }
  root.hidden = !root.childElementCount;
}

function renderCards() {
  cardLayoutObserver.disconnect();
  if (!posts.length) {
    grid.innerHTML = `<div class="empty-state"><span class="empty-flower">✧</span><strong>这一页，等你来写</strong><p>留下一张照片、一段视频，或一句想说的话。</p>${siteConfig.publishingEnabled ? '<button class="button button-primary" data-empty-publish>发布</button>' : ""}</div>`;
    return;
  }
  grid.innerHTML = posts
    .map((post, index) => {
      const liked = post.liked;
      const name = escapeHtml(post.nickname);
      const textOnly = !post.media.length;
      return `<article class="memory-card ${textOnly ? "text-card" : ""}" data-post-id="${post.id}" tabindex="0" aria-label="查看${name}的回忆详情" style="animation-delay:${Math.min(index * 45, 270)}ms">${mediaMarkup(post)}<div class="card-body"><div class="card-author"><span class="avatar avatar-${post.color || "green"}">${escapeHtml(Array.from(post.nickname)[0])}</span><div class="author-copy"><strong>${name}</strong>${siteConfig.showDates ? `<time datetime="${new Date(post.createdAt).toISOString()}">${dateLabel(post)}</time>` : ""}</div></div>${textOnly ? '<span class="quote-mark" aria-hidden="true">“</span>' : ""}${post.text ? `<p class="card-text is-collapsed" id="text-${post.id}">${escapeHtml(post.text)}</p><button class="expand-text" data-expand aria-expanded="false" aria-controls="text-${post.id}" hidden>展开</button>` : ""}<div class="card-footer"><button class="card-tag detail-link" data-detail="${post.id}">详情${post.media.length ? ` · ${post.media.length} 个片段` : ""}</button>${siteConfig.showLikes ? `<button class="like-button ${liked ? "liked" : ""}" data-like="${post.id}" aria-label="喜欢${name}的回忆" aria-pressed="${liked}">${icon("heart")}<span>${post.likes}</span></button>` : ""}</div></div></article>`;
    })
    .join("");
  grid
    .querySelectorAll(".memory-card")
    .forEach((card) => cardLayoutObserver.observe(card));
  grid
    .querySelectorAll(".card-media img,.card-media video")
    .forEach((media) => {
      const ready = () => media.parentElement.classList.remove("is-loading");
      const failed = () => {
        ready();
        media.parentElement.classList.add("media-error");
        media.parentElement.setAttribute("aria-label", "加载失败，点击重试");
      };
      media.addEventListener(
        media.tagName === "IMG" ? "load" : "loadedmetadata",
        ready,
        { once: true },
      );
      media.addEventListener("error", failed, { once: true });
      if (media.tagName === "IMG" && media.complete) {
        if (media.naturalWidth) ready();
        else failed();
      } else if (media.tagName === "VIDEO" && media.readyState >= 1) ready();
    });
}

function openComposer() {
  if (composer.open || composerWindow.closing) return;
  if (!siteConfig.publishingEnabled) {
    toast("发布已暂停。");
    return;
  }
  try {
    nicknameInput.value = localStorage.getItem("our-year-nickname") || "";
  } catch {
    /* A nickname can still be entered manually. */
  }
  errorMessage.textContent = "";
  composerWindow.open();
  requestAnimationFrame(() => {
    if (!composer.open || composerWindow.closing) return;
    (matchMedia("(max-width: 690px)").matches
      ? document.querySelector(".close-dialog")
      : nicknameInput.value
        ? textInput
        : nicknameInput
    ).focus();
  });
}
document
  .querySelectorAll("[data-open-composer]")
  .forEach((button) => button.addEventListener("click", openComposer));
document.querySelector(".close-dialog").addEventListener("click", () => {
  void composerWindow.close();
});
window.addEventListener("beforeunload", (event) => {
  if (submitting) {
    event.preventDefault();
    event.returnValue = "";
  }
});

lightbox.addEventListener("close", () => {
  if (!lightbox.open)
    document.querySelector("#lightbox-content").replaceChildren();
});

nicknameInput.addEventListener("input", () => {
  try {
    localStorage.setItem("our-year-nickname", nicknameInput.value);
  } catch {
    /* The form remains usable if localStorage is unavailable. */
  }
});
document
  .querySelector("#choose-files")
  .addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  addFiles(Array.from(fileInput.files));
  fileInput.value = "";
});

function addFiles(files) {
  if (submitting) return;
  const messages = [];
  for (const file of files) {
    if (!mediaType(file)) {
      messages.push(
        "支持 JPG、PNG、GIF、WebP、AVIF 图片和 MP4、WebM、MOV 视频。",
      );
      continue;
    }
    const type = MEDIA_TYPES[mediaType(file)];
    if (type === "image" ? !siteConfig.allowImages : !siteConfig.allowVideos) {
      messages.push("暂不允许添加此类型文件。");
      continue;
    }
    if (file.size > maxFileSize) {
      messages.push(`「${file.name}」超过 ${maxFileSize / 1024 / 1024} MB。`);
      continue;
    }
    if (selectedFiles.length >= maxAttachments) {
      messages.push(`每条最多添加 ${maxAttachments} 个文件。`);
      break;
    }
    if (!file.size) {
      messages.push(`「${file.name}」是空文件。`);
      continue;
    }
    selectedFiles.push(file);
  }
  errorMessage.textContent = [...new Set(messages)].join(" ");
  renderAttachments();
}

function renderAttachments() {
  mediaUrls.forEach((url) => URL.revokeObjectURL(url));
  mediaUrls = selectedFiles.map((file) => URL.createObjectURL(file));
  attachmentGrid.innerHTML = selectedFiles
    .map(
      (file, index) =>
        `<div class="attachment">${MEDIA_TYPES[mediaType(file)] === "image" ? `<img src="${mediaUrls[index]}" alt="${escapeHtml(file.name)}" />` : `<video src="${mediaUrls[index]}#t=0.1" preload="metadata" muted playsinline></video><span>${icon("video")}</span>`}<button type="button" data-remove="${index}" aria-label="移除${escapeHtml(file.name)}">${icon("x")}</button></div>`,
    )
    .join("");
}
attachmentGrid.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove]");
  if (!remove) return;
  if (submitting) return;
  uploadedFiles.delete(selectedFiles[Number(remove.dataset.remove)]);
  selectedFiles.splice(Number(remove.dataset.remove), 1);
  renderAttachments();
});

const uploadArea = document.querySelector("#upload-area");
for (const eventName of ["dragenter", "dragover"])
  uploadArea.addEventListener(eventName, (event) => {
    event.preventDefault();
    uploadArea.classList.add("dragging");
  });
uploadArea.addEventListener("dragleave", (event) => {
  if (!uploadArea.contains(event.relatedTarget))
    uploadArea.classList.remove("dragging");
});
uploadArea.addEventListener("drop", (event) => {
  event.preventDefault();
  uploadArea.classList.remove("dragging");
  addFiles(Array.from(event.dataTransfer.files));
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting || composerWindow.closing) return;
  const nickname = nicknameInput.value.trim();
  const text = textInput.value.trim();
  if (!nickname) {
    errorMessage.textContent = "请输入昵称。";
    nicknameInput.focus();
    return;
  }
  if (!text && !selectedFiles.length) {
    errorMessage.textContent = "写一句话，或添加一张照片、一段视频吧。";
    textInput.focus();
    return;
  }
  const fingerprint = JSON.stringify([
    nickname,
    text,
    selectedFiles.map((file) => [file.name, file.size, file.lastModified]),
  ]);
  if (fingerprint !== pendingFingerprint) {
    pendingPostId = crypto.randomUUID();
    pendingFingerprint = fingerprint;
  }
  submitting = true;
  const controls = [...form.querySelectorAll("input,textarea,button")];
  controls.forEach((control) => (control.disabled = true));
  const submit = document.querySelector("#submit-memory");
  busyButton(submit, "发布中");
  const progress = document.querySelector("#upload-progress");
  const progressLabel = document.querySelector("#upload-progress-label");
  uploadProgress.reset();
  progress.hidden = selectedFiles.length === 0;
  errorMessage.textContent = "";
  let completed = 0;
  const totalBytes = selectedFiles.reduce((sum, file) => sum + file.size, 0);
  try {
    const mediaIds = [];
    for (const [index, file] of selectedFiles.entries()) {
      progressLabel.textContent = `正在上传第 ${index + 1} / ${selectedFiles.length} 个附件`;
      let uploaded = uploadedFiles.get(file);
      if (!uploaded) {
        uploaded = await uploadFile(file, mediaType(file), (fraction) => {
          uploadProgress.set(
            ((completed + file.size * fraction) / totalBytes) * 95,
          );
        });
        uploadedFiles.set(file, uploaded);
      }
      completed += file.size;
      uploadProgress.set(totalBytes ? (completed / totalBytes) * 95 : 0);
      mediaIds.push(uploaded.id);
    }
    progressLabel.textContent = "正在保存这段回忆…";
    await requestJson("/api/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: pendingPostId, nickname, text, mediaIds }),
    });
    if (totalBytes) await uploadProgress.finish();
    try {
      localStorage.setItem("our-year-nickname", nickname);
    } catch {}
    textInput.value = "";
    selectedFiles = [];
    uploadedFiles.clear();
    pendingPostId = null;
    pendingFingerprint = "";
    renderAttachments();
    sort = siteConfig.defaultSort || "newest";
    submitting = false;
    await composerWindow.close();
    document.querySelector("#memories").scrollIntoView({ behavior: "smooth" });
    toast("已发布。");
    await loadPosts();
  } catch (error) {
    errorMessage.textContent = error.message;
  } finally {
    submitting = false;
    controls.forEach((control) => (control.disabled = false));
    progress.hidden = true;
    uploadProgress.reset();
    progressLabel.textContent = "";
    submit.textContent = "发布";
    submit.removeAttribute("aria-busy");
  }
});

document
  .querySelector("#load-more")
  .addEventListener("click", () => loadPosts(true));
document
  .querySelector("#retry-load")
  .addEventListener("click", () => loadPosts());
async function loadPosts(append = false) {
  if (append && (loading || !nextCursor)) return;
  const version = ++loadVersion;
  loading = true;
  grid.setAttribute("aria-busy", "true");
  const more = document.querySelector("#load-more");
  more.disabled = true;
  document.querySelector("#feed-error").hidden = true;
  if (!append) {
    posts = [];
    grid.innerHTML = `<div class="loading-label"><span class="spinner"></span>正在加载回忆</div>${Array.from({ length: 4 }, (_, i) => `<div class="skeleton-card" aria-hidden="true"><div class="skeleton-image" style="height:${180 + (i % 2) * 70}px"></div><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>`).join("")}`;
  }
  try {
    const params = new URLSearchParams({ sort });
    if (append) params.set("cursor", nextCursor);
    const result = await requestJson("/api/memories?" + params);
    if (version !== loadVersion) return;
    const known = new Set(posts.map((post) => post.id));
    posts = append
      ? [...posts, ...result.posts.filter((post) => !known.has(post.id))]
      : result.posts;
    nextCursor = result.nextCursor;
    renderCards();
    more.hidden = !nextCursor;
  } catch (error) {
    if (version !== loadVersion) return;
    document.querySelector("#feed-error-text").textContent = error.message;
    document.querySelector("#feed-error").hidden = false;
    if (!append) grid.innerHTML = "";
  } finally {
    if (version === loadVersion) {
      loading = false;
      grid.setAttribute("aria-busy", "false");
      more.disabled = false;
    }
  }
}

grid.addEventListener("click", async (event) => {
  if (event.target.closest("[data-empty-publish]")) {
    openComposer();
    return;
  }
  const expand = event.target.closest("[data-expand]");
  if (expand) {
    const text = expand.previousElementSibling;
    const collapsed = text.classList.toggle("is-collapsed");
    expand.textContent = collapsed ? "展开" : "收起";
    expand.setAttribute("aria-expanded", String(!collapsed));
    return;
  }
  const likeButton = event.target.closest("[data-like]");
  if (likeButton) {
    const post = posts.find((item) => item.id === likeButton.dataset.like);
    if (!post) return;
    likeButton.disabled = true;
    try {
      const result = await requestJson("/api/memories/" + post.id + "/like", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ liked: !post.liked }),
      });
      post.liked = result.liked;
      post.likes = result.likes;
      likeButton.classList.toggle("liked", post.liked);
      likeButton.setAttribute("aria-pressed", String(post.liked));
      likeButton.querySelector("span").textContent = post.likes;
    } catch (error) {
      toast(error.message);
    } finally {
      likeButton.disabled = false;
    }
    return;
  }
  const media = event.target.closest("[data-view]");
  if (media) {
    if (media.classList.contains("media-error")) {
      const content = media.querySelector("img,video");
      media.classList.remove("media-error");
      media.classList.add("is-loading");
      content.addEventListener(
        content.tagName === "IMG" ? "load" : "loadedmetadata",
        () => media.classList.remove("is-loading"),
        { once: true },
      );
      content.addEventListener(
        "error",
        () => {
          media.classList.remove("is-loading");
          media.classList.add("media-error");
        },
        { once: true },
      );
      if (content.tagName === "IMG") content.src = content.src;
      else content.load();
    } else openLightbox(media.dataset.view, Number(media.dataset.mediaIndex));
    return;
  }
  const card = event.target.closest("[data-post-id]");
  if (card && !window.getSelection()?.toString())
    openDetail(card.dataset.postId);
});
grid.addEventListener("keydown", (event) => {
  if (
    (event.key === "Enter" || event.key === " ") &&
    event.target.matches("[data-post-id]")
  ) {
    event.preventDefault();
    openDetail(event.target.dataset.postId);
    return;
  }
  if (
    (event.key === "Enter" || event.key === " ") &&
    event.target.matches("[data-view]")
  ) {
    event.preventDefault();
    openLightbox(
      event.target.dataset.view,
      Number(event.target.dataset.mediaIndex),
    );
  }
});

function openLightbox(id, mediaIndex = 0) {
  if (lightbox.open || lightboxWindow.closing) return;
  const post = posts.find((item) => item.id === id);
  if (!post) return;
  lightboxItems = post.media;
  lightboxAuthor = post.nickname;
  lightboxIndex = mediaIndex;
  renderLightbox();
  lightboxWindow.open();
}
function renderLightbox(direction = 0) {
  const media = lightboxItems[lightboxIndex];
  const element = document.createElement(
    media.type === "image" ? "img" : "video",
  );
  element.src = media.url;
  if (media.type === "video") {
    element.controls = true;
    element.playsInline = true;
    element.autoplay = true;
  } else element.alt = `${lightboxAuthor}分享的第 ${lightboxIndex + 1} 张照片`;
  element.draggable = false;
  element.addEventListener("click", (event) => event.stopPropagation());
  const content = document.querySelector("#lightbox-content");
  content.replaceChildren(element);
  content.style.removeProperty("transform");
  content.classList.remove("is-dragging", "slide-next", "slide-prev");
  if (direction) {
    void content.offsetWidth;
    content.classList.add(direction > 0 ? "slide-next" : "slide-prev");
  }
  document.querySelector("#lightbox-caption").innerHTML =
    `${escapeHtml(lightboxAuthor)}的回忆<span>${lightboxIndex + 1} / ${lightboxItems.length}</span>`;
}
function moveLightbox(direction) {
  if (!lightbox.open || lightboxWindow.closing || lightboxItems.length < 2)
    return;
  lightboxIndex =
    (lightboxIndex + direction + lightboxItems.length) % lightboxItems.length;
  renderLightbox(direction);
}
document
  .querySelector(".lightbox-close")
  .addEventListener("click", () => void lightboxWindow.close());
lightbox.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    moveLightbox(-1);
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    moveLightbox(1);
  }
});

const viewerContent = document.querySelector("#lightbox-content");
viewerContent.addEventListener("click", (event) => {
  if (event.target === viewerContent) void lightboxWindow.close();
});
let swipe = null,
  suppressViewerClickUntil = 0;
function resetSwipe() {
  if (swipe && lightbox.hasPointerCapture(swipe.id))
    lightbox.releasePointerCapture(swipe.id);
  swipe = null;
  viewerContent.classList.remove("is-dragging");
  viewerContent.style.removeProperty("transform");
}
lightbox.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary) {
    resetSwipe();
    return;
  }
  if (
    lightboxWindow.closing ||
    lightboxItems.length < 2 ||
    event.button !== 0 ||
    event.target.closest("button, .lightbox-caption")
  )
    return;
  // Preserve the native video's seek bar, volume and full-screen controls.
  if (
    event.target.tagName === "VIDEO" &&
    event.clientY > event.target.getBoundingClientRect().bottom - 65
  )
    return;
  swipe = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    dx: 0,
    started: performance.now(),
    dragging: false,
  };
});
lightbox.addEventListener("pointermove", (event) => {
  if (!swipe || event.pointerId !== swipe.id) return;
  const dx = event.clientX - swipe.x,
    dy = event.clientY - swipe.y;
  if (!swipe.dragging && Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
    resetSwipe();
    return;
  }
  if (
    !swipe.dragging &&
    Math.abs(dx) > 8 &&
    Math.abs(dx) > Math.abs(dy) * 1.2
  ) {
    swipe.dragging = true;
    lightbox.setPointerCapture(event.pointerId);
    viewerContent.classList.remove("slide-next", "slide-prev");
    viewerContent.classList.add("is-dragging");
  }
  swipe.dx = dx;
  if (swipe.dragging) {
    event.preventDefault();
    viewerContent.style.transform = `translateX(${Math.max(-160, Math.min(160, dx * 0.55))}px)`;
  }
});
lightbox.addEventListener("pointerup", (event) => {
  if (!swipe || event.pointerId !== swipe.id) return;
  const { dx, started, dragging } = swipe;
  resetSwipe();
  if (!dragging) return;
  suppressViewerClickUntil = performance.now() + 400;
  const threshold = Math.min(70, Math.max(35, innerWidth * 0.12));
  if (
    Math.abs(dx) >= threshold ||
    (Math.abs(dx) >= 22 && performance.now() - started < 250)
  )
    moveLightbox(dx < 0 ? 1 : -1);
});
lightbox.addEventListener("pointercancel", resetSwipe);
lightbox.addEventListener("close", resetSwipe);
lightbox.addEventListener("dialog-closing", () => {
  resetSwipe();
  viewerContent.classList.remove("slide-next", "slide-prev");
  viewerContent.querySelectorAll("video").forEach((video) => video.pause());
});
lightbox.addEventListener(
  "click",
  (event) => {
    if (
      performance.now() < suppressViewerClickUntil &&
      !event.target.closest("button")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

try {
  const config = await requestJson("/api/config");
  if (!config.initialized) location.replace("/admin");
  else {
    siteConfig = config;
    applyAppearance(config);
    sort = config.defaultSort || "newest";
    maxFileSize = config.maxFileSize;
    maxAttachments = config.maxAttachments;
    document.title = config.siteTitle;
    document.querySelector("#wall-title").textContent = config.wallTitle;
    document.querySelector(".footer-brand").textContent = config.siteTitle;
    document.querySelector("#footer-text").textContent = config.footerText;
    document.querySelector(".site-footer").hidden = !config.showFooter;
    document.querySelector("#announcement-title").textContent =
      config.announcementTitle || "公告";
    document.querySelector("#announcement-content").textContent =
      config.announcement || "";
    announcementKey = JSON.stringify([
      config.announcementTitle || "公告",
      config.announcement || "",
    ]);
    let dismissed = false;
    try {
      dismissed =
        localStorage.getItem("sanzhong-dismissed-announcement") ===
        announcementKey;
    } catch {}
    if (
      config.announcementEnabled !== false &&
      config.announcement &&
      !dismissed
    )
      announcementWindow.open();
    renderRecords(config);
    document
      .querySelectorAll("[data-open-composer]")
      .forEach((button) => (button.hidden = !config.publishingEnabled));
    document.querySelector("#wall-subtitle").textContent =
      config.publishingEnabled
        ? "把照片、片段和想说的话，留在这里。"
        : "发布暂时暂停，回忆一直都在。";
    textInput.maxLength = config.maxTextLength;
    document.querySelector("#upload-area").hidden =
      !config.allowImages && !config.allowVideos;
    document.querySelector("#upload-hint").textContent =
      `最多 ${maxAttachments} 个，每个 ${maxFileSize / 1024 / 1024} MB`;
    await loadPosts();
  }
} catch (error) {
  document.querySelector("#feed-error-text").textContent = error.message;
  document.querySelector("#feed-error").hidden = false;
  grid.setAttribute("aria-busy", "false");
}

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) mediaUrls.forEach((url) => URL.revokeObjectURL(url));
});
