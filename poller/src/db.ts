import pg from "pg";
import schemaSql from "../../db/schema.sql";
import type { FeedName, HnItem, HnUser } from "./hn";

let pool: pg.Pool | undefined;
let migrated: Promise<void> | undefined;

export async function getPool(databaseUrl: string): Promise<pg.Pool> {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: databaseUrl,
      // One connection for the locked run loop, one for the concurrent embedding loop.
      max: 2,
      idleTimeoutMillis: 120_000,
      connectionTimeoutMillis: 10_000,
      // TODO: bundle the RDS CA and verify the cert (rejectUnauthorized: true).
      ssl: { rejectUnauthorized: false },
    });
    // Idle connections dropped while Lambda is frozen emit 'error'; unhandled, that crashes the process.
    pool.on("error", (err) => console.error(JSON.stringify({ msg: "pg pool error", error: String(err) })));
  }
  if (!migrated) {
    const p = pool;
    migrated = p.query(schemaSql).then(() => undefined);
    migrated.catch(() => (migrated = undefined));
  }
  await migrated;
  return pool;
}

type Queryable = pg.Pool | pg.PoolClient;

export async function withTransaction<T>(c: pg.PoolClient, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  await c.query("BEGIN");
  try {
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

const RUN_LOCK_KEY = "7262051731963412001";

// Session-level lock: must be taken and released on the same client.
export async function tryRunLock(c: pg.PoolClient): Promise<boolean> {
  const { rows } = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1::bigint) AS ok", [RUN_LOCK_KEY]);
  return rows[0]!.ok;
}

export async function releaseRunLock(c: pg.PoolClient): Promise<void> {
  await c.query("SELECT pg_advisory_unlock($1::bigint)", [RUN_LOCK_KEY]);
}

export async function getState<T>(db: Queryable, key: string): Promise<T | undefined> {
  const { rows } = await db.query<{ value: T }>("SELECT value FROM poller_state WHERE key = $1", [key]);
  return rows[0]?.value;
}

export async function setState(db: Queryable, key: string, value: unknown): Promise<void> {
  await db.query(
    `INSERT INTO poller_state (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );
}

export async function enqueueMissing(db: Queryable, ids: readonly number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const res = await db.query(
    `INSERT INTO fetch_queue (id)
     SELECT DISTINCT i FROM unnest($1::bigint[]) AS i
     WHERE NOT EXISTS (SELECT 1 FROM items WHERE items.id = i)
     ON CONFLICT (id) DO NOTHING`,
    [ids],
  );
  return res.rowCount ?? 0;
}

export async function enqueueRange(db: Queryable, from: number, to: number): Promise<number> {
  if (to < from) return 0;
  const res = await db.query(
    `INSERT INTO fetch_queue (id) SELECT generate_series($1::bigint, $2::bigint)
     ON CONFLICT (id) DO NOTHING`,
    [from, to],
  );
  return res.rowCount ?? 0;
}

// Feed items first, then newest ids. `exclude` stops failed ids being retried within a run.
export async function nextQueueBatch(db: Queryable, limit: number, exclude: readonly number[]): Promise<number[]> {
  // Two queries so the large remainder uses a backward PK index scan instead of sorting the queue.
  const inFeeds = await db.query<{ id: string }>(
    `SELECT q.id FROM fetch_queue q
     WHERE q.id IN (SELECT item_id FROM feeds) AND NOT (q.id = ANY($2::bigint[]))
     ORDER BY q.id DESC LIMIT $1`,
    [limit, exclude],
  );
  const ids = inFeeds.rows.map((r) => Number(r.id));
  if (ids.length < limit) {
    const rest = await db.query<{ id: string }>(
      `SELECT id FROM fetch_queue WHERE NOT (id = ANY($2::bigint[]))
       ORDER BY id DESC LIMIT $1`,
      [limit - ids.length, [...exclude, ...ids]],
    );
    for (const r of rest.rows) ids.push(Number(r.id));
  }
  return ids;
}

export async function queueSize(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM fetch_queue");
  return Number(rows[0]!.n);
}

export async function replaceFeed(p: pg.PoolClient, feed: FeedName, ids: readonly number[]): Promise<void> {
  await withTransaction(p, async (c) => {
    await c.query("DELETE FROM feeds WHERE feed = $1", [feed]);
    await c.query(
      `INSERT INTO feeds (feed, rank, item_id)
       SELECT $1, (t.ord - 1)::int, t.id FROM unnest($2::bigint[]) WITH ORDINALITY AS t(id, ord)`,
      [feed, ids],
    );
  });
}

export async function saveItems(p: pg.PoolClient, items: readonly HnItem[], resolvedIds: readonly number[]): Promise<number> {
  // ON CONFLICT DO UPDATE rejects a statement touching the same row twice.
  const byId = new Map(items.map((it) => [it.id, it]));
  const unique = [...byId.values()];
  const children = unique.flatMap((it) => [...(it.kids ?? []), ...(it.parts ?? [])]);

  return withTransaction(p, async (c) => {
    if (unique.length > 0) {
      await c.query(
        `INSERT INTO items (id, type, by, time, title, url, text, score, descendants,
                            parent, poll, kids, parts, deleted, dead, fetched_at)
         SELECT id, type, by, time, title, url, text, score, descendants, parent, poll,
                COALESCE(kids, '{}'), COALESCE(parts, '{}'),
                COALESCE(deleted, false), COALESCE(dead, false), now()
         FROM jsonb_to_recordset($1::jsonb) AS x(
           id bigint, type text, by text, time bigint, title text, url text, text text,
           score int, descendants int, parent bigint, poll bigint,
           kids bigint[], parts bigint[], deleted boolean, dead boolean)
         ON CONFLICT (id) DO UPDATE SET
           type = EXCLUDED.type, by = EXCLUDED.by, time = EXCLUDED.time,
           title = EXCLUDED.title, url = EXCLUDED.url, text = EXCLUDED.text,
           score = EXCLUDED.score, descendants = EXCLUDED.descendants,
           parent = EXCLUDED.parent, poll = EXCLUDED.poll,
           kids = EXCLUDED.kids, parts = EXCLUDED.parts,
           deleted = EXCLUDED.deleted, dead = EXCLUDED.dead,
           fetched_at = EXCLUDED.fetched_at,
           -- Re-embed when the embedded text changes; drop it when the item dies.
           embedding = CASE
             WHEN items.title IS DISTINCT FROM EXCLUDED.title OR items.url IS DISTINCT FROM EXCLUDED.url
               OR items.text IS DISTINCT FROM EXCLUDED.text OR EXCLUDED.deleted OR EXCLUDED.dead
             THEN NULL ELSE items.embedding END`,
        [JSON.stringify(unique)],
      );
    }
    if (resolvedIds.length > 0) {
      await c.query("DELETE FROM fetch_queue WHERE id = ANY($1::bigint[])", [resolvedIds]);
    }
    return enqueueMissing(c, children);
  });
}

export async function saveUsers(db: Queryable, users: readonly HnUser[]): Promise<void> {
  const unique = [...new Map(users.map((u) => [u.id, u])).values()];
  if (unique.length === 0) return;
  await db.query(
    `INSERT INTO users (id, created, karma, about, submitted, fetched_at)
     SELECT id, created, karma, about, COALESCE(submitted, '{}'), now()
     FROM jsonb_to_recordset($1::jsonb) AS x(
       id text, created bigint, karma int, about text, submitted bigint[])
     ON CONFLICT (id) DO UPDATE SET
       created = EXCLUDED.created, karma = EXCLUDED.karma, about = EXCLUDED.about,
       submitted = EXCLUDED.submitted, fetched_at = EXCLUDED.fetched_at`,
    [JSON.stringify(unique)],
  );
}

export async function accountUsernames(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ username: string }>("SELECT username FROM accounts ORDER BY id");
  return rows.map((r) => r.username);
}

// Ids (from `ids`) not yet in items, preserving input order.
export async function missingItems(db: Queryable, ids: readonly number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT t.id FROM unnest($1::bigint[]) WITH ORDINALITY AS t(id, ord)
     WHERE NOT EXISTS (SELECT 1 FROM items WHERE items.id = t.id)
     ORDER BY t.ord`,
    [ids],
  );
  return [...new Set(rows.map((r) => Number(r.id)))];
}

// For comments by these HN users, the first missing ancestor of each comment chain
// (walking up through stored comments), so the root story can be shown.
export async function missingAncestors(db: Queryable, hnIds: readonly string[], limit: number): Promise<number[]> {
  if (hnIds.length === 0) return [];
  const { rows } = await db.query<{ parent: string }>(
    `WITH RECURSIVE chain(id, parent, depth) AS (
       SELECT id, parent, 0 FROM items
       WHERE by = ANY($1::text[]) AND type = 'comment' AND parent IS NOT NULL
       UNION
       SELECT p.id, p.parent, c.depth + 1 FROM chain c JOIN items p ON p.id = c.parent
       WHERE p.type = 'comment' AND p.parent IS NOT NULL AND c.depth < 200
     )
     SELECT DISTINCT c.parent FROM chain c
     WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.id = c.parent)
     LIMIT $2`,
    [hnIds, limit],
  );
  return rows.map((r) => Number(r.parent));
}
