// Implements only the application's fixed statements; no SQL is accepted from users.
export const emptyState = () => ({
  version: 1,
  sessions: [],
  memories: [],
  media: [],
  likes: [],
  rate_limits: [],
  admin_sessions: [],
  app_settings: [],
});
const copy = (value) => structuredClone(value);
export function createDatabase(state) {
  let dirty = false;
  function execute(raw, args) {
    const sql = raw.replace(/\s+/g, " ").trim();
    const result = (rows = [], changes = 0) => ({
      results: rows.map(copy),
      meta: { changes },
    });
    const table = (name) => state[name];
    const insert = (name, row, unique) => {
      if (unique && table(name).some(unique)) return result([], 0);
      table(name).push(row);
      dirty = true;
      return result([], 1);
    };
    const remove = (name, predicate) => {
      const before = table(name).length;
      state[name] = table(name).filter((row) => !predicate(row));
      const changed = before - table(name).length;
      dirty ||= !!changed;
      return result([], changed);
    };
    if (sql.startsWith("SELECT name FROM d1_migrations"))
      return result([{ name: "0004_memory_device.sql" }]);
    if (sql === "SELECT * FROM app_settings WHERE id=1")
      return result(state.app_settings);
    if (sql.startsWith("INSERT OR IGNORE INTO app_settings")) {
      const [password_hash, password_salt, config, updated_at] = args;
      return insert(
        "app_settings",
        { id: 1, password_hash, password_salt, config, updated_at },
        () => true,
      );
    }
    if (sql.startsWith("UPDATE app_settings")) {
      const row = state.app_settings[0];
      if (!row) return result();
      if (sql.includes("password_hash"))
        [row.password_hash, row.password_salt, row.updated_at] = args;
      else [row.config, row.updated_at] = args;
      dirty = true;
      return result([], 1);
    }
    if (sql.startsWith("INSERT INTO admin_sessions"))
      return insert("admin_sessions", {
        token_hash: args[0],
        expires_at: args[1],
      });
    if (sql.startsWith("INSERT INTO sessions"))
      return insert("sessions", { id: args[0], expires_at: args[1] });
    if (sql.startsWith("SELECT token_hash FROM admin_sessions"))
      return result(
        state.admin_sessions.filter(
          (r) => r.token_hash === args[0] && r.expires_at > args[1],
        ),
      );
    if (sql.startsWith("SELECT id FROM sessions"))
      return result(
        state.sessions.filter(
          (r) => r.id === args[0] && r.expires_at > args[1],
        ),
      );
    if (sql === "DELETE FROM admin_sessions")
      return remove("admin_sessions", () => true);
    if (sql.startsWith("DELETE FROM admin_sessions WHERE token_hash"))
      return remove("admin_sessions", (r) => r.token_hash === args[0]);
    for (const name of ["admin_sessions", "sessions", "rate_limits"])
      if (sql.startsWith(`DELETE FROM ${name} WHERE expires_at`))
        return remove(name, (r) => r.expires_at < args[0]);
    if (sql.startsWith("INSERT INTO rate_limits")) {
      const auth = sql.includes("VALUES(?,1,?)");
      const [id, cost, expires, limit] = auth
        ? [args[0], 1, args[1], 10]
        : args;
      let row = state.rate_limits.find((r) => r.id === id);
      if (row && row.used + cost > limit) return result();
      if (row) row.used += cost;
      else {
        row = { id, used: cost, expires_at: expires };
        state.rate_limits.push(row);
      }
      dirty = true;
      return result([row], 1);
    }
    if (sql.startsWith("INSERT INTO media")) {
      const [id, owner_id, name, mime, size, created_at, storage] = args;
      return insert("media", {
        id,
        owner_id,
        name,
        mime,
        size,
        created_at,
        storage,
        post_id: null,
        position: 0,
      });
    }
    if (sql.startsWith("SELECT id,storage FROM media WHERE post_id IS NULL"))
      return result(
        state.media
          .filter((r) => r.post_id === null && r.created_at < args[0])
          .slice(0, 20),
      );
    if (sql.startsWith("DELETE FROM media WHERE id"))
      return remove(
        "media",
        (r) =>
          r.id === args[0] &&
          (args.length > 1 ? r.post_id === args[1] : r.post_id === null),
      );
    if (sql.startsWith("SELECT id,owner_id FROM memories"))
      return result(state.memories.filter((r) => r.id === args[0]));
    if (sql.startsWith("SELECT id,mime FROM media WHERE id IN")) {
      const ids = args.slice(0, -2),
        owner = args.at(-2),
        created = args.at(-1);
      return result(
        state.media.filter(
          (r) =>
            ids.includes(r.id) &&
            r.owner_id === owner &&
            r.post_id === null &&
            r.created_at > created,
        ),
      );
    }
    if (sql.startsWith("INSERT INTO memories")) {
      const [
        id,
        owner_id,
        nickname,
        text,
        color,
        created_at,
        has_image,
        has_video,
        device_info,
      ] = args;
      if (args.length > 9) {
        const ids = args.slice(9, -2);
        if (
          state.media.filter(
            (r) =>
              ids.includes(r.id) &&
              r.owner_id === args.at(-2) &&
              r.post_id === null,
          ).length !== args.at(-1)
        )
          return result();
      }
      return insert(
        "memories",
        {
          id,
          owner_id,
          nickname,
          text,
          color,
          created_at,
          has_image,
          has_video,
          device_info,
          likes: 0,
        },
        (r) => r.id === id,
      );
    }
    if (sql.startsWith("UPDATE media SET post_id")) {
      const [post_id, position, id, owner_id] = args;
      const row = state.media.find(
        (r) => r.id === id && r.owner_id === owner_id && r.post_id === null,
      );
      if (
        !row ||
        !state.memories.some((r) => r.id === post_id && r.owner_id === owner_id)
      )
        return result();
      Object.assign(row, { post_id, position });
      dirty = true;
      return result([], 1);
    }
    if (sql.startsWith("SELECT id,nickname,text,color,created_at")) {
      let rows = state.memories.slice();
      if (sql.includes("has_image = 1")) rows = rows.filter((r) => r.has_image);
      if (sql.includes("has_video = 1")) rows = rows.filter((r) => r.has_video);
      if (sql.includes("has_image = 0 AND has_video = 0"))
        rows = rows.filter((r) => !r.has_image && !r.has_video);
      const score = sql.includes("ORDER BY likes") ? "likes" : "created_at";
      const ascending = sql.includes(`ORDER BY ${score} ASC`);
      const hasHash = sql.includes("substr(id, 1, 6) = ?");
      if (hasHash) rows = rows.filter((r) => r.id.slice(0, 6) === args[1]);
      const cursorStart = hasHash ? 2 : 1;
      if (args.length > cursorStart + 1) {
        const value = args[cursorStart],
          id = args[cursorStart + 2];
        rows = rows.filter((r) =>
          ascending
            ? r[score] > value || (r[score] === value && r.id > id)
            : r[score] < value || (r[score] === value && r.id < id),
        );
      }
      rows.sort(
        (a, b) =>
          (ascending ? 1 : -1) *
          (a[score] - b[score] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      );
      return result(
        rows.slice(0, args.at(-1)).map((r) => ({
          ...r,
          liked: state.likes.some(
            (l) => l.post_id === r.id && l.session_id === args[0],
          ),
        })),
      );
    }
    if (sql === "SELECT COUNT(*) AS count FROM memories")
      return result([{ count: state.memories.length }]);
    if (sql.startsWith("SELECT id,post_id,name,mime,size FROM media"))
      return result(
        state.media
          .filter((r) => args.includes(r.post_id))
          .sort((a, b) => a.position - b.position),
      );
    if (sql.startsWith("SELECT id FROM memories WHERE id"))
      return result(state.memories.filter((r) => r.id === args[0]));
    if (sql.startsWith("SELECT likes FROM memories"))
      return result(state.memories.filter((r) => r.id === args[0]));
    if (sql.startsWith("INSERT OR IGNORE INTO likes")) {
      const [post_id, session_id] = args;
      if (
        state.likes.some(
          (r) => r.post_id === post_id && r.session_id === session_id,
        )
      )
        return result();
      const post = state.memories.find((r) => r.id === post_id);
      if (post) post.likes++;
      return insert("likes", { post_id, session_id });
    }
    if (sql.startsWith("DELETE FROM likes")) {
      const removed = remove(
        "likes",
        (r) => r.post_id === args[0] && r.session_id === args[1],
      );
      const post = state.memories.find((r) => r.id === args[0]);
      if (post) post.likes = Math.max(0, post.likes - removed.meta.changes);
      return removed;
    }
    if (sql.startsWith("SELECT mime,size,storage FROM media"))
      return result(
        state.media.filter((r) => r.id === args[0] && r.post_id !== null),
      );
    if (sql.startsWith("SELECT id,storage FROM media WHERE post_id ="))
      return result(state.media.filter((r) => r.post_id === args[0]));
    if (sql.startsWith("DELETE FROM memories WHERE id")) {
      remove("media", (r) => r.post_id === args[0]);
      remove("likes", (r) => r.post_id === args[0]);
      return remove("memories", (r) => r.id === args[0]);
    }
    if (sql === "SELECT id FROM memories LIMIT 1")
      return result(state.memories.slice(0, 1));
    if (sql === "SELECT storage FROM media LIMIT 1")
      return result(state.media.slice(0, 1));
    throw Error("Unsupported internal database statement");
  }
  function prepare(sql, args = []) {
    return {
      bind: (...values) => prepare(sql, values),
      first: async () => execute(sql, args).results[0] || null,
      all: async () => execute(sql, args),
      run: async () => execute(sql, args),
      sql,
      args,
    };
  }
  return {
    prepare,
    batch: async (statements) => statements.map((s) => execute(s.sql, s.args)),
    get dirty() {
      return dirty;
    },
  };
}

export function pruneState(state) {
  const now = Date.now();
  for (const key of ["sessions", "admin_sessions", "rate_limits"])
    state[key] = state[key].filter((r) => r.expires_at > now);
}
