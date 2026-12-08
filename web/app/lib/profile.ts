import "server-only";
import { cacheLife } from "next/cache";
import { query } from "./db";
import { PAGE_SIZE, type Item } from "./hn";

/**
 * Read-only HN user pages (/user, /submitted, /threads). Everything comes from
 * Postgres: the poller mirrors each account user's `users` row plus their
 * latest submissions (and comment parents) into `items`. Lists use the
 * items (by, time DESC) index with an exact, case-sensitive `by = $1`.
 */

// Same short lifetime as the other data pages in hn.ts (<=60s stale; expire
// < 5min keeps these out of prerendering). Keyed by the function arguments,
// i.e. per (id) or (id, page).
const POLL_CACHE = { stale: 30, revalidate: 30, expire: 60 };

const now = () => Math.floor(Date.now() / 1000);

/** Bounds request-supplied ids before they become cache keys / query params. */
export function toUserId(value: string | string[] | undefined) {
  const id = (Array.isArray(value) ? value[0] : value)?.trim();
  return id && id.length <= 64 ? id : undefined;
}

export type Profile = { id: string; created: number | null; karma: number | null; about: string | null };

export async function getProfile(id: string) {
  "use cache";
  cacheLife(POLL_CACHE);

  const [user] = await query<Profile>(
    `SELECT id, created, karma, about FROM users WHERE id = $1`,
    [id],
  );
  return { user: user ?? null, fetchedAt: now() };
}

type StoryRow = {
  id: number;
  type: Item["type"] | null;
  by: string | null;
  time: number | null;
  title: string | null;
  url: string | null;
  score: number | null;
  descendants: number | null;
};

export async function getSubmissions(id: string, page: number) {
  "use cache";
  cacheLife(POLL_CACHE);

  // One extra row tells us whether there's a next page without a count(*).
  const rows = await query<StoryRow>(
    `SELECT id, type, by, time, title, url, score, descendants
       FROM items
      WHERE by = $1 AND type IN ('story', 'job', 'poll')
        AND NOT deleted AND NOT dead
      ORDER BY time DESC, id DESC
      LIMIT $2 OFFSET $3`,
    [id, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE],
  );

  const stories: Item[] = rows.slice(0, PAGE_SIZE).map((r) => ({
    id: r.id,
    type: r.type ?? "story",
    by: r.by ?? undefined,
    time: r.time ?? 0,
    title: r.title ?? undefined,
    url: r.url ?? undefined,
    score: r.score ?? undefined,
    descendants: r.descendants ?? undefined,
  }));
  return { stories, hasMore: rows.length > PAGE_SIZE, fetchedAt: now() };
}

export type ThreadComment = {
  id: number;
  by: string;
  time: number;
  text: string | null;
  parent: number | null;
  /** Root story, when the whole parent chain is in `items`. */
  storyId: number | null;
  storyTitle: string | null;
};

// Walks up `parent` from each comment (bounded at 50 hops) until it reaches a
// non-comment (story/job/poll). If the chain is incomplete, storyId is null and
// the page links to the immediate parent instead.
const THREADS_SQL = `
WITH RECURSIVE c AS (
  SELECT id, by, time, text, parent
    FROM items
   WHERE by = $1 AND type = 'comment' AND NOT deleted AND NOT dead
   ORDER BY time DESC, id DESC
   LIMIT $2 OFFSET $3
), up AS (
  SELECT c.id AS cid, p.id, p.type, p.title, p.parent, 1 AS depth
    FROM c JOIN items p ON p.id = c.parent
  UNION ALL
  SELECT up.cid, p.id, p.type, p.title, p.parent, up.depth + 1
    FROM up JOIN items p ON p.id = up.parent
   WHERE up.type = 'comment' AND up.depth < 50
)
SELECT c.id, c.by, c.time, c.text, c.parent,
       root.id AS "storyId", root.title AS "storyTitle"
  FROM c
  LEFT JOIN LATERAL (
    SELECT up.id, up.title FROM up
     WHERE up.cid = c.id AND up.type <> 'comment'
     LIMIT 1
  ) root ON true
 ORDER BY c.time DESC, c.id DESC`;

export async function getThreads(id: string, page: number) {
  "use cache";
  cacheLife(POLL_CACHE);

  const rows = await query<ThreadComment>(THREADS_SQL, [
    id,
    PAGE_SIZE + 1,
    (page - 1) * PAGE_SIZE,
  ]);
  return {
    comments: rows.slice(0, PAGE_SIZE),
    hasMore: rows.length > PAGE_SIZE,
    fetchedAt: now(),
  };
}
