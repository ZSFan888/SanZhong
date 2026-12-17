# D1 网页控制台初始化

当前版本首次访问会自动创建和升级数据表，正常部署无需执行本文件。以下保留为旧版本维护参考，不包含新版管理后台表，部署以 README 为准。

由 `migrations/0001_initial.sql` 和 `0002_media_storage.sql` 生成，已包含 R2 / WebDAV 存储位置字段。仅用于首次部署时新建的空数据库。在 Cloudflare → D1 SQL database → 选择数据库 → Console，按下面顺序逐个复制 SQL 代码块并点击 Execute / Run。每个代码块是一条完整语句，触发器的 BEGIN 到 END 必须一起复制。

表、索引和触发器都使用 IF NOT EXISTS，网页执行中断后可以重试。它不会升级已存在的表结构；已有站点不要用它代替后续迁移。

## 1. sessions

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
```

## 2. memories

```sql
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  nickname TEXT NOT NULL CHECK(length(nickname) BETWEEN 1 AND 20),
  text TEXT NOT NULL DEFAULT '' CHECK(length(text) <= 2000),
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0 CHECK(likes >= 0),
  has_image INTEGER NOT NULL DEFAULT 0,
  has_video INTEGER NOT NULL DEFAULT 0
);
```

## 3. memories_newest

```sql
CREATE INDEX IF NOT EXISTS memories_newest ON memories(created_at DESC, id DESC);
```

## 4. memories_popular

```sql
CREATE INDEX IF NOT EXISTS memories_popular ON memories(likes DESC, id DESC);
```

## 5. media

```sql
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  post_id TEXT REFERENCES memories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  storage TEXT NOT NULL DEFAULT 'r2' CHECK(storage IN ('r2', 'webdav'))
);
```

## 6. media_post

```sql
CREATE INDEX IF NOT EXISTS media_post ON media(post_id, position);
```

## 7. media_pending

```sql
CREATE INDEX IF NOT EXISTS media_pending ON media(created_at) WHERE post_id IS NULL;
```

## 8. likes

```sql
CREATE TABLE IF NOT EXISTS likes (
  post_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  PRIMARY KEY(post_id, session_id)
);
```

## 9. likes_insert

```sql
CREATE TRIGGER IF NOT EXISTS likes_insert AFTER INSERT ON likes BEGIN
  UPDATE memories SET likes = likes + 1 WHERE id = NEW.post_id;
END;
```

## 10. likes_delete

```sql
CREATE TRIGGER IF NOT EXISTS likes_delete AFTER DELETE ON likes BEGIN
  UPDATE memories SET likes = MAX(0, likes - 1) WHERE id = OLD.post_id;
END;
```

## 11. rate_limits

```sql
CREATE TABLE IF NOT EXISTS rate_limits (
  id TEXT PRIMARY KEY,
  used INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
```

## 12. rate_expiry

```sql
CREATE INDEX IF NOT EXISTS rate_expiry ON rate_limits(expires_at);
```

## 13. 建立迁移记录表

用于与 Wrangler 的迁移记录保持一致，之后切换到命令行时不会再次执行初始建表。

```sql
CREATE TABLE IF NOT EXISTS d1_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
```

## 14. 确认表、索引和触发器已创建

```sql
SELECT type, name FROM sqlite_schema WHERE name IN ('sessions', 'memories', 'media', 'likes', 'rate_limits', 'memories_newest', 'memories_popular', 'media_post', 'media_pending', 'rate_expiry', 'likes_insert', 'likes_delete', 'd1_migrations') ORDER BY type, name;
```

应看到 13 行：6 个表、5 个索引和 2 个触发器。确认前面步骤全部成功后，再执行最后一条。

## 15. 标记初始迁移已完成

```sql
INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0001_initial.sql');
```

## 16. 标记存储字段迁移已完成

```sql
INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0002_media_storage.sql');
```

完成后回到 [README 部署教程](../README.md)，选择 R2 或 WebDAV 并配置资源。已有旧站点按 [WebDAV 升级教程](webdav.md) 添加存储字段，不要重建数据库。
