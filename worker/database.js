import { initialStatements, adminStatements } from "./schema.js";

const pending = new WeakMap();
export function ensureDatabase(db) {
  if (!pending.has(db)) {
    const task = initialize(db).catch((error) => {
      pending.delete(db);
      throw error;
    });
    pending.set(db, task);
  }
  return pending.get(db);
}

async function initialize(db) {
  try {
    if (
      await db
        .prepare("SELECT name FROM d1_migrations WHERE name='0003_admin.sql'")
        .first()
    )
      return;
  } catch {
    // A new database has no migration table yet.
  }
  await db.batch(initialStatements.map((sql) => db.prepare(sql)));
  const columns = await db.prepare("PRAGMA table_info(media)").all();
  if (!columns.results.some((column) => column.name === "storage")) {
    try {
      await db
        .prepare(
          "ALTER TABLE media ADD COLUMN storage TEXT NOT NULL DEFAULT 'r2' CHECK(storage IN ('r2', 'webdav'))",
        )
        .run();
    } catch (error) {
      // Another isolate may have completed this migration between the query and ALTER.
      const current = await db.prepare("PRAGMA table_info(media)").all();
      if (!current.results.some((column) => column.name === "storage"))
        throw error;
    }
  }
  await db.batch([
    ...adminStatements.map((sql) => db.prepare(sql)),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)",
    ),
  ]);
  await db.batch(
    ["0001_initial.sql", "0002_media_storage.sql", "0003_admin.sql"].map(
      (name) =>
        db
          .prepare("INSERT OR IGNORE INTO d1_migrations(name) VALUES(?)")
          .bind(name),
    ),
  );
}
