# 使用 WebDAV 存储（无需 R2）

选择 WebDAV 后，图片和视频保存在你的 WebDAV 服务，留言、昵称、附件信息仍保存在 Cloudflare D1。网站运行在 Cloudflare Pages，用户无需配置 WebDAV 或登录，网页也不会获得 WebDAV 凭据。

## 1. 准备 WebDAV 目录

准备一个 Cloudflare 后端可以通过公网 HTTPS 访问的 WebDAV 地址、用户名和密码（推荐应用专用密码）。在 WebDAV 服务上创建一个专门目录，例如 `SanZhong`，并让账号拥有该目录的读、写、建子目录和删除权限。

可用的地址形态示例：

```text
https://dav.example.com/dav/SanZhong/
https://cloud.example.com/remote.php/dav/files/你的用户名/SanZhong/
```

填写真实的 WebDAV 目录地址，不能使用网页版分享链接、登录页面或会跳转到其他地址的入口。基础目录需要提前存在；网站会在其中创建 `uploads/`，使用随机 ID 存文件。

支持 HTTP Basic 认证（包括应用专用密码），要求支持 `MKCOL`、`PUT`、`GET`、`DELETE`。支持 `HEAD` 和字节范围请求的服务播放视频更快；服务不支持 `HEAD` 时用小范围 GET 查询，不支持 Range 时后端会按流截取所需字节，但拖动较大视频可能更慢。文件上限仍为每个 30 MiB、每条 9 个附件；还会受到 WebDAV 服务配额和限速影响。

## 2. 配置 GitHub 中的 wrangler.jsonc

### 新站点，只用 WebDAV

通过 GitHub 网页打开 [wrangler.webdav.example.jsonc](../wrangler.webdav.example.jsonc)，复制内容覆盖根目录的 [wrangler.jsonc](../wrangler.jsonc)，然后：

1. `name` 填 Pages 项目名。
2. `database_id` 填你的真实 D1 Database ID，`database_name` 填数据库名。
3. 保留 `vars.STORAGE_PROVIDER` 为 `webdav`。
4. **不添加 `r2_buckets`**，因此无需开通、创建或绑定 R2。
5. 提交到 `main`。

核心配置如下，WebDAV URL、用户名和密码不写进仓库：

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "sanzhong",
  "pages_build_output_dir": "./dist",
  "compatibility_date": "2026-12-17",
  "vars": { "STORAGE_PROVIDER": "webdav" },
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

`STORAGE_PROVIDER` 在 Wrangler 的 `vars` 中管理。如果控制台显示该变量只读，请在 GitHub 修改配置后重新部署。

### 已经有 R2 文件，改用 WebDAV 接收新上传

只把 `vars.STORAGE_PROVIDER` 改成 `webdav`，保留原来的 D1 配置及 `r2_buckets` 绑定，以便读取旧文件。下一步必须先升级数据库。

每个附件记录自己使用 `r2` 还是 `webdav`，切换不会自动搬迁文件。旧 R2 文件还在使用时不要删除 R2 桶或绑定；同样，旧 WebDAV 文件仍需要原来的 WebDAV 凭据。更换 WebDAV 基础目录或账号时也不会自动迁移文件。

## 3. 初始化或升级 D1

**全新数据库**：使用最新的 [D1 网页初始化教程](d1-dashboard-init.md)，它已经包含 `storage` 字段和两条迁移记录，不要再运行下面的 ALTER。

**旧数据库**：在 Cloudflare → D1 SQL database → 选择正在使用的数据库 → Console，先执行：

```sql
PRAGMA table_info(media);
```

如果结果中**没有 `storage` 列**，再执行以下一条 SQL。只执行一次：

```sql
ALTER TABLE media ADD COLUMN storage TEXT NOT NULL DEFAULT 'r2' CHECK(storage IN ('r2', 'webdav'));
```

它把原有附件标记为 `r2`，保留原有数据。若已存在 `storage` 列，跳过 ALTER；出现 `duplicate column name: storage` 说明已经加过，不要删表重建。

确认列存在后，逐条执行以下语句，登记迁移记录：

```sql
CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);
```

```sql
INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0001_initial.sql');
```

```sql
INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0002_media_storage.sql');
```

只有确认初始表结构和 `storage` 列都存在后才登记。使用命令行的开发者可以改用 `npm run db:remote`，不需要手动登记。

## 4. 在 Cloudflare 设置 WebDAV Secret

按 [README 的 Pages 网页部署流程](../README.md) 连接 GitHub、设置 `npm run build` 和 `dist`。WebDAV 模式只要求 `DB` 资源绑定。

打开 Pages 项目 → **Settings → Variables and Secrets**，选择 **Production / 生产环境**，添加以下三个 **Secret / 加密变量**：

| 类型   | 名称              | 填写内容                           |
| ------ | ----------------- | ---------------------------------- |
| Secret | `WEBDAV_URL`      | 第 1 步准备好的完整 HTTPS 目录地址 |
| Secret | `WEBDAV_USERNAME` | WebDAV 用户名                      |
| Secret | `WEBDAV_PASSWORD` | WebDAV 密码或应用专用密码          |

不要加 `VITE_` 前缀，也不要把密码写进 GitHub。若尚未创建 Pages 项目，可先完成首次构建创建项目，再添加上述 Secret，随后重新部署；缺少 Secret 时文件上传暂时不可用。

保存后，在 **Deployments** 中部署包含最新提交的版本，使 Secret 生效。如果使用 Preview / 预览环境，也需要单独配置该环境的 Secret；优先使用独立预览目录，避免混用生产数据。

## 5. 检查读写

访问 `https://你的项目.pages.dev/api/health`，应得到：

```json
{ "ok": true, "storage": "webdav" }
```

健康接口只检查配置和表结构，**不会远程验证 WebDAV 密码或写权限**。随后试发一张图片、一个小 MP4，再换浏览器打开并播放、拖动视频；确认 WebDAV 目录中出现 `uploads/` 及对应文件。如果使用管理删除接口，再确认关联文件也能删除。

| 错误或现象                | 处理方式                                                          |
| ------------------------- | ----------------------------------------------------------------- |
| WebDAV 地址无效           | 使用完整 HTTPS 目录地址，不在 URL 中放账号密码或查询参数          |
| WebDAV 地址发生跳转       | 改成最终目录地址，检查目录末尾和服务的真实 DAV 入口               |
| WebDAV 认证失败或没有权限 | 核对用户名、应用密码及目录的读写权限                              |
| 无法创建上传目录          | 提前创建基础目录，确认账号能在其中创建子目录                      |
| `no such column: storage` | 按第 3 步升级 D1，然后重新部署                                    |
| 旧 R2 图片打不开          | 保留 `R2` 绑定与原桶；切换存储不会搬迁旧文件                      |
| 视频拖动慢                | 优先使用支持 Range 的 WebDAV 服务，文件尽量小，使用 H.264/AAC MP4 |

上传内容经 Pages 后端传到 WebDAV，播放也经 Pages 后端转发；无需把 WebDAV 目录设为公开或设置浏览器 CORS。当前没有断点续传和视频转码。未发布文件仍由后续上传触发过期清理。上线前请用你实际的 WebDAV 服务完成读写验证。
