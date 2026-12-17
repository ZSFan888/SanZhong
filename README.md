# 那年 · 我们 — SanZhong

一个无需登录的转学纪念网站。打开就是回忆墙，手机底部中央的暖橙色加号可以发布，电脑在标题右侧发布。每个人都可以留下文字、照片或视频，昵称会保存在浏览器里，下次自动填好，也可以修改。

正式内容保存在 Cloudflare D1 和 R2，不同同学、浏览器和设备看到同一面回忆墙。首次部署从空白纪念册开始，没有虚构投稿。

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

## 部署到 Cloudflare Pages

需要已开通 D1 和 R2 的 Cloudflare 账号。R2 存储及流量按 Cloudflare 套餐规则计费。本项目不把用户上传文件存进 GitHub 或 Pages 静态资源。

### 1. 安装与登录

使用 Node.js 22 或更新的 LTS：

```sh
npm ci
npx wrangler login
```

### 2. 创建数据库与存储桶

```sh
npx wrangler d1 create sanzhong-db
npx wrangler r2 bucket create sanzhong-media
```

将第一条命令返回的真实 `database_id` 填入 [wrangler.jsonc](wrangler.jsonc)，替换全零占位值。如果使用已有资源，可修改 `database_name`、`database_id` 和 `bucket_name`。**绑定名必须保持 `DB` 与 `MEDIA`**。

执行生产数据库初始化：

```sh
npm run db:remote
```

### 3. 在 Pages 连接 GitHub

Cloudflare 控制台 → Workers & Pages → 创建应用 → Pages → 连接 GitHub 仓库 `ZSFan888/SanZhong`，配置：

| 配置项       | 值                                                                |
| ------------ | ----------------------------------------------------------------- |
| 项目名       | `sanzhong`（如已占用，使用其他名称并修改 wrangler.jsonc 的 name） |
| 生产分支     | `main`                                                            |
| 框架预设     | None                                                              |
| 根目录       | `/`                                                               |
| 构建命令     | `npm run build`                                                   |
| 构建输出目录 | `dist`                                                            |
| Node.js      | `22`，仓库也提供 `.node-version`                                  |

配置文件声明了 `DB`（D1）与 `MEDIA`（R2）绑定。部署后在项目 Settings → Bindings 中确认两者都存在，并指向上一步创建的资源。

生成的 `dist/_worker.js` 是 Pages 高级模式后端；`dist/_routes.json` 让 `/api/*` 和 `/media/*` 进入后端，其余静态资源直接由 Pages 提供。不要只上传 HTML/CSS，也不要丢掉 `_worker.js`。

默认预览分支也会使用配置中相同的数据库与桶；如需隔离预览数据，请配置专用预览资源后再使用分支预览。

如使用命令行直接部署，创建 Pages 项目后运行：

```sh
npx wrangler pages project create sanzhong --production-branch main
npm run deploy
```

首次上线后访问 `https://你的项目.pages.dev/api/health`，应返回 `{"ok":true}`，然后用两个浏览器验证发布、图片、视频和点赞。

## 管理删除

在 Pages 项目 Settings → Variables and Secrets 中添加高强度随机 **Secret** `ADMIN_TOKEN`，重新部署使其生效。普通用户仍然无需登录；密钥仅用于维护者删除内容。

管理接口：`DELETE /api/admin/memories/<投稿 ID>`。请求头需要：

```text
Authorization: Bearer <ADMIN_TOKEN>
X-SanZhong: 1
```

投稿 ID 可以从 `/api/memories` 返回值或卡片的 `data-like` 属性获取。可以用 curl/Postman 调用；若带 `Origin`，必须与网站同源。密钥不得写进前端、Git 仓库或聊天消息。本版本提供删除接口，没有单独的后台管理页面。

## 本地开发

```sh
npm ci
npm run build
npm run db:local
npm run dev:api
```

打开 `http://127.0.0.1:8788`，使用本地 D1/R2 模拟环境，**不会连接生产数据**。数据保存在忽略提交的 `.wrangler/` 中。

另开终端运行 `npm run dev`，访问 `http://127.0.0.1:5173`，可使用 Vite 热更新；`/api` 与 `/media` 自动代理至本地 8788。修改后端后重新执行 `npm run build`。`npm run preview` 只预览静态页面，不启动后端。

## 检查

```sh
npm test
npm run format:check
npm run build
```

后端测试使用真实 SQLite 模式和内存 R2 替身，覆盖发布幂等、跨浏览器内容与点赞、文件归属、格式和大小校验、视频范围请求、分页、删除和限制频率。

启动本地后端后可运行 `npm run test:e2e`，使用两个独立 Chrome 浏览器上下文验证图文、视频、昵称、共享点赞、失败保留内容和手机布局。**会在目标环境创建测试投稿，只对本地环境运行**。Windows 默认使用系统 Chrome；其他系统运行 `npx playwright install chromium`，或通过 `CHROME_PATH` 指定浏览器路径。

仓库提供 [GitHub Actions 检查模板](docs/github-actions-ci.yml)。当前推送凭据不包含 workflow 权限，因此未直接启用；需要时将该文件复制到 `.github/workflows/ci.yml` 并使用有 workflow 权限的凭据推送，即可自动执行格式检查、后端测试与构建。Cloudflare Pages 构建不依赖此模板。

## 运维说明

- 每个 IP 每 10 分钟最多发布 120 条、上传 600 个文件，每天最多上传 2 GiB；点赞每分钟最多 120 次。学校共用网络会共享限额，可以在 `worker/index.js` 调整。
- 本版本没有验证码、举报界面和视频转码。可以结合 Cloudflare WAF 调整频率限制，必要时接入 Turnstile。
- D1 保存昵称、文字和附件信息，R2 保存文件。维护时需要同时备份两者。
- 此仓库未自动创建云资源或部署线上站点；按上述步骤绑定并部署后才能使用公网共享。

## 测试素材

`tests/fixtures/classroom.jpg` 来自 [Pexels / Pixabay](https://www.pexels.com/photo/289740/)，`tests/fixtures/garden.mp4` 来自 [MDN CC0 示例](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4)。仅用于本地自动化测试，不随网站构建发布。
