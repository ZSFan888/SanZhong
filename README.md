# 那年 · 我们 — SanZhong

一个无需登录的转学纪念网站。打开就是回忆墙，手机底部中央的暖橙色加号可以发布，电脑在标题右侧发布。每个人都可以留下文字、照片或视频，昵称会保存在浏览器里，下次自动填好，也可以修改。

留言及附件信息保存在 Cloudflare D1，图片和视频可选择 **R2 或 WebDAV**，不同同学、浏览器和设备看到同一面回忆墙。使用 WebDAV 时无需 R2。首次部署从空白纪念册开始，没有虚构投稿。

## 网站管理与自动初始化

首次打开首页会自动创建数据表、补齐数据库版本，并进入初始化页面。设置管理密码后，所有应用配置都在网站的 **管理后台** 修改，保存后立即生效，不需要逐个添加 Cloudflare 环境变量或重新部署。

- 管理地址：`https://你的域名/admin`（本地开发也可用 `/admin.html`），首页底部有“管理”入口。
- 可设置网站名称、首页标题、R2 / WebDAV、WebDAV 地址与凭据、上传大小与数量、各项 IP 频率限制。
- 支持存储读写测试、投稿及附件删除、管理密码修改和退出登录。
- 管理密码用 PBKDF2 哈希保存，后台使用 HttpOnly 会话。WebDAV 凭据保存在 D1 配置中，不是浏览器 localStorage；公开接口不返回凭据，后台也不回显已保存的密码，留空可保留。
- **D1 的 `DB` 资源绑定仍需部署时配置**；如果使用 R2，仍需绑定名 `R2`。这是 Cloudflare 资源授权，网站无法自行创建或绑定。使用 WebDAV 时只需要 `DB`。

首次部署成功后先自行完成初始化，再分享网址；初始化入口在首次设置管理密码后立即关闭。没有预设管理密码或默认登录账号。请保存管理密码。

## 选择文件存储

| 方式   | 在网站后台设置                             | 部署时需要                   |
| ------ | ------------------------------------------ | ---------------------------- |
| WebDAV | 选择 WebDAV，填写 HTTPS 目录、用户名、密码 | D1 绑定 `DB`                 |
| R2     | 选择 R2                                    | D1 绑定 `DB` 与 R2 绑定 `R2` |

默认配置文件只绑定 D1，方便直接使用 WebDAV。[WebDAV 教程](docs/webdav.md) 也已改成后台填写；无需 `STORAGE_PROVIDER`、`WEBDAV_URL`、`WEBDAV_USERNAME`、`WEBDAV_PASSWORD` 或 `ADMIN_TOKEN` 环境变量。

## 功能

- 纯文字、纯图片/视频、文字与图片/视频混合发布。
- 每条最多 9 个附件，每个最多 30 MiB（31,457,280 字节），文字最多 2000 字，昵称最多 20 字。
- JPG、PNG、GIF、WebP、AVIF 图片；MP4、WebM、MOV 视频。视频是否能播放取决于设备是否支持其编码，优先上传 H.264/AAC 的 MP4。不提供转码，HEIC 需要先转成 JPG。
- 上传进度、附件预览与移除；提交失败保留当前面板内容，重试复用已上传附件和发布标识，避免重复发帖。刷新、关闭页面不会保存未发布草稿。
- 照片、视频、文字筛选；最新、最早、最多喜欢排序；每页 24 条，按需加载。
- 图片相册、键盘切换、视频拖动播放；共享点赞，同一匿名浏览器会话对每条回忆最多一次点赞。
- 无需注册或登录。随机匿名 Cookie 用于附件归属和点赞，昵称保存在浏览器 localStorage。昵称不是身份认证，其他人可以使用同名昵称。
- 后端校验大小、格式签名、昵称、文字和附件归属；禁止 SVG/HTML 上传；文本以纯文本显示；同源提交校验及 IP 频率限制。
- 未发布附件在 24 小时后，由后续上传触发清理；没有持续访问时不会定时清理。管理删除接口可删除投稿和关联文件。

## 部署到 Cloudflare Pages（全程网页操作）

只需要 Cloudflare 与 GitHub 网页。**不需要手动执行 SQL、不需要逐个配置应用环境变量**。

### 1. 创建空白 D1 数据库

Cloudflare → **Storage & databases → D1 SQL database → Create database**，名称建议 `sanzhong-db`。创建后复制概览里的 **Database ID**。保留空库即可，首次访问网站会自动建表。已有站点继续使用原来的数据库，不要重建或清空。

### 2. 在 GitHub 填写一次资源绑定

打开仓库 `main` 分支的 [wrangler.jsonc](wrangler.jsonc)，点铅笔编辑，把全零 `database_id` 改成刚复制的真实 Database ID，`database_name` 与数据库名称一致，`name` 与 Pages 项目名一致，然后提交。

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "sanzhong",
  "pages_build_output_dir": "./dist",
  "compatibility_date": "2026-12-17",
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "sanzhong-db",
      "database_id": "替换成你的真实 Database ID",
      "migrations_dir": "migrations",
    },
  ],
}
```

**用 WebDAV 到这里即可，不需要开通 R2**。如果用 R2，在 Cloudflare 创建桶后，在上述配置里增加：

```jsonc
"r2_buckets": [
  { "binding": "R2", "bucket_name": "你创建的桶名" }
]
```

注意 JSON 字段间的逗号，绑定名必须大写 `DB`、`R2`。R2 可保持私有，无需公开域名、CORS 或 API Key。仓库的 Wrangler 文件管理资源绑定，网页控制台里同名字段可能只读，应在 GitHub 修改配置。

### 3. Pages 连接 GitHub

Cloudflare → **Workers & Pages → Create application → Continue to Pages / 继续使用 Pages → Connect to Git**，授权并选择 `ZSFan888/SanZhong`。私有仓库看不到时，给 Cloudflare GitHub App 添加该仓库访问权限。

| 配置     | 值                                                   |
| -------- | ---------------------------------------------------- |
| 项目名   | `sanzhong`，与配置的 `name` 一致                     |
| 生产分支 | `main`                                               |
| 框架预设 | None                                                 |
| 根目录   | 留空，仓库根目录                                     |
| 构建命令 | `npm run build`                                      |
| 输出目录 | `dist`                                               |
| Node.js  | 仓库 `.node-version` 已指定 22，无需手动添加版本变量 |

点击 **Save and Deploy**。构建会同时生成页面与 `_worker.js` 后端，不要选普通 Worker 或直接上传静态网页。

### 4. 首次打开网站完成设置

1. 打开 Pages 提供的生产网址。网站自动建表并进入“初始化网站”。
2. 设置 10～128 字符的管理密码，确认后进入后台。
3. 在“文件存储”选择 **WebDAV** 或 **R2**。WebDAV 的地址、用户名和密码直接在这里填写，点击“测试读写”，再“保存设置”。
4. 按需修改网站名称、首页标题、上传和频率限制。
5. 点击“查看网站”，试发文字、图片与小 MP4，再换一个浏览器确认内容可见。

完成后普通访客直接看到回忆墙，无需登录。只有管理后台需要密码。后台修改立即生效，首页刷新后获取新配置。

### 5. 后续更新与旧站升级

- 提交到 `main` 后 Pages 自动构建更新，正常更新不会清空数据。
- 本版会自动添加旧数据库缺少的表和 `media.storage` 字段，不需要再手动运行旧教程的建表 SQL。
- 旧站首次升级到本版需要设置管理密码。已有 `STORAGE_PROVIDER`、`WEBDAV_*` 环境配置会在初始化时导入 D1；确认后台配置和读写正常后，可删除旧环境变量。
- **保留已有 R2 绑定及桶名**，否则旧 R2 文件无法读取。每个附件保留自己的存储方式，切换不会自动搬迁文件；更换 WebDAV 地址时也要保留旧文件路径或自行迁移。
- 预览分支应绑定独立 D1 和测试存储。不要让陌生预览共享生产配置数据库。
- 自定义域名：Pages → **Custom domains → Set up a custom domain**，按提示配置 DNS 和证书即可。

### 常见问题

| 现象                       | 处理                                                                                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 提示数据库尚未配置         | 确认 D1 绑定名是 `DB`，Database ID 正确，并已部署该配置                                                                                                                                                         |
| R2 尚未绑定                | 在 Cloudflare 创建桶，通过配置文件增加 `R2` 绑定；或在网站后台使用 WebDAV                                                                                                                                       |
| WebDAV 认证或目录错误      | 在网站后台修改地址、账号、密码，点击测试读写；使用最终 HTTPS DAV 目录，基础目录需事先存在                                                                                                                       |
| 健康接口提示存储配置不完整 | 先完成初始化，再登录后台填写并保存存储配置                                                                                                                                                                      |
| 忘记管理密码               | 目前没有邮件重置。先备份 D1；在 D1 Console 执行 `DELETE FROM admin_sessions;` 和 `DELETE FROM app_settings WHERE id=1;`，再立即打开网站重新初始化。投稿和附件表不会被删除，但应提前保存并重新填入原 WebDAV 配置 |

WebDAV 账号和密码与其他站点设置保存在 D1。请限制 Cloudflare / D1 账号的访问权限并备份配置；本版没有额外的应用层密钥加密，管理密码单独使用不可逆哈希。

## 投稿管理

登录 `/admin` 后，在“投稿管理”查看文字和附件、删除不需要的投稿。删除会同时删除对应存储文件。管理操作使用后台登录 Cookie，不再使用 `ADMIN_TOKEN`。

## 本地开发

```sh
npm ci
npm run build
npm run dev:api
```

打开 `http://127.0.0.1:8788` 会自动初始化本地 D1，随后设置本地管理密码并在后台配置存储。测试 R2 可用 `npx wrangler pages dev dist --port 8788 --r2 R2` 启动模拟桶，不连接生产 R2。若在后台配置 WebDAV，本地运行也会真实访问所填目录，请使用测试账号和目录。

另开终端运行 `npm run dev`，访问 `http://127.0.0.1:5173`，可使用 Vite 热更新；`/api` 与 `/media` 自动代理至本地 8788。修改后端后重新执行 `npm run build`。`npm run preview` 只预览静态页面，不启动后端。

## 检查

```sh
npm test
npm run format:check
npm run build
```

后端测试使用真实 SQLite、内存 R2 替身和本地 HTTP WebDAV 测试服务，覆盖发布幂等、共享内容与点赞、文件归属、格式和大小校验、分页、删除、存储迁移及 WebDAV 上传、认证、重定向、视频范围请求和不支持 Range 的兼容处理。WebDAV 测试不连接真实账号。

完成本地网站初始化并配置测试存储后，可运行 `npm run test:e2e`，使用两个独立 Chrome 浏览器上下文验证图文、视频、昵称、共享点赞、失败保留内容和手机布局。**会在目标环境创建测试投稿，只对本地环境运行**。Windows 默认使用系统 Chrome；其他系统运行 `npx playwright install chromium`，或通过 `CHROME_PATH` 指定浏览器路径。

`npm run test:admin` 可在全新的本地数据库和 R2 模拟桶环境检查首次建表、初始化、后台保存、存储测试、投稿管理和退出登录（默认端口 8790）。

仓库提供 [GitHub Actions 检查模板](docs/github-actions-ci.yml)。当前推送凭据不包含 workflow 权限，因此未直接启用；需要时将该文件复制到 `.github/workflows/ci.yml` 并使用有 workflow 权限的凭据推送，即可自动执行格式检查、后端测试与构建。Cloudflare Pages 构建不依赖此模板。

## 运维说明

- 每个 IP 每 10 分钟最多发布 120 条、上传 600 个文件，每天最多上传 2 GiB；点赞每分钟最多 120 次。学校共用网络会共享限额，可以在网站管理后台调整。
- 本版本没有验证码、举报界面和视频转码。可以结合 Cloudflare WAF 调整频率限制，必要时接入 Turnstile。
- D1 保存昵称、文字和附件信息，所选 R2 或 WebDAV 保存文件。维护时需要同时备份数据库与文件；切换存储不会自动搬迁旧文件。
- 此仓库未自动创建云资源或部署线上站点；按上述步骤绑定并部署后才能使用公网共享。

## 测试素材

`tests/fixtures/classroom.jpg` 来自 [Pexels / Pixabay](https://www.pexels.com/photo/289740/)，`tests/fixtures/garden.mp4` 来自 [MDN CC0 示例](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4)。仅用于本地自动化测试，不随网站构建发布。
