ALTER TABLE media ADD COLUMN storage TEXT NOT NULL DEFAULT 'r2' CHECK(storage IN ('r2', 'webdav'));
