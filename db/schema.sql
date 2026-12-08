-- Shared contract between the poller (writer) and the Next app (reader).
-- Idempotent: the poller runs this on every cold start.

-- One row per HN item, mirroring /v0/item/<id>.json.
CREATE TABLE IF NOT EXISTS items (
  id          BIGINT PRIMARY KEY,
  type        TEXT,                 -- story | comment | job | poll | pollopt
  by          TEXT,
  time        BIGINT,               -- unix seconds
  title       TEXT,
  url         TEXT,
  text        TEXT,
  score       INTEGER,
  descendants INTEGER,
  parent      BIGINT,
  poll        BIGINT,
  kids        BIGINT[] NOT NULL DEFAULT '{}',  -- ranked display order
  parts       BIGINT[] NOT NULL DEFAULT '{}',
  deleted     BOOLEAN NOT NULL DEFAULT FALSE,
  dead        BOOLEAN NOT NULL DEFAULT FALSE,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS items_parent_idx ON items (parent);
-- /comments: newest live comments first.
CREATE INDEX IF NOT EXISTS items_live_comments_idx
  ON items (id DESC) WHERE type = 'comment' AND NOT deleted AND NOT dead;

-- One row per HN user, mirroring /v0/user/<id>.json.
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  created    BIGINT,
  karma      INTEGER,
  about      TEXT,
  submitted  BIGINT[] NOT NULL DEFAULT '{}',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ranked story lists. feed is one of: top, new, best, ask, show, job
-- (from topstories, newstories, beststories, askstories, showstories, jobstories).
-- Each poll replaces a feed's rows in one transaction. rank is 0-based.
CREATE TABLE IF NOT EXISTS feeds (
  feed    TEXT    NOT NULL,
  rank    INTEGER NOT NULL,
  item_id BIGINT  NOT NULL,
  PRIMARY KEY (feed, rank)
);

-- Item ids known to exist but not yet fetched (feed entries, kids of stored
-- items, new ids above the last maxitem). Drained a bounded amount each run.
CREATE TABLE IF NOT EXISTS fetch_queue (
  id          BIGINT PRIMARY KEY,
  enqueued_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Small key/value store for poller bookkeeping, e.g.
--   'last_max_item' -> 41234567, 'last_run' -> {"at": "...", "fetched": 812}
CREATE TABLE IF NOT EXISTS poller_state (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- Site accounts for username/password auth (distinct from `users`, which
-- mirrors HN profiles). Usernames keep their display case; uniqueness is
-- case-insensitive. salt is the bcrypt salt from genSalt; password_hash is
-- bcrypt(password, salt) (the hash also embeds the salt).
-- NOTE: web/app/lib/auth.ts repeats these statements verbatim to create the
-- tables lazily; keep the two in sync.
CREATE TABLE IF NOT EXISTS accounts (
  id            BIGSERIAL PRIMARY KEY,
  username      TEXT NOT NULL,
  salt          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_username_lower_idx ON accounts (lower(username));

-- Login sessions. token_hash is the sha256 hex of the random cookie token,
-- so a DB leak does not expose usable session cookies.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account_id_idx ON sessions (account_id);

-- "For you" feed: pgvector embeddings of item text, written by the poller
-- (Bedrock amazon.titan-embed-text-v2:0, 1024 dims, normalized). NULL = not yet embedded, or not
-- embedded at all (other users' comments, deleted/dead/empty). Compare with cosine `<=>`.
-- CREATE EXTENSION needs rds_superuser (the RDS master user has it).
CREATE EXTENSION IF NOT EXISTS vector;
-- Drop an embedding column of another model's size (was Titan, vector(512));
-- its dependent indexes go with it and are recreated below.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute
              WHERE attrelid = 'items'::regclass AND attname = 'embedding' AND NOT attisdropped
                AND format_type(atttypid, atttypmod) <> 'vector(1024)') THEN
    ALTER TABLE items DROP COLUMN embedding;
  END IF;
END $$;
ALTER TABLE items ADD COLUMN IF NOT EXISTS embedding vector(1024);
CREATE INDEX IF NOT EXISTS items_story_embedding_hnsw
  ON items USING hnsw (embedding vector_cosine_ops)
  WHERE type = 'story' AND embedding IS NOT NULL;
-- A user's latest items (web: latest 20 by `by`; poller: account users' items).
CREATE INDEX IF NOT EXISTS items_by_time_idx ON items (by, time DESC);
-- Poller's embedding work list: newest un-embedded stories / comments.
CREATE INDEX IF NOT EXISTS items_embed_todo_idx
  ON items (type, id DESC) WHERE embedding IS NULL AND NOT deleted AND NOT dead;
