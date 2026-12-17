CREATE TABLE IF NOT EXISTS media_oss (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  post_id TEXT REFERENCES memories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  storage TEXT NOT NULL DEFAULT 'r2' CHECK(storage IN ('r2', 'webdav', 'oss'))
);
INSERT OR IGNORE INTO media_oss SELECT id,owner_id,post_id,name,mime,size,position,created_at,storage FROM media;
DROP TABLE media;
ALTER TABLE media_oss RENAME TO media;
CREATE INDEX IF NOT EXISTS media_post ON media(post_id, position);
CREATE INDEX IF NOT EXISTS media_pending ON media(created_at) WHERE post_id IS NULL;
