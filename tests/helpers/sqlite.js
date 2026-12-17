import { DatabaseSync } from "node:sqlite";

// Exercise the Cloudflare D1 API against real SQLite in local browser checks.
export function createTestDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind(...values) {
      return prepare(sql, values);
    },
    async first() {
      return sqlite.prepare(sql).get(...args) || null;
    },
    async all() {
      return { results: sqlite.prepare(sql).all(...args) };
    },
    async run() {
      const result = sqlite.prepare(sql).run(...args);
      return { results: [], meta: { changes: Number(result.changes) } };
    },
  });
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(({ sql, args }) => {
          const statement = sqlite.prepare(sql);
          return statement.columns().length
            ? { results: statement.all(...args) }
            : {
                results: [],
                meta: { changes: Number(statement.run(...args).changes) },
              };
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      sqlite.close();
    },
  };
}
