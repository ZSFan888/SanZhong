# 完全在阿里云部署：ESA Pages + 表格存储 + OSS

当前 ESA 构建已包含完整后端。页面、后台、发布和媒体接口由 ESA Functions and Pages 执行，留言和站点配置保存在阿里云表格存储 Tablestore，文件可使用阿里云 OSS 或已有 WebDAV。**不需要 Cloudflare Pages、D1、R2 或原来的回源网址。**

ESA 自身的静态资源目录用于发布代码，不用于保存访客上传的文件；持久化数据库和附件需要对应的存储服务。若希望所有服务都在阿里云，选择 Tablestore + OSS；选择 WebDAV 时，附件位于你自己的 WebDAV 服务。

## 1. 创建 Tablestore 实例

1. 在阿里云控制台打开“表格存储 Tablestore”，创建支持宽表模型的实例，例如 sanzhong-db。普通容量型或高性能实例以账号可用选项为准。
2. 在实例的网络管理中启用公网访问。ESA 边缘函数需要访问该实例的公网 HTTPS Endpoint；不能填写只在 VPC 内可达的地址。
3. 记录实例名称和公网 Endpoint，例如 https://你的实例.cn-hangzhou.ots.aliyuncs.com。使用控制台显示的实际地址。
4. 创建专用 RAM 用户或访问凭据，只授权目标实例及网站数据表需要的 CreateTable、GetRow、PutRow 操作。不要使用主账号 AccessKey。
5. 表名默认 sanzhong，不需要手动建表。首次请求发现表不存在时会自动创建，主键 id 为 STRING，数据表永久保留、版本数为 1。

数据库连接在网站初始化前就要使用，因此必须先通过 ESA 的加密运行时配置提供；其他业务设置仍在网站后台修改。

## 2. 创建 ESA 项目

1. 登录 [ESA 控制台](https://esa.console.aliyun.com/)，进入“边缘计算和 AI → 函数和 Pages”。
2. 创建项目，导入 GitHub 仓库 ZSFan888/SanZhong，分支选择 main。
3. 根目录使用仓库根目录，Node.js 选择 22。
4. 仓库 esa.jsonc 已设置安装 npm ci、构建 npm run build:esa、静态目录 ./dist-esa、函数入口 ./.esa/entry.js，以及 /api/_、/media/_ 优先进入函数。
5. 不要填写 Cloudflare 的 dist/_worker.js，也不要设置 SPA 回退；后台有独立的 admin.html。

ESA 配置文件的构建字段优先于控制台选项。Cloudflare 部署仍可使用 npm run build 与 dist，两个构建互不依赖。

## 3. 添加一份加密数据库配置

在 ESA 项目的**运行时加密变量 / Secret** 中创建 SANZHONG_DATABASE，内容是一份 JSON。字段示例：

```json
{
  "endpoint": "https://你的实例.cn-hangzhou.ots.aliyuncs.com",
  "instance": "你的实例名",
  "table": "sanzhong",
  "accessKeyId": "专用RAM的AccessKeyID",
  "accessKeySecret": "专用RAM的AccessKeySecret"
}
```

使用真实内容替换示例。JSON 不允许注释、末尾多余逗号或中文引号。该变量由服务端 process.env.SANZHONG_DATABASE 读取，**不能加 VITE\_ 前缀，不能写入仓库或前端构建变量。**

如果控制台暂未提供 Secret 编辑入口，可使用阿里云官方 CLI：

```sh
npx esa-cli@latest login
npx esa-cli@latest secret put SANZHONG_DATABASE --environment production
```

在克隆的仓库根目录执行，CLI 会读取 esa.jsonc 的项目名 sanzhong；确认名称与你创建的项目一致。按提示粘贴一行 JSON。新建或修改 Secret 后要创建并部署**新的生产版本**，旧版本的变量快照不会改变。不要把密钥放进命令行参数或提交到 GitHub。

旧教程中的 SANZHONG_BACKEND_ORIGIN 已不再使用，可以删除。当前构建不需要数据库密钥，运行时才读取。

## 4. 首次初始化

1. 部署成功并绑定正式 HTTPS 域名后，打开首页。
2. 首次 /api/config 请求会访问 Tablestore；空表返回未初始化状态，页面进入 /admin。
3. 设置管理密码。网站会把密码哈希、后台设置和登录会话保存在 Tablestore，不需要手动 SQL。
4. 进入文件存储配置。ESA 新站默认选择 OSS，也可以选择 WebDAV。

管理密码可任意长度，也可以留空；留空表示任何访问 /admin 的人都能进入管理后台。旧 Cloudflare 管理密码和数据不会自动导入；先验收阿里云新站，再决定是否停用旧站。

## 5. 在网站后台配置 OSS 或 WebDAV

### 全部使用阿里云：OSS

1. 创建私有 OSS Bucket，区域尽量靠近数据库和主要用户。无需开启公共读，也无需给浏览器设置 CORS。
2. 创建只允许网站目录读写的 RAM 凭据，权限包括 GetObject、PutObject、DeleteObject。目录前缀默认 sanzhong/。
3. 在网站 /admin 的文件存储选择“阿里云 OSS”。
4. 填写区域 ID（例如 cn-hangzhou）、Bucket 名、AccessKey ID、AccessKey Secret 和目录前缀。
5. 点击“测试读写”，成功后保存设置。ESA 环境把测试分成写、读、删除三次请求，以适应边缘函数的子请求限制。

OSS 凭据保存在 Tablestore 配置中，Secret 不回显，留空会保留旧值；公开接口不返回凭据。使用专用 RAM 用户并限制表格存储访问权限。

### 使用已有 WebDAV

后台选择 WebDAV，填写最终 HTTPS 目录、账号和密码，测试并保存。基础目录提前创建；网站只会创建 uploads/ 子目录。上传、播放和删除由 ESA 直接连接 WebDAV，不经过 Cloudflare。

不要在 ESA 独立部署中选择 R2。保留 R2 选项是为了兼容另一套 Cloudflare 构建。

## 6. 域名、HTTPS 与缓存

在 ESA 项目“域名”中绑定自定义域名，并按控制台要求接入站点、配置 DNS 和证书。使用中国内地服务区域时，按平台要求完成备案和审核；填写网站页脚备案信息不会自动完成备案。

原有 3.ldtv.me 可在 ESA 域名绑定与证书准备好后切换 DNS。切换不会搬迁旧数据，旧 D1 和文件请先备份。

缓存建议：

| 路径          | 设置                                            |
| ------------- | ----------------------------------------------- |
| /api/*        | 绕过缓存，保留 Cookie、Set-Cookie               |
| /media/*      | 遵循响应头、ETag 与 Range，初期不要额外强制缓存 |
| 首页和 /admin | 不强制长期缓存                                  |
| /assets/*     | 文件名含哈希，可长缓存                          |

图片已支持 30 天 HTTP 缓存和浏览器本地缓存，已看过的图片可直接复用。/media-cache-sw.js 必须返回 JavaScript，建议 no-cache 以便更新；不要把它重写成首页。不要强制缓存 /api/*，避免后台会话和最新投稿失效。

Cloudflare 的 _headers、_routes.json 不会发布到 ESA。需要相同页面安全策略时，在 ESA 站点响应头规则中为静态页面设置：

```text
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data: https:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
```

不要将页面 CSP 覆盖到 /media/* 的专用媒体响应。

## 7. 验收

- 首页、/admin 正常显示玻璃样式，公告和备案可在后台编辑。
- /api/config 返回 initialized: true，/api/health 返回 ok: true 和存储类型。
- /api/ping 返回 204；延迟每 0.3 秒更新，测量浏览器到 ESA，不访问数据库。
- 发布文字、图片和小 MP4；换浏览器确认内容共享，测试点赞、长文展开、详情和视频拖动。
- 后台删除一条测试投稿，确认数据库记录与 OSS / WebDAV 文件同时删除。
- 关闭 Cloudflare 地址后检查不会请求 pages.dev、workers.dev 或 Cloudflare API。不要删除尚未备份的旧数据来测试。

## 运行范围和限制

此版针对一个班级的小型纪念册：数据在 Tablestore 的一个状态行中保存，使用 revision 条件写入，成功保存前不会向客户端报告成功。并发修改发生冲突会返回 409，提示重试，不会覆盖另一位同学刚保存的数据。

**文字、附件元信息、会话、点赞和配置总量上限为 1,500,000 UTF-8 字节，图片视频文件不计入该上限。**超限写入返回 507，已有数据保留。长留言很多或访客会话很多时可能提前达到上限；这不是无限容量数据库版本。到达前应备份并将数据结构升级为多行，不要清空已有数据来腾空间。

ESA 各区域和套餐有子请求数、响应等待时间、执行时间、请求体大小等限制。当前普通请求读取一次状态、必要时写入一次；文件存储另占请求。初次自动建表最多增加两次调用，首次遇到超时可刷新；大文件慢上传仍可能触发平台限制。先用小文件验证，再在后台调整上限。没有分片上传和断点续传。

该版暂用站点共享限额，不信任浏览器自填的转发 IP。班级同时使用时可在后台适当提高发布和上传限额；后台登录失败次数也共用 10 分钟窗口，建议配合 ESA 的访客限流规则。不要把浏览器可修改的 Header 当作可信 IP。

待发布附件不会在每次上传中扫描清理，避免超过 ESA 子请求额度；未发布或写入冲突时留下的孤立文件需维护者定期在存储中清理。删除投稿先提交元数据再删文件；存储删除失败会明确提示，需在 OSS / WebDAV 清理残留文件。已有发布内容不会因数据库提交失败提前删除附件。

数据库状态包含存储凭据。网站管理密码以 PBKDF2 哈希保存，存储凭据本身没有额外应用层加密；限制 RAM 权限并使用私有存储。TableStore Secret 放 ESA 加密运行时变量，不打包进前端或函数源码。

## 更新、备份和旧站

同一个仓库可以继续同时支持 Cloudflare 与 ESA，但 ESA 使用自己的数据库与存储配置，两站不会自动同步。构建更新不会清空 Tablestore。备份时同时保存状态行和 OSS / WebDAV 文件，恢复时保持文件 ID 与目录一致。

**目前没有自动迁移旧 D1 / R2 数据的工具。**若需要保留原站投稿，先保留原站和备份；不要假设切域名后旧内容会自动出现，也不要直接将含 R2 路径的数据当成 ESA 已迁移数据。

## 官方参考和验证范围

- [ESA 构建和路由](https://www.alibabacloud.com/help/en/edge-security-acceleration/esa/build-pages)
- [ESA 官方 CLI 配置与 Secret 命令](https://github.com/aliyun/alibabacloud-esa-cli)
- [Tablestore 官方 SDK 和网络接入说明](https://www.alibabacloud.com/help/en/tablestore/developer-reference/overview-6)
- [Tablestore 协议和签名实现](https://github.com/aliyun/aliyun-tablestore-nodejs-sdk)
- [OSS V4 签名](https://www.alibabacloud.com/help/en/oss/developer-reference/recommend-to-use-signature-version-4)

本地检查覆盖独立运行、后台、发布、存储、视频范围读取与并发冲突，并将 Tablestore 二进制协议及签名与官方 SDK 对照。尚未使用你的阿里云账号创建付费资源或完成真实云端部署，请按以上步骤在正式环境验收。
