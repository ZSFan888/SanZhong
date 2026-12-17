# 那年 · 我们 — SanZhong

一个无需登录的转学纪念网站。打开就是回忆墙，手机底部中央的暖橙色加号可以发布，电脑在标题右侧发布。每个人都可以留下文字、照片或视频，昵称会保存在浏览器里，下次自动填好，也可以修改。

留言及附件信息保存在 Cloudflare D1，图片和视频可选择 **R2 或 WebDAV**，不同同学、浏览器和设备看到同一面回忆墙。使用 WebDAV 时无需 R2。首次部署从空白纪念册开始，没有虚构投稿。

## 选择文件存储

| 方式       | 配置                                          | 是否需要 R2 |
| ---------- | --------------------------------------------- | ----------- |
| R2（默认） | `STORAGE_PROVIDER=r2`，绑定名 `R2`            | 是          |
| WebDAV     | `STORAGE_PROVIDER=webdav`，配置 WebDAV Secret | 否          |

**不想用 R2，直接按 [WebDAV 网页部署教程](docs/webdav.md) 配置**，再按下面共同的 D1、Pages 步骤部署。WebDAV 配置示例是 [wrangler.webdav.example.jsonc](wrangler.webdav.example.jsonc)。旧站点升级时需要新增 `media.storage` 字段，具体 SQL 也在该教程里；每个附件保留存储位置，切换后不影响旧文件的路径，但仍需保留旧存储的访问配置。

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

下面只需要 **Cloudflare 网站和 GitHub 网站**，不用在电脑上安装 Node.js、运行命令或上传压缩包。Cloudflare 会从 GitHub 拉取源码，安装依赖并构建页面和后端。

以下步骤默认使用 R2。使用 WebDAV 时，按 [WebDAV 教程](docs/webdav.md) 替换第 3、4 步的文件存储配置，跳过 R2 创建和绑定，其余 D1 与 Pages 流程相同。D1、Pages 及 R2（若使用）放在同一个 Cloudflare 账号；WebDAV 可以使用外部服务。R2 首次开通可能要求添加付款方式，费用以 Cloudflare 当前套餐为准。

### 部署时需要填写的名称

| 类型       | 默认资源名       | 绑定变量名 |
| ---------- | ---------------- | ---------- |
| D1 数据库  | `sanzhong-db`    | `DB`       |
| R2 存储桶  | `sanzhong-media` | `R2`       |
| Pages 项目 | `sanzhong`       | 不需要     |

**R2 的变量名是大写 `R2`。**存储桶名称仍然可以叫 `sanzhong-media`，不需要改成 `R2`。这里的变量是 **R2 bucket 类型的资源绑定**，不是填写在 Variables and Secrets 里的普通字符串，也不需要 R2 API Token、Access Key、Secret Key 或公开访问地址。

### 1. 在 Cloudflare 创建 D1 数据库

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，选择要部署的账号。
2. 在左侧找到 **Storage & databases / 存储与数据库 → D1 SQL database**。也可以从控制台搜索框搜索 `D1`。
3. 点击 **Create database / 创建数据库**。
4. 数据库名称填写 `sanzhong-db`，位置可以使用默认值，然后创建。
5. 打开刚创建的数据库，在 **Overview / 概览** 中复制 **Database ID**。它是一串类似 `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` 的标识，后面填写配置时要用。

数据库名称和 Database ID 都要对应刚创建的实际资源；不要把账号 ID 当成数据库 ID。

### 2. 在 D1 网页控制台初始化数据表

**只创建数据库还不能发布，需要先建立数据表。**

1. 在 `sanzhong-db` 页面进入 **Console / 控制台**。
2. 打开本仓库的 **[D1 网页初始化 SQL 教程](docs/d1-dashboard-init.md)**。
3. 按该文件的顺序，将每个 SQL 代码块复制到 D1 控制台，点击 **Execute / Run / 执行**，确认成功后再运行下一个。
4. 每个代码块是一条完整语句。两个触发器要分别把 `CREATE TRIGGER` 到 `END;` 一起复制，不要按分号拆开。
5. 教程末尾有验证查询，应看到 6 个表、5 个索引、2 个触发器；确认成功后，按最后一步写入初始迁移记录。

网页初始化脚本来自项目的初始迁移，使用 `IF NOT EXISTS`，中断后可以重试。**已有正常使用的数据库不需要重新初始化，也不要删除表或清空数据。**未来升级表结构时按对应迁移说明操作。

### 3. 在 Cloudflare 创建 R2 存储桶

1. 返回 Cloudflare 控制台，在左侧进入 **Storage & databases → R2 Object Storage**。找不到时搜索 `R2`。
2. 如未开通，按网页提示开通 R2。
3. 点击 **Create bucket / 创建存储桶**。
4. 名称填写 `sanzhong-media`，位置默认自动选择即可，存储类型选择 **Standard / 标准**。
5. 创建后记下实际存储桶名称。

此网站通过 Pages 的 `R2` 绑定读写文件，**无需开启 Public Development URL / r2.dev、配置公开域名或额外设置 CORS**，桶保持私有即可。

### 4. 在 GitHub 编辑 wrangler.jsonc

本项目通过仓库中的 `wrangler.jsonc` 管理 Pages 绑定。配置文件是资源绑定的配置来源，Cloudflare 网页上同名字段可能只读；所以应先在 GitHub 填好配置，而不是只在 Cloudflare 添加一个名为 `R2` 的文本变量。

1. 在仓库 `main` 分支打开 [wrangler.jsonc](wrangler.jsonc)。
2. 点击右上角铅笔图标 **Edit this file / 编辑文件**。
3. 按下面示例填写；`database_id` 必须换成第 1 步复制的真实 ID：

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
  "r2_buckets": [
    {
      "binding": "R2",
      "bucket_name": "sanzhong-media",
    },
  ],
}
```

4. 如果资源使用了其他名字，修改 `database_name` 和 `bucket_name`；**`binding` 保持 `DB` 和 `R2`，区分大小写**。`name` 保持与准备创建的 Pages 项目名一致。
5. 点击 **Commit changes / 提交更改**，选择直接提交到 `main` 并确认。Database ID 是资源标识，不是访问密钥。

配置里的全零数据库 ID 仅供本地开发，线上必须替换。以上修改完成后，再进行 Pages 首次部署。

### 5. 创建 Pages 项目并连接 GitHub

1. 在 Cloudflare 左侧进入 **Workers & Pages**。
2. 点击 **Create application / 创建应用**。
3. 页面可能优先展示 Workers，找到 **Continue to Pages / Get started / 继续使用 Pages**，选择 **Pages**，然后点 **Connect to Git / Import an existing Git repository / 连接 Git 仓库**。不要选择创建普通 Worker，也不要选直接上传静态文件。
4. 选择 GitHub，按提示授权 Cloudflare 访问 `ZSFan888/SanZhong`。这是私有仓库，如列表里找不到，到 GitHub 的 Cloudflare GitHub App 授权设置中给它添加该仓库的访问权限，然后刷新列表。
5. 选择 `SanZhong`，点击 **Begin setup / 开始设置**，填写：

| 配置项                                | 应填写的值                                        |
| ------------------------------------- | ------------------------------------------------- |
| Project name / 项目名                 | `sanzhong`，与 `wrangler.jsonc` 的 `name` 一致    |
| Production branch / 生产分支          | `main`                                            |
| Framework preset / 框架预设           | `None`                                            |
| Build command / 构建命令              | `npm run build`                                   |
| Build output directory / 构建输出目录 | `dist`                                            |
| Root directory / 根目录               | 留空，使用仓库根目录                              |
| Environment variable / 构建环境变量   | `NODE_VERSION` = `22`；仓库也提供 `.node-version` |

6. 点击 **Save and Deploy / 保存并部署**，等待依赖安装、构建和部署完成。
7. 成功后记录 Cloudflare 提供的生产网址，例如 `https://sanzhong.pages.dev`。如果项目名已占用，使用其他名称，同时把 `wrangler.jsonc` 中的 `name` 改成实际项目名并重新部署。

`npm run build` 会生成 `dist/_worker.js` 后端和 `dist/_routes.json` 路由配置。Cloudflare 会一起部署，不需要额外创建 Worker，不需要部署命令或手动上传 `dist`。

### 6. 核对绑定并完成首次验证

1. 打开 Pages 项目 → **Settings / 设置 → Bindings / 绑定**，选择 **Production / 生产环境**（如果有环境切换）。
2. 确认配置文件带来的绑定对应实际资源：

| 资源类型    | Variable name / 变量名 | 选择的资源                            |
| ----------- | ---------------------- | ------------------------------------- |
| D1 database | `DB`                   | `sanzhong-db` 或你实际创建的数据库    |
| R2 bucket   | `R2`                   | `sanzhong-media` 或你实际创建的存储桶 |

3. 如果界面提示绑定由 Wrangler 文件管理、无法编辑，属于正常现象；回到 GitHub 修改 `wrangler.jsonc` 并提交即可。不要另加 `DB` 或 `R2` 字符串环境变量。
4. 打开 `https://你的项目.pages.dev/api/health`，正常应显示：

```json
{ "ok": true }
```

5. 打开首页试发一条纯文字，再用另一个浏览器或手机打开，确认能看到同一条内容。
6. 再试发一张图片和一个小的 MP4，确认图片可放大、视频可播放，刷新后内容仍在。

健康接口同时返回所选存储，例如 `{"ok":true,"storage":"r2"}` 或 `{"ok":true,"storage":"webdav"}`。它检查配置及 D1 表结构，不验证 WebDAV 远端凭据或写权限；图片和视频的实际上传、读取需要单独试发验证。

### 7. 后续更新、重新部署和自定义域名

- **更新代码**：提交到 `main` 后，Pages 会自动构建并部署。正常更新不会清空 D1 或 R2。
- **手动重试**：Pages 项目 → **Deployments / 部署** → 对应部署的菜单 → **Retry deployment / 重试部署**。如果刚改了 GitHub 配置，确认重试的是包含最新提交的部署；也可以等待该提交触发的新构建。
- **自定义域名**：Pages 项目 → **Custom domains / 自定义域 → Set up a custom domain / 设置自定义域**，输入域名，按照网页提示添加 DNS 并等待证书生效。不需要修改代码里的图片地址。
- **预览分支**：目前配置默认让生产和预览使用同一组资源。如果启用分支预览并希望隔离数据，需要创建独立的预览数据库和桶，并在 `wrangler.jsonc` 的 `env.preview` 配置对应的 `DB`、`R2`；预览数据库也要初始化。

### 已经部署过旧版：将 MEDIA 改为 R2

只改绑定名称，**不要新建数据库、不要清空文件，也不需要改 `media` 数据表或 `/media/` 路径**。

1. 保留原来的 D1 `database_id`、`database_name` 和 R2 `bucket_name`。
2. 确认代码已更新到本仓库最新 `main`。后端现在通过 `env.R2` 访问存储桶。
3. 通过 GitHub 网页检查 `wrangler.jsonc`：`r2_buckets` 中 `binding` 为 `R2`，`bucket_name` 仍为原来的桶名。
4. 提交并等待 Pages 部署完成；到 Settings → Bindings 确认 R2 bucket 的变量名已变为 `R2`。
5. 如果旧项目此前完全通过控制台管理绑定、没有采用仓库配置，则在 **Add binding → R2 bucket** 中填变量名 `R2`，选择原来的桶，然后重新部署。代码使用 `R2` 后，旧的 `MEDIA` 绑定不再使用。
6. 打开之前发过的图片和视频，再试发一个新文件，确认读写正常。

### 常见问题

| 现象                                         | 检查方法                                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| GitHub 仓库列表里没有 SanZhong               | 给 Cloudflare GitHub App 授予该私有仓库权限，确认登录的是有仓库访问权的账号                     |
| 构建时报找不到数据库或无权访问               | 检查 `database_id` 是否仍为全零、是否复制错 ID，以及 D1、R2 与 Pages 是否在同一 Cloudflare 账号 |
| 网页提示“网站还没有配置完成”                 | 检查 `DB` 是否为 D1 绑定、`R2` 是否为 R2 bucket 绑定，并确认已部署最新配置                      |
| 接口失败，日志出现 `no such table: memories` | D1 还没初始化，或绑定到了另一个数据库，按第 2 步建立表                                          |
| 控制台无法编辑资源绑定                       | 仓库配置已接管这些字段，请在 GitHub 编辑 `wrangler.jsonc` 后重新部署                            |
| 首页正常，但上传失败                         | 检查 `R2` 绑定、桶名称及 R2 开通状态；每个文件不得超过 30 MiB                                   |
| 视频上传成功但无法播放                       | 优先换成 H.264/AAC 编码的 MP4；文件扩展名为 MP4 不代表编码一定兼容                              |
| 修改后看起来没变化                           | 在 Deployments 中核对最新成功部署的提交和网址，再刷新页面                                       |

官方参考：[Pages 连接 GitHub](https://developers.cloudflare.com/pages/get-started/git-integration/)、[Pages 配置文件](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)、[资源绑定](https://developers.cloudflare.com/pages/functions/bindings/)、[D1 控制台](https://developers.cloudflare.com/d1/get-started/)。网页菜单可能随语言和控制台版本略有差异，以对应功能名称为准。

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

默认 R2 模式下，打开 `http://127.0.0.1:8788` 使用本地 D1/R2 模拟环境，不连接生产数据。数据保存在忽略提交的 `.wrangler/` 中。若切换 WebDAV，本地开发也会真实连接所配的远端目录，请使用专门的测试账号或目录；Secret 可以放入忽略提交的 `.dev.vars` 文件。

另开终端运行 `npm run dev`，访问 `http://127.0.0.1:5173`，可使用 Vite 热更新；`/api` 与 `/media` 自动代理至本地 8788。修改后端后重新执行 `npm run build`。`npm run preview` 只预览静态页面，不启动后端。

## 检查

```sh
npm test
npm run format:check
npm run build
```

后端测试使用真实 SQLite、内存 R2 替身和本地 HTTP WebDAV 测试服务，覆盖发布幂等、共享内容与点赞、文件归属、格式和大小校验、分页、删除、存储迁移及 WebDAV 上传、认证、重定向、视频范围请求和不支持 Range 的兼容处理。WebDAV 测试不连接真实账号。

启动本地后端后可运行 `npm run test:e2e`，使用两个独立 Chrome 浏览器上下文验证图文、视频、昵称、共享点赞、失败保留内容和手机布局。**会在目标环境创建测试投稿，只对本地环境运行**。Windows 默认使用系统 Chrome；其他系统运行 `npx playwright install chromium`，或通过 `CHROME_PATH` 指定浏览器路径。

仓库提供 [GitHub Actions 检查模板](docs/github-actions-ci.yml)。当前推送凭据不包含 workflow 权限，因此未直接启用；需要时将该文件复制到 `.github/workflows/ci.yml` 并使用有 workflow 权限的凭据推送，即可自动执行格式检查、后端测试与构建。Cloudflare Pages 构建不依赖此模板。

## 运维说明

- 每个 IP 每 10 分钟最多发布 120 条、上传 600 个文件，每天最多上传 2 GiB；点赞每分钟最多 120 次。学校共用网络会共享限额，可以在 `worker/index.js` 调整。
- 本版本没有验证码、举报界面和视频转码。可以结合 Cloudflare WAF 调整频率限制，必要时接入 Turnstile。
- D1 保存昵称、文字和附件信息，所选 R2 或 WebDAV 保存文件。维护时需要同时备份数据库与文件；切换存储不会自动搬迁旧文件。
- 此仓库未自动创建云资源或部署线上站点；按上述步骤绑定并部署后才能使用公网共享。

## 测试素材

`tests/fixtures/classroom.jpg` 来自 [Pexels / Pixabay](https://www.pexels.com/photo/289740/)，`tests/fixtures/garden.mp4` 来自 [MDN CC0 示例](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4)。仅用于本地自动化测试，不随网站构建发布。
