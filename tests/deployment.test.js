import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";

test("D1 web-console instructions create the same schema and support safe retries", async () => {
  const canonical = await fs.readFile(
    new URL("../migrations/0001_initial.sql", import.meta.url),
    "utf8",
  );
  const upgrade = await fs.readFile(
    new URL("../migrations/0002_media_storage.sql", import.meta.url),
    "utf8",
  );
  const guide = await fs.readFile(
    new URL("../docs/d1-dashboard-init.md", import.meta.url),
    "utf8",
  );
  const blocks = [...guide.matchAll(/```sql\n([\s\S]*?)\n```/g)].map(
    (match) => match[1],
  );
  assert.equal(blocks.length, 16);
  const fromMigration = new DatabaseSync(":memory:");
  const fromConsole = new DatabaseSync(":memory:");
  try {
    fromMigration.exec(canonical);
    fromMigration.exec(upgrade);
    for (let retry = 0; retry < 2; retry++)
      for (const sql of blocks) fromConsole.exec(sql);
    const objects = (db) =>
      db
        .prepare(
          "SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY type, name",
        )
        .all();
    assert.deepEqual(objects(fromConsole), objects(fromMigration));
    for (const table of [
      "sessions",
      "memories",
      "media",
      "likes",
      "rate_limits",
    ])
      assert.deepEqual(
        fromConsole.prepare(`PRAGMA table_info(${table})`).all(),
        fromMigration.prepare(`PRAGMA table_info(${table})`).all(),
      );
    assert.equal(
      fromConsole
        .prepare("SELECT COUNT(*) AS count FROM d1_migrations WHERE name = ?")
        .get("0001_initial.sql").count,
      1,
    );
    assert.equal(
      fromConsole
        .prepare("SELECT COUNT(*) AS count FROM d1_migrations WHERE name = ?")
        .get("0002_media_storage.sql").count,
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

test("storage migration preserves existing R2 attachments", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      await fs.readFile(
        new URL("../migrations/0001_initial.sql", import.meta.url),
        "utf8",
      ),
    );
    db.exec(
      "INSERT INTO media(id,owner_id,name,mime,size,created_at) VALUES('old-file','owner','photo.jpg','image/jpeg',3,1)",
    );
    db.exec(
      await fs.readFile(
        new URL("../migrations/0002_media_storage.sql", import.meta.url),
        "utf8",
      ),
    );
    assert.equal(
      db.prepare("SELECT storage FROM media WHERE id='old-file'").get().storage,
      "r2",
    );
  } finally {
    db.close();
  }
});
