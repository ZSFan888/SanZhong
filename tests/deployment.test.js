import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";

test("D1 web-console instructions create the same schema and support safe retries", async () => {
  const canonical = await fs.readFile(
    new URL("../migrations/0001_initial.sql", import.meta.url),
    "utf8",
  );
  const guide = await fs.readFile(
    new URL("../docs/d1-dashboard-init.md", import.meta.url),
    "utf8",
  );
  const blocks = [...guide.matchAll(/```sql\n([\s\S]*?)\n```/g)].map(
    (match) => match[1],
  );
  assert.equal(blocks.length, 15);
  const fromMigration = new DatabaseSync(":memory:");
  const fromConsole = new DatabaseSync(":memory:");
  try {
    fromMigration.exec(canonical);
    for (let retry = 0; retry < 2; retry++)
      for (const sql of blocks) fromConsole.exec(sql);
    const objects = (db) =>
      db
        .prepare(
          "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY type, name",
        )
        .all();
    assert.deepEqual(objects(fromConsole), objects(fromMigration));
    assert.equal(
      fromConsole
        .prepare("SELECT COUNT(*) AS count FROM d1_migrations WHERE name = ?")
        .get("0001_initial.sql").count,
      1,
    );
    fromConsole
      .prepare(
        "INSERT INTO memories(id, owner_id, nickname, text, color, created_at) VALUES(?,?,?,?,?,?)",
      )
      .run("test-post", "owner", "同学", "留言", "green", 1);
    fromConsole
      .prepare("INSERT INTO likes(post_id,session_id) VALUES(?,?)")
      .run("test-post", "viewer");
    assert.equal(
      fromConsole.prepare("SELECT likes FROM memories").get().likes,
      1,
    );
    fromConsole.prepare("DELETE FROM likes").run();
    assert.equal(
      fromConsole.prepare("SELECT likes FROM memories").get().likes,
      0,
    );
  } finally {
    fromMigration.close();
    fromConsole.close();
  }
});
