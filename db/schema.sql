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
