import fs from "node:fs/promises";

const schema = await fs.readFile(
  new URL("../migrations/0001_initial.sql", import.meta.url),
  "utf8",
);
// One-statement SQL blocks work in D1's web console and can be retried safely.
const statements = schema.match(
  /CREATE TRIGGER\b[\s\S]*?\bEND;|CREATE (?:TABLE|INDEX)\b[\s\S]*?;/g,
);
if (!statements || statements.length !== 12)
  throw new Error(
    "Initial schema changed; review the dashboard SQL generator.",
  );

const markdown = [
  "# D1 网页控制台初始化",
  "",
  "由 `migrations/0001_initial.sql` 生成。仅用于首次部署时新建的空数据库。在 Cloudflare → D1 SQL database → 选择数据库 → Console，按下面顺序逐个复制 SQL 代码块并点击 Execute / Run。每个代码块是一条完整语句，触发器的 BEGIN 到 END 必须一起复制。",
  "",
  "表、索引和触发器都使用 IF NOT EXISTS，网页执行中断后可以重试。它不会升级已存在的表结构；已有站点不要用它代替后续迁移。",
  "",
];
statements.forEach((sql, index) => {
  const safe = sql.replace(
    /^CREATE (TABLE|INDEX|TRIGGER)\b/,
    "CREATE $1 IF NOT EXISTS",
  );
  markdown.push(
    `## ${index + 1}. ${sql.match(/^CREATE (?:TABLE|INDEX|TRIGGER)\s+(\w+)/)[1]}`,
    "",
    "```sql",
    safe,
    "```",
    "",
  );
});
markdown.push(
  "## 13. 建立迁移记录表",
  "",
  "用于与 Wrangler 的迁移记录保持一致，之后切换到命令行时不会再次执行初始建表。",
  "",
  "```sql",
  "CREATE TABLE IF NOT EXISTS d1_migrations (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  name TEXT UNIQUE,",
  "  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL",
  ");",
  "```",
  "",
  "## 14. 确认表、索引和触发器已创建",
  "",
  "```sql",
  "SELECT type, name FROM sqlite_schema WHERE name IN ('sessions', 'memories', 'media', 'likes', 'rate_limits', 'memories_newest', 'memories_popular', 'media_post', 'media_pending', 'rate_expiry', 'likes_insert', 'likes_delete', 'd1_migrations') ORDER BY type, name;",
  "```",
  "",
  "应看到 13 行：6 个表、5 个索引和 2 个触发器。确认前面步骤全部成功后，再执行最后一条。",
  "",
  "## 15. 标记初始迁移已完成",
  "",
  "```sql",
  "INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0001_initial.sql');",
  "```",
  "",
  "完成后回到 [README 部署教程](../README.md)，继续创建 R2 存储桶并配置资源绑定。",
  "",
);
await fs.writeFile(
  new URL("../docs/d1-dashboard-init.md", import.meta.url),
  markdown.join("\n"),
);
