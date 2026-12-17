# 部署到阿里云 ESA Pages

本仓库已提供 ESA 专用构建命令、函数入口和 `esa.jsonc`，可以从 GitHub 导入部署。页面、CSS 和 JavaScript 由 ESA Pages 提供；`/api/*`、`/media/*` 通过 ESA 同域函数访问原 Cloudflare Pages 后端。原 D1 数据库、R2 / WebDAV、投稿和后台设置继续使用。

**这是一套“ESA 页面 + Cloudflare 后端”的部署方式。**本项目的数据库接口依赖 Cloudflare D1，不能在 ESA 中创建一个叫 `DB` 的普通文本变量来替代；只部署静态 `dist` 也不能完成上传、后台登录和共享留言。若以后要完全停用 Cloudflare，需要另行适配数据库和后端。

国内访客读取页面和静态资源可走 ESA 节点，但接口、上传和图片视频仍需要 ESA 回源 Cloudflare，实际速度取决于这段网络以及文件存储；不保证所有操作都更快。右上角的延迟在 ESA 上测量的是浏览器到 ESA 的 HTTP 往返，**不包含 Cloudflare / WebDAV 回源耗时**。

## 1. 保留可用的 Cloudflare 后端

先按 [README 的 Cloudflare Pages 教程](../README.md#部署到-cloudflare-pages全程网页操作) 完成原站部署：

1. Pages 绑定现有 D1，变量名为 `DB`；使用 R2 时保留 `R2` 绑定。
2. 打开原站完成初始化和存储配置。已有站点不要清空数据库、重新初始化或删除旧文件。
3. 在 Cloudflare Pages 项目中找到**生产环境的固定 `*.pages.dev` 地址**，例如 `https://sanzhong-abc.pages.dev`。实际名称以控制台显示为准。
4. 确认下面两个地址返回 JSON，并且后台测试存储读写正常：

```text
https://sanzhong-abc.pages.dev/api/config
https://sanzhong-abc.pages.dev/api/health
```

`/api/config` 应包含 `"initialized": true`；`/api/health` 应返回 `"ok": true`。不要用带哈希的临时部署地址、需要 Cloudflare Access 登录的地址或会跳转的地址作为后端。

如果计划把 `3.ldtv.me` 从 Cloudflare 切到 ESA，后端仍填写该项目的 **`*.pages.dev` 地址**，不要填写 `https://3.ldtv.me`，否则切换后会回源自己，形成循环。不要禁用原 Pages 的 `pages.dev` 访问。

## 2. 在 ESA 导入 GitHub 仓库

1. 打开 [阿里云 ESA 控制台](https://esa.console.aliyun.com/)，按控制台提示开通所需服务。
2. 进入 **边缘计算和 AI → 函数和 Pages**，点击 **创建 → 导入 GitHub 仓库**。不同控制台版本的中文标签可能略有差异。
3. 授权 GitHub，选择 `ZSFan888/SanZhong`。若私有仓库不可见，给阿里云 GitHub App 增加该仓库访问权限。
4. 生产分支选择 `main`，根目录选择仓库根目录。
5. Node.js 选择 **22**，使用仓库中的依赖锁文件安装。

仓库根目录的 `esa.jsonc` 已提供以下配置，通常不需要手动改代码：

| 配置项             | 值                                                   |
| ------------------ | ---------------------------------------------------- |
| 项目名称           | `sanzhong`；需要其他名称时修改 `esa.jsonc` 的 `name` |
| 生产分支           | `main`                                               |
| 根目录             | `/`，即仓库根目录                                    |
| 安装命令           | `npm ci`                                             |
| 构建命令           | `npm run build:esa`                                  |
| 静态资源目录       | `./dist-esa`                                         |
| 函数入口           | `./.esa/entry.js`，由构建命令生成                    |
| 优先进入函数的路径 | `/api/*`、`/media/*`                                 |
| HTML 路由          | `autoTrailingSlash`，使 `/admin` 命中后台页面        |

**ESA 中不要填 `npm run build`、`dist` 或 `dist/_worker.js`。**它们是 Cloudflare 构建产物；ESA 使用 `build:esa`、`dist-esa` 和 `.esa/entry.js`。Cloudflare 原项目继续使用原来的 `npm run build` 与 `dist`，两个平台可以连接同一个 `main` 分支。

根据阿里云的配置说明，`esa.jsonc` 对应字段优先于控制台的构建选项；以后更改这些字段应修改该文件再推送。不要添加 `assets.notFoundStrategy: "singlePageApplication"`：这是一个有独立后台 HTML 的多页网站，SPA 回退可能把接口的浏览器导航请求变成首页 HTML。

## 3. 只设置一个后端连接变量

在创建项目时的环境变量区域添加以下**构建环境变量**。若项目已创建，可进入 **基本信息 → 构建信息 → 修改 → 环境变量** 添加，并重新部署：

| 变量名                    | 示例值                           |
| ------------------------- | -------------------------------- |
| `SANZHONG_BACKEND_ORIGIN` | `https://sanzhong-abc.pages.dev` |

填入第 1 步确认的真实后端地址，格式为 HTTPS 根地址。不能包含 `/api`、其他路径、查询参数、账号密码，也不能填写 ESA 访问域名。

这个地址由构建程序写入服务端函数，浏览器继续请求当前域名下的 `/api/` 和 `/media/`，不需要 CORS，也无需把管理密码、WebDAV 密码、Cloudflare API Token 或 D1 ID 填到 ESA。

仅这个连接地址需要平台级配置，因为函数必须先找到后台才能读取站点设置。网站名称、公告、备案、上传限制、存储方式与 WebDAV 凭据仍统一在网站的 `/admin` 修改。

保存后开始部署。若缺少该变量或格式错误，构建会直接报错，避免发布出能看页面却无法连接后端的版本。修改变量后必须**重新构建部署**，已有版本不会自动改变。

## 4. 绑定域名与 HTTPS

1. 构建成功后，在 ESA 项目的 **域名 / 域名绑定** 中添加计划使用的子域名，例如 `memories.example.com`。
2. 按控制台要求将域名所属站点接入并激活 ESA。如使用中国内地服务区域，按控制台要求完成域名备案与接入审核；在页脚填写备案号不等于完成备案。
3. 根据 NS 或 CNAME 接入方式完成 DNS。CNAME 接入时，将 ESA 提供的记录填到 DNS 服务商，等待状态正常。
4. 在 ESA 配置覆盖该子域名的 SSL/TLS 证书，确认浏览器可通过 HTTPS 打开页面及 `/assets/` 资源。

使用已有 `3.ldtv.me` 时，先在 ESA 完成域名绑定与证书准备，再将原记录按 ESA 要求切换，避免在两套平台之间循环回源。Cloudflare 的原 `*.pages.dev` 后端地址和 D1 / 存储绑定继续保留。

预览链接可能带临时鉴权或受环境限制，适合检查构建；公开分享与后台登录请使用已绑定的正式 HTTPS 域名。

## 5. 检查缓存与安全响应头

不要配置整站“强制缓存所有内容”。若为 ESA 域名增加缓存规则，分别设置：

| 路径                                        | 建议                                               |
| ------------------------------------------- | -------------------------------------------------- |
| `/api/*`                                    | 不缓存，保留请求 Cookie 和响应 `Set-Cookie`        |
| `/media/*`                                  | 遵循响应头与 Range，初次部署建议绕过额外缓存       |
| `/`、`/index.html`、`/admin`、`/admin.html` | 不强制长期缓存，方便更新和回滚                     |
| `/assets/*`                                 | 文件名带内容哈希，可设置较长缓存，更新使用新文件名 |

ESA 函数已对接口返回 `Cache-Control: no-store`，对媒体保留 ETag、206 / 304、`Content-Range` 和流式响应。不要在额外规则中覆盖这些行为，否则可能出现后台会话混用、设置不更新或视频拖动失败。

Cloudflare 的 `_headers`、`_routes.json` 和 `_worker.js` 不作为 ESA 静态文件发布。若需要与 Cloudflare 页面相同的响应头，可在 **ESA 站点的响应头修改规则** 中给页面和静态资源添加以下内容，覆盖 `/`、`/admin` 和 `/assets/*` 等静态路径；不要用页面 CSP 覆盖 `/media/*` 的专用响应头：

```text
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=()
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data: https:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
```

## 6. 在正式域名验收

依次打开以下地址：

```text
https://memories.example.com/
https://memories.example.com/admin
https://memories.example.com/api/config
https://memories.example.com/api/health
https://memories.example.com/api/ping
```

- 首页有玻璃样式、已有留言和附件，后台页面可以登录。
- `config` 与 `health` 返回 JSON；`ping` 返回 HTTP 204 和空响应，不显示正文是正常的。
- 从 ESA 域名登录时使用**原来的管理密码**。Cookie 归当前访问域名所有，切换域名后需要重新登录；昵称的浏览器保存也按域名区分。不要重新初始化原数据库。
- 试发一条文字，再试一张图片和一个小 MP4；换浏览器确认可见、点赞正常，拖动视频进度条验证范围请求。
- 在 `/admin` 修改公告或备案信息，保存后刷新首页确认生效。
- 浏览器网络面板里的接口与媒体请求仍指向 ESA 当前域名，而不是浏览器直接跨域访问 Cloudflare。

### 上传和频率限制

阿里云官方 Functions and Pages 文档列有函数响应和网关等待时间限制；实际以你账号当前的产品文档、套餐及控制台限制为准。此方案的上传会经过 ESA 函数、Cloudflare 后端，再到 R2 / WebDAV。慢回源或较大视频可能先触发 ESA 超时，即使未达到本项目 30 MiB 上限。先用小文件验证，必要时在后台降低上传上限；本项目目前没有分片上传或断点续传，不能仅靠提高前端超时绕过平台限制。

原后端按 Cloudflare 收到的连接 IP 限流。经过 ESA 后，这个 IP 可能是 ESA 出口，多个访客可能共享限额；不会把浏览器自填的转发 IP 当作可信身份。出现正常使用却频繁提示“发布得有点快”时，在后台适当提高限额，并用 ESA 站点的访问控制或限流规则管理访客请求。

0.3 秒延迟测量由 ESA 函数本地返回，不访问 D1，也不回源 Cloudflare；仍会消耗 ESA 函数请求额度。

## 7. 更新、回滚与数据

- 两个平台都连接 `main` 时，新提交会分别触发构建。Cloudflare 用 `build`，ESA 用 `build:esa`；涉及接口或数据库的新版本，先确认 Cloudflare 后端成功更新，再验证 ESA。
- ESA 页面或函数回滚不会回滚 D1 数据。备份仍需要保留 D1 与 R2 / WebDAV 文件。
- 后端网址改变时，只更新 ESA 的 `SANZHONG_BACKEND_ORIGIN` 并重新构建；不要把新地址写进前端代码。
- 公告、备案和存储凭据更新仍在网站后台完成，不必重建 ESA。
- 这个方案未迁移数据库到阿里云，也不会自动把 R2 文件搬到 OSS。

## 常见问题

| 现象                                   | 检查                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 构建提示设置 `SANZHONG_BACKEND_ORIGIN` | 在 ESA 的构建环境变量中填写原 Pages 根地址，保存后重新构建                                      |
| 找不到 `.esa/entry.js`                 | 确认使用 `npm run build:esa`，根目录为仓库根目录，部署的是最新提交                              |
| 首页样式正常，但接口返回 HTML          | 检查是否误用了 `dist`、漏配函数入口，或启用了 SPA 回退；按仓库 `esa.jsonc` 恢复配置             |
| `/admin` 404 或跳到首页                | 确认静态目录含 `admin.html`，使用 `htmlHandling: autoTrailingSlash`，不要给所有路径强制返回首页 |
| 提示后端地址是 ESA 自己                | 改填原 `*.pages.dev` 地址，不要填切换后的自定义域名                                             |
| 502、提示后端发生跳转                  | 检查原 Pages 地址是否可直接返回 JSON，有无 Access、登录验证、重定向或回源网络故障               |
| 保存或发布提示从本站提交               | 检查是否部署了本仓库 ESA 函数，以及额外规则是否改写 Origin、移除了 `X-SanZhong`                 |
| 后台登录后仍未登录                     | 检查 Cookie / `Set-Cookie` 是否保留，接口是否被缓存，正式域名是否使用 HTTPS                     |
| CSS / JS 加载失败                      | 检查 ESA 自定义域名证书、构建静态目录与资源响应类型，清理旧页面缓存后重试                       |
| 小文件正常，大视频 504                 | 查看 ESA 执行限制与回源时间，降低上传上限并使用更快的存储；不是重建数据库能解决的问题           |
| 有公告、备案设置却没显示               | 在后台开启“显示公告”或“显示页脚”，刷新首页，确认 `/api/config` 没被缓存                         |

## 官方参考与验证范围

- [阿里云：Functions and Pages 产品与限制](https://www.alibabacloud.com/help/en/edge-security-acceleration/esa/user-guide/what-is-functions-and-pages/)
- [阿里云：Pages 构建与路由配置](https://www.alibabacloud.com/help/en/edge-security-acceleration/esa/build-pages)
- [阿里云：HTML 路由处理](https://www.alibabacloud.com/help/en/edge-security-acceleration/esa/user-guide/html-processing)
- [阿里云 ESA CLI 官方中文配置说明](https://github.com/aliyun/alibabacloud-esa-cli/blob/master/docs/Config_zh_CN.md)

本仓库对 ESA 构建、网关的同源校验、Cookie 转发、上传流、视频范围响应及错误处理提供本地检查；没有使用你的阿里云账号创建项目或执行线上部署。请完成第 6 步的真实网络验收后再分享网址。
