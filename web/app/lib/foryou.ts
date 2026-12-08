import "server-only";
import { query } from "./db";
import { PAGE_SIZE, type Item } from "./hn";

/**
 * Per-user recommendations from pgvector embeddings.
 *
 * The user's taste vector is the average of the (normalized Titan) embeddings
 * of their latest HISTORY_SIZE items (stories + comments) where items.by is
 * their account username, matched exactly (`by = $1`) so the (by, time DESC)
 * index serves it. Stories are ranked by cosine distance to that vector.
 *
 * Not cached: the result is per-user and the caller reads the session cookie.
 */

const HISTORY_SIZE = 20;

// HNSW returns at most hnsw.ef_search candidates per scan (default 40), and
// our filters (own stories, dead/deleted) run after the index, so deep pages
// need a larger ef_search. pgvector caps it at 1000, which bounds how deep
// pagination can go.
export const MAX_PAGES = 10;
const efSearchFor = (offset: number) =>
  Math.min(1000, Math.max(40, 2 * (offset + PAGE_SIZE) + 40));

type Row = {
  id: number;
  by: string | null;
  time: number | null;
  title: string | null;
  url: string | null;
  score: number | null;
  descendants: number | null;
  distance: number;
};

// One round trip. Notes on index use:
// - The WHERE repeats the partial index predicate (type = 'story' AND
//   embedding IS NOT NULL) so the HNSW index applies.
// - ORDER BY is `embedding <=> <scalar subquery>` ascending with LIMIT. The
//   subquery becomes an InitPlan param, i.e. a constant for the scan, which is
//   what an index ORDER BY needs (joining `u` and ordering by `u.v` would not
//   use the index).
// - `u` is computed once; set_config(..., true) sets hnsw.ef_search for this
//   statement's implicit transaction only. The one-time filter
//   `(SELECT v FROM u) IS NOT NULL` evaluates `u` before the index scan reads
//   ef_search, and short-circuits to zero rows when the user has no history.
const SQL = `
WITH u AS (
  SELECT avg(t.embedding) AS v,
         set_config('hnsw.ef_search', $4, true) AS ef
    FROM (SELECT embedding FROM items
           WHERE by = $1 AND embedding IS NOT NULL
           ORDER BY time DESC
           LIMIT ${HISTORY_SIZE}) t
)
SELECT i.id, i.by, i.time, i.title, i.url, i.score, i.descendants,
       i.embedding <=> (SELECT v FROM u) AS distance
  FROM items i
 WHERE i.type = 'story'
   AND i.embedding IS NOT NULL
   AND (SELECT v FROM u) IS NOT NULL
   AND i.by IS DISTINCT FROM $1
   AND NOT i.deleted AND NOT i.dead
 ORDER BY i.embedding <=> (SELECT v FROM u)
 LIMIT $2 OFFSET $3`;

export async function getForYouPage(username: string, page: number) {
  const offset = (page - 1) * PAGE_SIZE;
  const rows = await query<Row>(SQL, [
    username,
    PAGE_SIZE,
    offset,
    String(efSearchFor(offset)),
  ]);

  // Zero rows on page 1 means no embedded history (the query is gated on it).
  const stories: Item[] = rows.map((r) => ({
    id: r.id,
    type: "story",
    by: r.by ?? undefined,
    time: r.time ?? 0,
    title: r.title ?? undefined,
    url: r.url ?? undefined,
    score: r.score ?? undefined,
    descendants: r.descendants ?? undefined,
  }));

  return {
    stories,
    hasMore: stories.length === PAGE_SIZE && page < MAX_PAGES,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}
