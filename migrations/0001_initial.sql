PRAGMA foreign_keys = ON;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE memories (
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

CREATE INDEX memories_newest ON memories(created_at DESC, id DESC);
CREATE INDEX memories_popular ON memories(likes DESC, id DESC);

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  post_id TEXT REFERENCES memories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX media_post ON media(post_id, position);
CREATE INDEX media_pending ON media(created_at) WHERE post_id IS NULL;

CREATE TABLE likes (
  post_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  PRIMARY KEY(post_id, session_id)
);

CREATE TRIGGER likes_insert AFTER INSERT ON likes BEGIN
  UPDATE memories SET likes = likes + 1 WHERE id = NEW.post_id;
END;
CREATE TRIGGER likes_delete AFTER DELETE ON likes BEGIN
  UPDATE memories SET likes = MAX(0, likes - 1) WHERE id = OLD.post_id;
END;

CREATE TABLE rate_limits (
  id TEXT PRIMARY KEY,
  used INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX rate_expiry ON rate_limits(expires_at);
