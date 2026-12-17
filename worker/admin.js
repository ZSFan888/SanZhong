import { createStorage } from "./storage.js";

const encoder = new TextEncoder();
const COOKIE = "sanzhong_admin";
const SESSION_LIFETIME = 12 * 60 * 60 * 1000;
const PASSWORD_ITERATIONS = 100000;
export const DEFAULT_CONFIG = {
  siteTitle: "那年 · 我们",
  wallTitle: "把我们，留在这里。",
  storageProvider: "webdav",
  webdavUrl: "",
  webdavUsername: "",
  webdavPassword: "",
  ossRegion: "cn-hangzhou",
  ossBucket: "",
  ossAccessKeyId: "",
  ossAccessKeySecret: "",
  ossPrefix: "sanzhong/",
  maxFileMiB: 30,
  maxAttachments: 9,
  postsPer10Min: 120,
  uploadsPer10Min: 600,
  uploadMiBPerDay: 2048,
  likesPerMinute: 120,
  announcement: "",
  announcementTitle: "公告",
  announcementEnabled: true,
  footerText: "我们各自向前，也永远是我们。",
  icpNumber: "",
  icpUrl: "https://beian.miit.gov.cn/",
  icpLogoUrl: "",
  policeNumber: "",
  policeUrl: "https://beian.mps.gov.cn/",
  policeLogoUrl: "",
  accentTheme: "ocean",
  glassOpacity: 66,
  glassBlur: 24,
  desktopColumns: 3,
  mobileColumns: 2,
  mobileLayoutVersion: 2,
  animationsEnabled: true,
  showDates: true,
  showLikes: true,
  showFooter: true,
  publishingEnabled: true,
  allowImages: true,
  allowVideos: true,
  maxTextLength: 2000,
  pageSize: 24,
  defaultSort: "newest",
};
export class AdminError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function assert(value, status, message) {
  if (!value) throw new AdminError(status, message);
}
function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
export async function hash(value) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
function random() {
  return [...crypto.getRandomValues(new Uint8Array(32))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
async function passwordHash(password, salt) {
  if (password === "") return "";
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return [
    ...new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          salt: encoder.encode(salt),
          iterations: PASSWORD_ITERATIONS,
          hash: "SHA-256",
        },
        key,
        256,
      ),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
function validatePassword(value) {
  assert(typeof value === "string", 400, "密码格式不正确。");
}
function cookie(request, value, maxAge = SESSION_LIFETIME / 1000) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}
async function loginSession(request, db) {
  const token = random();
  await db.batch([
    db
      .prepare("DELETE FROM admin_sessions WHERE expires_at < ?")
      .bind(Date.now()),
    db
      .prepare("INSERT INTO admin_sessions(token_hash,expires_at) VALUES(?,?)")
      .bind(await hash(token), Date.now() + SESSION_LIFETIME),
  ]);
  return { "Set-Cookie": cookie(request, token) };
}
export async function adminIdentity(request, env) {
  const settings = await readSettings(env);
  if (settings?.password_hash === "") return { unprotected: true };
  const token = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((value) => value.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = await hash(token);
  return await env.DB.prepare(
    "SELECT token_hash FROM admin_sessions WHERE token_hash=? AND expires_at>?",
  )
    .bind(tokenHash, Date.now())
    .first();
}
export async function requireAdmin(request, env) {
  assert(await adminIdentity(request, env), 401, "请先登录管理后台。");
}
function normalizeConfig(config) {
  return {
    ...DEFAULT_CONFIG,
    ...config,
    mobileColumns: config.mobileLayoutVersion === 2 ? config.mobileColumns : 2,
    mobileLayoutVersion: 2,
  };
}
export function runtimeEnv(env, config) {
  config = normalizeConfig(config);
  return {
    ...env,
    STORAGE_PROVIDER: config.storageProvider,
    WEBDAV_URL: config.webdavUrl,
    WEBDAV_USERNAME: config.webdavUsername,
    WEBDAV_PASSWORD: config.webdavPassword,
    SITE_CONFIG: config,
  };
}
export async function readSettings(env) {
  return env.DB.prepare("SELECT * FROM app_settings WHERE id=1").first();
}
export function legacyConfig(env) {
  return {
    ...DEFAULT_CONFIG,
    storageProvider:
      env.STORAGE_PROVIDER ||
      (env.R2 ? "r2" : env.PLATFORM === "esa" ? "oss" : "webdav"),
    webdavUrl: env.WEBDAV_URL || "",
    webdavUsername: env.WEBDAV_USERNAME || "",
    webdavPassword: env.WEBDAV_PASSWORD || "",
  };
}
export function publicConfig(config) {
  config = normalizeConfig(config);
  return {
    siteTitle: config.siteTitle,
    wallTitle: config.wallTitle,
    maxFileSize: config.maxFileMiB * 1024 * 1024,
    maxAttachments: config.maxAttachments,
    ...Object.fromEntries(
      [
        "announcement",
        "announcementTitle",
        "announcementEnabled",
        "footerText",
        "icpNumber",
        "icpUrl",
        "icpLogoUrl",
        "policeNumber",
        "policeUrl",
        "policeLogoUrl",
        "accentTheme",
        "glassOpacity",
        "glassBlur",
        "desktopColumns",
        "mobileColumns",
        "animationsEnabled",
        "showDates",
        "showLikes",
        "showFooter",
        "publishingEnabled",
        "allowImages",
        "allowVideos",
        "maxTextLength",
        "defaultSort",
      ].map((key) => [key, config[key]]),
    ),
  };
}
function editable(config, env) {
  config = normalizeConfig(config);
  const { webdavPassword, ossAccessKeySecret, ...safe } = config;
  return {
    ...safe,
    webdavPasswordSet: !!webdavPassword,
    ossAccessKeySecretSet: !!ossAccessKeySecret,
    r2Available: !!env.R2,
    platform: env.PLATFORM || "cloudflare",
  };
}
function validateConfig(body, previous, env) {
  assert(
    body && typeof body === "object" && !Array.isArray(body),
    400,
    "配置格式不正确。",
  );
  const result = normalizeConfig(previous);
  for (const key of [
    "siteTitle",
    "wallTitle",
    "storageProvider",
    "webdavUrl",
    "webdavUsername",
    "ossRegion",
    "ossBucket",
    "ossAccessKeyId",
    "ossPrefix",
    "announcement",
    "announcementTitle",
    "footerText",
    "icpNumber",
    "icpUrl",
    "icpLogoUrl",
    "policeNumber",
    "policeUrl",
    "policeLogoUrl",
    "accentTheme",
    "defaultSort",
  ]) {
    if (body[key] !== undefined) {
      assert(typeof body[key] === "string", 400, "配置格式不正确。");
      result[key] = body[key].trim();
    }
  }
  assert(
    result.siteTitle.length >= 1 &&
      result.siteTitle.length <= 40 &&
      result.wallTitle.length >= 1 &&
      result.wallTitle.length <= 80,
    400,
    "网站名称最多 40 字，首页标题最多 80 字。",
  );
  if (body.webdavPassword !== undefined && body.webdavPassword !== "") {
    assert(
      typeof body.webdavPassword === "string" &&
        body.webdavPassword.length <= 1024,
      400,
      "WebDAV 密码格式不正确。",
    );
    result.webdavPassword = body.webdavPassword;
  }
  if (body.ossAccessKeySecret !== undefined && body.ossAccessKeySecret !== "") {
    assert(
      typeof body.ossAccessKeySecret === "string" &&
        body.ossAccessKeySecret.length <= 256,
      400,
      "OSS 密钥格式不正确。",
    );
    result.ossAccessKeySecret = body.ossAccessKeySecret;
  }
  assert(
    result.ossBucket.length <= 63 &&
      result.ossAccessKeyId.length <= 256 &&
      result.ossRegion.length <= 60 &&
      result.ossPrefix.length <= 200,
    400,
    "OSS 配置过长。",
  );
  assert(
    result.webdavUrl.length <= 2048 && result.webdavUsername.length <= 256,
    400,
    "WebDAV 配置过长。",
  );
  assert(
    result.announcement.length <= 1000 &&
      result.announcementTitle.length <= 40 &&
      result.footerText.length <= 200,
    400,
    "公告标题最多 40 字，内容最多 1000 字，页脚最多 200 字。",
  );
  assert(
    result.icpNumber.length <= 100 && result.policeNumber.length <= 100,
    400,
    "备案号最多 100 字。",
  );
  for (const key of ["icpUrl", "icpLogoUrl", "policeUrl", "policeLogoUrl"]) {
    if (!result[key]) continue;
    let url;
    try {
      url = new URL(result[key]);
    } catch {
      /* Handled below. */
    }
    assert(
      url &&
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        result[key].length <= 2048,
      400,
      "备案跳转和图标链接需要填写有效的 HTTPS 地址。",
    );
  }
  assert(!result.icpNumber || result.icpUrl, 400, "请填写 ICP 备案跳转链接。");
  assert(
    !result.policeNumber || result.policeUrl,
    400,
    "请填写公安联网备案跳转链接。",
  );
  assert(
    ["ocean", "lilac", "peach", "mint"].includes(result.accentTheme),
    400,
    "主题颜色不正确。",
  );
  assert(
    ["newest", "oldest", "liked"].includes(result.defaultSort),
    400,
    "默认排序不正确。",
  );
  for (const key of [
    "animationsEnabled",
    "announcementEnabled",
    "showDates",
    "showLikes",
    "showFooter",
    "publishingEnabled",
    "allowImages",
    "allowVideos",
  ]) {
    if (body[key] !== undefined) {
      assert(typeof body[key] === "boolean", 400, "开关配置格式不正确。");
      result[key] = body[key];
    }
  }
  const ranges = {
    maxFileMiB: [1, 30],
    maxAttachments: [1, 9],
    postsPer10Min: [1, 10000],
    uploadsPer10Min: [1, 10000],
    uploadMiBPerDay: [1, 102400],
    likesPerMinute: [1, 10000],
    glassOpacity: [40, 90],
    glassBlur: [0, 32],
    desktopColumns: [2, 4],
    mobileColumns: [1, 2],
    maxTextLength: [1, 2000],
    pageSize: [12, 48],
  };
  for (const [key, [min, max]] of Object.entries(ranges))
    if (body[key] !== undefined) {
      assert(
        Number.isInteger(body[key]) && body[key] >= min && body[key] <= max,
        400,
        `${key} 必须在 ${min}～${max} 之间。`,
      );
      result[key] = body[key];
    }
  assert(
    ["r2", "webdav", "oss"].includes(result.storageProvider),
    400,
    "请选择 OSS、WebDAV 或 R2。",
  );
  if (result.storageProvider === "webdav")
    createStorage(runtimeEnv(env, result), "webdav");
  else if (result.storageProvider === "oss")
    createStorage(runtimeEnv(env, result), "oss");
  else assert(env.R2, 400, "部署时还未绑定 R2，请先绑定或选择 WebDAV。");
  return result;
}
async function authLimit(request, env) {
  const key = await hash(
    `admin-login:${request.headers.get("CF-Connecting-IP") || "local"}:${Math.floor(Date.now() / 600000)}`,
  );
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits(id,used,expires_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET used=used+1 WHERE used<10 RETURNING used",
  )
    .bind(key, Date.now() + 1200000)
    .first();
  assert(row, 429, "尝试次数过多，请 10 分钟后再试。");
}
export async function adminRoute(request, env, url, readJson) {
  if (
    !url.pathname.startsWith("/api/admin/") &&
    !url.pathname.startsWith("/api/setup")
  )
    return null;
  const settings = await readSettings(env);
  if (url.pathname === "/api/setup/status" && request.method === "GET")
    return json({ initialized: !!settings });
  if (url.pathname === "/api/setup" && request.method === "POST") {
    assert(!settings, 409, "网站已初始化，请登录后台。");
    await authLimit(request, env);
    const body = await readJson(request);
    validatePassword(body.password);
    const salt = random(),
      password_hash = await passwordHash(body.password, salt);
    const config = legacyConfig(env);
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO app_settings(id,password_hash,password_salt,config,updated_at) VALUES(1,?,?,?,?)",
    )
      .bind(password_hash, salt, JSON.stringify(config), Date.now())
      .run();
    assert(
      result.meta.changes === 1,
      409,
      "网站已被初始化，请使用已设置的管理密码登录。",
    );
    return json({ ok: true }, 201, await loginSession(request, env.DB));
  }
  if (url.pathname === "/api/admin/login" && request.method === "POST") {
    assert(settings, 409, "请先初始化网站。");
    await authLimit(request, env);
    const body = await readJson(request);
    assert(typeof body.password === "string", 401, "管理密码不正确。");
    assert(
      (await passwordHash(body.password, settings.password_salt)) ===
        settings.password_hash,
      401,
      "管理密码不正确。",
    );
    return json({ ok: true }, 200, await loginSession(request, env.DB));
  }
  if (!url.pathname.startsWith("/api/admin/")) return null;
  if (url.pathname === "/api/admin/session" && request.method === "GET")
    return json({
      authenticated: !!(await adminIdentity(request, env)),
      initialized: !!settings,
    });
  await requireAdmin(request, env);
  if (url.pathname === "/api/admin/logout" && request.method === "POST") {
    const identity = await adminIdentity(request, env);
    if (identity.token_hash)
      await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash=?")
        .bind(identity.token_hash)
        .run();
    return json({ ok: true }, 200, { "Set-Cookie": cookie(request, "", 0) });
  }
  if (url.pathname === "/api/admin/settings" && request.method === "GET")
    return json(editable(JSON.parse(settings.config), env));
  if (url.pathname === "/api/admin/settings" && request.method === "PUT") {
    const config = validateConfig(
      await readJson(request),
      JSON.parse(settings.config),
      env,
    );
    await env.DB.prepare(
      "UPDATE app_settings SET config=?,updated_at=? WHERE id=1",
    )
      .bind(JSON.stringify(config), Date.now())
      .run();
    return json(editable(config, env));
  }
  if (url.pathname === "/api/admin/storage-test" && request.method === "POST") {
    const body = await readJson(request);
    const config = validateConfig(body, JSON.parse(settings.config), env);
    const storage = createStorage(runtimeEnv(env, config));
    if (env.PLATFORM === "esa") {
      assert(
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          body.testId || "",
        ) && ["write", "read", "delete"].includes(body.stage),
        400,
        "存储测试参数不正确。",
      );
      const key = `uploads/${body.testId}`,
        bytes = encoder.encode("SanZhong storage check");
      if (body.stage === "write") await storage.put(key, bytes, "text/plain");
      if (body.stage === "read") {
        const file = await storage.get(key);
        assert(
          file &&
            (await new Response(file.body).text()) === "SanZhong storage check",
          502,
          "存储测试内容不一致。",
        );
      }
      if (body.stage === "delete") await storage.delete(key);
      return json({ ok: true });
    }
    const key = `uploads/${crypto.randomUUID()}`,
      bytes = encoder.encode("SanZhong storage check");
    let uploaded = false;
    try {
      await storage.put(key, bytes, "text/plain");
      uploaded = true;
      const head = await storage.head(key, bytes.length);
      assert(head && head.size === bytes.length, 502, "存储测试读取失败。");
      const file = await storage.get(key);
      assert(file, 502, "存储测试读取失败。");
      const actual = await new Response(file.body).text();
      assert(actual === "SanZhong storage check", 502, "存储测试内容不一致。");
    } finally {
      if (uploaded) await storage.delete(key);
    }
    return json({ ok: true });
  }
  if (url.pathname === "/api/admin/password" && request.method === "PUT") {
    const body = await readJson(request);
    validatePassword(body.newPassword);
    assert(typeof body.currentPassword === "string", 400, "当前密码不正确。");
    await authLimit(request, env);
    assert(
      (await passwordHash(body.currentPassword, settings.password_salt)) ===
        settings.password_hash,
      400,
      "当前密码不正确。",
    );
    const salt = random(),
      password_hash = await passwordHash(body.newPassword, salt);
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE app_settings SET password_hash=?,password_salt=?,updated_at=? WHERE id=1",
      ).bind(password_hash, salt, Date.now()),
      env.DB.prepare("DELETE FROM admin_sessions"),
    ]);
    return json({ ok: true }, 200, await loginSession(request, env.DB));
  }
  return null;
}
