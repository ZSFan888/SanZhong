import {
  MAX_NICKNAME_LENGTH,
  MEDIA_TYPES,
  matchesSignature,
} from "../shared/limits.js";
import { createStorage, storageProvider } from "./storage.js";
import { ensureDatabase } from "./database.js";
import { describeDevice } from "../shared/device.js";
import {
  adminRoute,
  readSettings,
  runtimeEnv,
  publicConfig,
  requireAdmin,
} from "./admin.js";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COOKIE = "sanzhong_session";
const DAY = 86400000;
const encoder = new TextEncoder();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
function assert(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}
async function digest(value) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
async function bodyJson(request, max = 16384) {
  assert(
    request.headers.get("Content-Type")?.split(";")[0] === "application/json",
    415,
    "请使用 JSON 提交内容。",
  );
  const data = await boundedBytes(request, max);
  try {
    const value = JSON.parse(new TextDecoder().decode(data));
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Expected object");
    return value;
  } catch {
    throw new HttpError(400, "提交内容格式不正确。");
  }
}
async function boundedBytes(request, max) {
  assert(
    Number(request.headers.get("Content-Length") || 0) <= max,
    413,
    "上传内容超过大小限制。",
  );
  assert(request.body, 400, "没有收到上传内容。");
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) {
        await reader.cancel();
        throw new HttpError(413, "上传内容超过大小限制。");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    reader.releaseLock();
  }
}

function checkOrigin(request, url) {
  assert(request.headers.get("X-SanZhong") === "1", 403, "请从本站提交内容。");
  const origin = request.headers.get("Origin");
  assert(!origin || origin === url.origin, 403, "请从本站提交内容。");
}

async function session(request, env, create = false) {
  const token = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((item) => item.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const id = await digest(token);
    const existing = await env.DB.prepare(
      "SELECT id FROM sessions WHERE id = ? AND expires_at > ?",
    )
      .bind(id, Date.now())
      .first();
    if (existing) return { id, headers: {} };
  }
  if (!create) return { id: "", headers: {} };
  const value = [...crypto.getRandomValues(new Uint8Array(32))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const id = await digest(value);
  await env.DB.prepare("INSERT INTO sessions(id,expires_at) VALUES(?,?)")
    .bind(id, Date.now() + 365 * DAY)
    .run();
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return {
    id,
    headers: {
      "Set-Cookie": `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`,
    },
  };
}

async function rateLimit(env, request, action, limit, period, cost = 1) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const now = Date.now();
  const key = await digest(`${ip}:${action}:${Math.floor(now / period)}`);
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits(id,used,expires_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET used=used+excluded.used WHERE used+excluded.used <= ? RETURNING used",
  )
    .bind(key, cost, now + period * 2, limit)
    .first();
  assert(row && row.used <= limit, 429, "发布得有点快，请稍后再试。");
}

async function cleanup(env) {
  const stale = await env.DB.prepare(
    "SELECT id,storage FROM media WHERE post_id IS NULL AND created_at < ? LIMIT 20",
  )
    .bind(Date.now() - DAY)
    .all();
  for (const row of stale.results) {
    await createStorage(env, row.storage).delete(`uploads/${row.id}`);
    await env.DB.prepare("DELETE FROM media WHERE id = ? AND post_id IS NULL")
      .bind(row.id)
      .run();
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(
      Date.now(),
    ),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(
      Date.now(),
    ),
  ]);
}

async function upload(request, env, ctx, url) {
  assert(env.SITE_CONFIG.publishingEnabled, 403, "发布已暂停。");
  const storage = createStorage(env);
  const mime = request.headers.get("Content-Type")?.split(";")[0].toLowerCase();
  assert(
    MEDIA_TYPES[mime],
    415,
    "支持 JPG、PNG、GIF、WebP、AVIF 图片和 MP4、WebM、MOV 视频。",
  );
  assert(
    MEDIA_TYPES[mime] === "image"
      ? env.SITE_CONFIG.allowImages
      : env.SITE_CONFIG.allowVideos,
    403,
    "暂不允许上传此类型文件。",
  );
  const name = (url.searchParams.get("name") || "未命名附件")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 180);
  const { id: owner, headers } = await session(request, env, true);
  await rateLimit(
    env,
    request,
    "uploads",
    env.SITE_CONFIG.uploadsPer10Min,
    10 * 60000,
  );
  const bytes = await boundedBytes(
    request,
    env.SITE_CONFIG.maxFileMiB * 1024 * 1024,
  );
  assert(bytes.length > 0, 400, "附件为空，请重新选择文件。");
  assert(
    matchesSignature(bytes.subarray(0, 128), mime),
    415,
    "文件内容与格式不符，请选择有效的图片或视频。",
  );
  await rateLimit(
    env,
    request,
    "upload-bytes",
    env.SITE_CONFIG.uploadMiBPerDay * 1024 * 1024,
    DAY,
    bytes.length,
  );
  const id = crypto.randomUUID();
  const key = `uploads/${id}`;
  try {
    await storage.put(key, bytes, mime);
    await env.DB.prepare(
      "INSERT INTO media(id,owner_id,name,mime,size,created_at,storage) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(id, owner, name, mime, bytes.length, Date.now(), storage.provider)
      .run();
  } catch (error) {
    await storage.delete(key).catch(() => {});
    throw error;
  }
  if (!env.DEFER_CLEANUP)
    ctx.waitUntil(
      cleanup(env).catch((error) =>
        console.error("Cleanup failed", error.message),
      ),
    );
  return json(
    { id, type: MEDIA_TYPES[mime], name, size: bytes.length },
    201,
    headers,
  );
}

async function publish(request, env) {
  assert(env.SITE_CONFIG.publishingEnabled, 403, "发布已暂停。");
  const body = await bodyJson(request);
  const nickname =
    typeof body.nickname === "string" ? body.nickname.trim() : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const ids = body.mediaIds;
  assert(UUID.test(body.id || ""), 400, "发布标识无效，请刷新后重试。");
  assert(
    nickname.length > 0 && [...nickname].length <= MAX_NICKNAME_LENGTH,
    400,
    "昵称需要 1～20 个字。",
  );
  assert(
    [...text].length <= env.SITE_CONFIG.maxTextLength,
    400,
    `留言最多 ${env.SITE_CONFIG.maxTextLength} 个字。`,
  );
  assert(
    Array.isArray(ids) &&
      ids.length <= env.SITE_CONFIG.maxAttachments &&
      ids.every((id) => UUID.test(id)) &&
      new Set(ids).size === ids.length,
    400,
    `附件列表不正确，每条最多 ${env.SITE_CONFIG.maxAttachments} 个附件。`,
  );
  assert(text || ids.length, 400, "写一句话，或添加照片、视频吧。");
  const { id: owner, headers } = await session(request, env, true);
  const existing = await env.DB.prepare(
    "SELECT id,owner_id FROM memories WHERE id = ?",
  )
    .bind(body.id)
    .first();
  if (existing) {
    assert(existing.owner_id === owner, 409, "发布标识重复，请刷新后重试。");
    return json({ id: existing.id }, 200, headers);
  }
  await rateLimit(
    env,
    request,
    "posts",
    env.SITE_CONFIG.postsPer10Min,
    10 * 60000,
  );
  const uploaded = ids.length
    ? (
        await env.DB.prepare(
          `SELECT id,mime FROM media WHERE id IN (${ids.map(() => "?").join(",")}) AND owner_id = ? AND post_id IS NULL AND created_at > ?`,
        )
          .bind(...ids, owner, Date.now() - DAY)
          .all()
      ).results
    : [];
  assert(
    uploaded.length === ids.length,
    400,
    "部分附件已过期或不可用，请移除后重新添加。",
  );
  assert(
    uploaded.every((file) =>
      MEDIA_TYPES[file.mime] === "image"
        ? env.SITE_CONFIG.allowImages
        : env.SITE_CONFIG.allowVideos,
    ),
    403,
    "附件包含当前不允许发布的类型。",
  );
  const colors = ["green", "peach", "blue", "yellow", "purple"];
  const conditions = ids.length
    ? ` AND (SELECT COUNT(*) FROM media WHERE id IN (${ids.map(() => "?").join(",")}) AND owner_id = ? AND post_id IS NULL) = ?`
    : "";
  const insert = env.DB.prepare(
    `INSERT INTO memories(id,owner_id,nickname,text,color,created_at,has_image,has_video,device_info) SELECT ?,?,?,?,?,?,?,?,? WHERE 1=1${conditions}`,
  ).bind(
    body.id,
    owner,
    nickname,
    text,
    colors[crypto.getRandomValues(new Uint8Array(1))[0] % colors.length],
    Date.now(),
    Number(uploaded.some((item) => MEDIA_TYPES[item.mime] === "image")),
    Number(uploaded.some((item) => MEDIA_TYPES[item.mime] === "video")),
    JSON.stringify(describeDevice(request.headers.get("User-Agent") || "")),
    ...(ids.length ? [...ids, owner, ids.length] : []),
  );
  const statements = [
    insert,
    ...ids.map((id, index) =>
      env.DB.prepare(
        "UPDATE media SET post_id = ?, position = ? WHERE id = ? AND owner_id = ? AND post_id IS NULL AND EXISTS(SELECT 1 FROM memories WHERE id = ? AND owner_id = ?)",
      ).bind(body.id, index, id, owner, body.id, owner),
    ),
  ];
  const result = await env.DB.batch(statements);
  assert(result[0].meta.changes === 1, 409, "附件已被使用，请重新添加后发布。");
  return json({ id: body.id }, 201, headers);
}

async function list(request, env, url) {
  const shortHash = url.searchParams.get("hash")?.toLowerCase() || "";
  if (shortHash) {
    await requireAdmin(request, env);
    assert(
      /^[a-f0-9]{6}$/.test(shortHash),
      400,
      "请输入 6 位投稿编号（0–9、a–f）。",
    );
  }
  const type = url.searchParams.get("type") || "all";
  const sort = url.searchParams.get("sort") || env.SITE_CONFIG.defaultSort;
  const pageSize = env.SITE_CONFIG.pageSize;
  assert(
    ["all", "image", "video", "text"].includes(type) &&
      ["newest", "oldest", "liked"].includes(sort),
    400,
    "筛选条件不正确。",
  );
  const { id: owner, headers: sessionHeaders } = await session(
    request,
    env,
    true,
  );
  const conditions = [];
  const args = [];
  if (shortHash) {
    conditions.push("substr(id, 1, 6) = ?");
    args.push(shortHash);
  }
  if (type === "image") conditions.push("has_image = 1");
  if (type === "video") conditions.push("has_video = 1");
  if (type === "text") conditions.push("has_image = 0 AND has_video = 0");
  const score = sort === "liked" ? "likes" : "created_at";
  const order = sort === "oldest" ? "ASC" : "DESC";
  const comparison = sort === "oldest" ? ">" : "<";
  const cursor = url.searchParams.get("cursor");
  if (cursor) {
    let value;
    try {
      value = JSON.parse(atob(cursor));
    } catch {
      throw new HttpError(400, "分页标识不正确。");
    }
    assert(
      value &&
        Number.isSafeInteger(value.score) &&
        value.score >= 0 &&
        UUID.test(value.id || "") &&
        value.type === type &&
        value.sort === sort &&
        (value.hash || "") === shortHash,
      400,
      "分页标识已失效，请刷新重试。",
    );
    conditions.push(
      `(${score} ${comparison} ? OR (${score} = ? AND id ${comparison} ?))`,
    );
    args.push(value.score, value.score, value.id);
  }
  const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
  const [query, total] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id,nickname,text,color,created_at,likes,device_info,EXISTS(SELECT 1 FROM likes WHERE post_id = memories.id AND session_id = ?) AS liked FROM memories${where} ORDER BY ${score} ${order},id ${order} LIMIT ?`,
    ).bind(owner, ...args, pageSize + 1),
    env.DB.prepare("SELECT COUNT(*) AS count FROM memories"),
  ]);
  const more = query.results.length > pageSize;
  const rows = query.results.slice(0, pageSize);
  const media = rows.length
    ? (
        await env.DB.prepare(
          `SELECT id,post_id,name,mime,size FROM media WHERE post_id IN (${rows.map(() => "?").join(",")}) ORDER BY position`,
        )
          .bind(...rows.map((row) => row.id))
          .all()
      ).results
    : [];
  const posts = rows.map((row) => ({
    id: row.id,
    shortHash: row.id.slice(0, 6),
    nickname: row.nickname,
    text: row.text,
    color: row.color,
    createdAt: row.created_at,
    likes: row.likes,
    liked: !!row.liked,
    device: row.device_info ? JSON.parse(row.device_info) : null,
    media: media
      .filter((item) => item.post_id === row.id)
      .map((item) => ({
        id: item.id,
        name: item.name,
        type: MEDIA_TYPES[item.mime],
        mime: item.mime,
        size: item.size,
        url: `/media/${item.id}`,
      })),
  }));
  const last = rows.at(-1);
  const nextCursor = more
    ? btoa(
        JSON.stringify({
          score: last[score],
          id: last.id,
          type,
          sort,
          hash: shortHash,
        }),
      )
    : null;
  return json(
    { posts, total: total.results[0].count, nextCursor },
    200,
    sessionHeaders,
  );
}

async function like(request, env, id) {
  assert(env.SITE_CONFIG.showLikes, 403, "点赞功能已关闭。");
  assert(UUID.test(id), 404, "这条回忆不存在。");
  const body = await bodyJson(request, 256);
  assert(typeof body.liked === "boolean", 400, "喜欢状态不正确。");
  const { id: owner, headers } = await session(request, env, true);
  await rateLimit(env, request, "likes", env.SITE_CONFIG.likesPerMinute, 60000);
  const post = await env.DB.prepare("SELECT id FROM memories WHERE id = ?")
    .bind(id)
    .first();
  assert(post, 404, "这条回忆不存在。");
  await env.DB.prepare(
    body.liked
      ? "INSERT OR IGNORE INTO likes(post_id,session_id) VALUES(?,?)"
      : "DELETE FROM likes WHERE post_id = ? AND session_id = ?",
  )
    .bind(id, owner)
    .run();
  const updated = await env.DB.prepare(
    "SELECT likes FROM memories WHERE id = ?",
  )
    .bind(id)
    .first();
  return json({ liked: body.liked, likes: updated.likes }, 200, headers);
}

async function mediaResponse(request, env, id) {
  assert(UUID.test(id), 404, "附件不存在。");
  const record = await env.DB.prepare(
    "SELECT mime,size,storage FROM media WHERE id = ? AND post_id IS NOT NULL",
  )
    .bind(id)
    .first();
  assert(record, 404, "附件不存在或尚未发布。");
  const storage = createStorage(env, record.storage);
  const head = await storage.head(`uploads/${id}`, record.size);
  assert(head, 404, "附件不存在。");
  const headers = new Headers({
    "Content-Type": record.mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=2592000, immutable",
    ETag: head.httpEtag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'",
    "Content-Disposition": "inline",
  });
  if (
    request.headers.get("If-None-Match") === head.httpEtag &&
    !request.headers.has("Range")
  )
    return new Response(null, { status: 304, headers });
  let range;
  const rawRange = request.headers.get("Range");
  const ifRange = request.headers.get("If-Range");
  if (rawRange && (!ifRange || ifRange === head.httpEtag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rawRange);
    if (!match || (!match[1] && !match[2]))
      return new Response(null, {
        status: 416,
        headers: {
          ...Object.fromEntries(headers),
          "Content-Range": `bytes */${head.size}`,
        },
      });
    const start = match[1]
      ? Number(match[1])
      : Math.max(0, head.size - Number(match[2]));
    const end = match[1]
      ? match[2]
        ? Math.min(Number(match[2]), head.size - 1)
        : head.size - 1
      : head.size - 1;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start >= head.size ||
      start > end
    )
      return new Response(null, {
        status: 416,
        headers: {
          ...Object.fromEntries(headers),
          "Content-Range": `bytes */${head.size}`,
        },
      });
    range = { offset: start, length: end - start + 1 };
    headers.set("Content-Range", `bytes ${start}-${end}/${head.size}`);
  }
  headers.set("Content-Length", String(range ? range.length : head.size));
  if (request.method === "HEAD")
    return new Response(null, { status: range ? 206 : 200, headers });
  const object = await storage.get(`uploads/${id}`, range);
  assert(object, 404, "附件不存在。");
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

async function deleteMemory(request, env, id) {
  await requireAdmin(request, env);
  assert(UUID.test(id), 404, "回忆不存在。");
  const files = await env.DB.prepare(
    "SELECT id,storage FROM media WHERE post_id = ?",
  )
    .bind(id)
    .all();
  if (env.PLATFORM === "esa") {
    const attachment = new URL(request.url).searchParams.get("attachment");
    if (attachment) {
      const file = files.results.find((f) => f.id === attachment);
      assert(file, 404, "附件不存在。");
      await createStorage(env, file.storage).delete(`uploads/${file.id}`);
      await env.DB.prepare("DELETE FROM media WHERE id = ? AND post_id = ?")
        .bind(file.id, id)
        .run();
      return json({ attachmentDeleted: true });
    }
    if (files.results.length > 2)
      return json({ attachments: files.results.map((file) => file.id) });
  }
  for (const file of files.results)
    await createStorage(env, file.storage).delete(`uploads/${file.id}`);
  await env.DB.prepare("DELETE FROM memories WHERE id = ?").bind(id).run();
  return json({ deleted: true });
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname === "/api/ping" && ["GET", "HEAD"].includes(request.method))
    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  const api = url.pathname.startsWith("/api/");
  const media = url.pathname.startsWith("/media/");
  if (!api && !media && url.pathname !== "/") return env.ASSETS.fetch(request);
  assert(env.DB, 503, "数据库尚未配置，请联系站点维护者。");
  await ensureDatabase(env.DB);
  if (url.pathname === "/") return env.ASSETS.fetch(request);
  if (!["GET", "HEAD"].includes(request.method)) checkOrigin(request, url);
  const administration = await adminRoute(request, env, url, bodyJson);
  if (administration) return administration;
  const settings = await readSettings(env);
  if (url.pathname === "/api/config" && request.method === "GET")
    return json({
      initialized: !!settings,
      ...(settings ? publicConfig(JSON.parse(settings.config)) : {}),
    });
  assert(settings, 409, "网站尚未初始化，请先打开首页完成设置。");
  env = runtimeEnv(env, JSON.parse(settings.config));
  if (url.pathname === "/api/health" && request.method === "GET") {
    const storage = storageProvider(env);
    createStorage(env, storage);
    await env.DB.prepare("SELECT id FROM memories LIMIT 1").first();
    await env.DB.prepare("SELECT storage FROM media LIMIT 1").first();
    return json({ ok: true, storage });
  }
  if (url.pathname === "/api/memories" && request.method === "GET")
    return list(request, env, url);
  if (url.pathname === "/api/admin/memories" && request.method === "GET") {
    await requireAdmin(request, env);
    return list(request, env, url);
  }
  if (url.pathname === "/api/memories" && request.method === "POST")
    return publish(request, env);
  if (url.pathname === "/api/uploads" && request.method === "POST")
    return upload(request, env, ctx, url);
  const likeMatch = /^\/api\/memories\/([^/]+)\/like$/.exec(url.pathname);
  if (likeMatch && request.method === "PUT")
    return like(request, env, likeMatch[1]);
  const deleteMatch = /^\/api\/admin\/memories\/([^/]+)$/.exec(url.pathname);
  if (deleteMatch && request.method === "DELETE")
    return deleteMemory(request, env, deleteMatch[1]);
  if (media && ["GET", "HEAD"].includes(request.method))
    return mediaResponse(request, env, url.pathname.slice(7));
  throw new HttpError(404, "没有找到这个页面。");
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      if (!error.status) console.error("Request failed", error.message);
      return json(
        {
          error: error.status
            ? error.message
            : "暂时无法完成操作，请稍后再试。",
        },
        error.status || 500,
        error.status === 429 ? { "Retry-After": "60" } : {},
      );
    }
  },
};
