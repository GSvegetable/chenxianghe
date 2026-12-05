CREATE TABLE IF NOT EXISTS posts (
  message_id INTEGER PRIMARY KEY,
  body TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  link TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_posted_at ON posts(posted_at DESC);
