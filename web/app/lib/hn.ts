import "server-only";
import { cacheLife } from "next/cache";
import { query } from "./db";

export const PAGE_SIZE = 30;

export type Feed = "top" | "new" | "best" | "show" | "ask" | "job";

export type Item = {
  id: number;
  type: "story" | "comment" | "job" | "poll" | "pollopt";
  by?: string;
  time: number;
  title?: string;
  url?: string;
  text?: string;
  score?: number;
  descendants?: number;
  parent?: number;
  kids?: number[];
  deleted?: boolean;
  dead?: boolean;
};

// <=60s stale; expire < 5min keeps these out of prerendering.
const POLL_CACHE = { stale: 30, revalidate: 30, expire: 60 };

const COLUMNS = [
  "id", "type", "by", "time", "title", "url", "text", "score", "descendants",
  "parent", "kids", "deleted", "dead",
];
const ITEM_COLS = COLUMNS.join(", ");
const cols = (alias: string) => COLUMNS.map((c) => `${alias}.${c}`).join(", ");

type ItemRow = {
  id: number;
  type: Item["type"] | null;
  by: string | null;
  time: number | null;
  title: string | null;
  url: string | null;
  text: string | null;
  score: number | null;
  descendants: number | null;
  parent: number | null;
  kids: number[];
  deleted: boolean;
  dead: boolean;
};

function toItem(r: ItemRow): Item {
  return {
    id: r.id,
    type: r.type ?? "story",
    by: r.by ?? undefined,
    time: r.time ?? 0,
    title: r.title ?? undefined,
    url: r.url ?? undefined,
    text: r.text ?? undefined,
    score: r.score ?? undefined,
    descendants: r.descendants ?? undefined,
    parent: r.parent ?? undefined,
    kids: r.kids,
    deleted: r.deleted,
    dead: r.dead,
  };
}

const now = () => Math.floor(Date.now() / 1000);

export async function getFeedPage(feed: Feed, page: number) {
  "use cache";
  cacheLife(POLL_CACHE);

  const start = (page - 1) * PAGE_SIZE;
  const [rows, [{ count }]] = await Promise.all([
    query<ItemRow>(
      `SELECT ${cols("i")}
         FROM feeds f
         JOIN items i ON i.id = f.item_id
        WHERE f.feed = $1 AND f.rank >= $2 AND f.rank < $3
          AND NOT i.deleted AND NOT i.dead
        ORDER BY f.rank`,
      [feed, start, start + PAGE_SIZE],
    ),
    query<{ count: number }>(
      `SELECT count(*) AS count FROM feeds WHERE feed = $1`,
      [feed],
    ),
  ]);

  return {
    stories: rows.map(toItem),
    totalPages: Math.max(1, Math.ceil(count / PAGE_SIZE)),
    fetchedAt: now(),
  };
}

export type ItemNode = Item & { children: ItemNode[] };

export async function getItemTree(id: number) {
  "use cache";
  cacheLife(POLL_CACHE);

  const rows = await query<ItemRow>(
    `WITH RECURSIVE tree AS (
       SELECT ${ITEM_COLS} FROM items WHERE id = $1 AND NOT deleted
       UNION ALL
       SELECT ${cols("c")}
         FROM items c JOIN tree t ON c.parent = t.id
        WHERE NOT c.deleted
     )
     SELECT * FROM tree`,
    [id],
  );

  const nodes = new Map<number, ItemNode>();
  for (const r of rows) nodes.set(r.id, { ...toItem(r), children: [] });
  for (const node of nodes.values()) {
    if (node.id !== id && node.parent !== undefined) {
      nodes.get(node.parent)?.children.push(node);
    }
  }
  // Order by parent's kids; unknown children last by id.
  for (const node of nodes.values()) {
    if (node.children.length < 2) continue;
    const pos = new Map((node.kids ?? []).map((k, i) => [k, i]));
    node.children.sort(
      (a, b) =>
        (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || a.id - b.id,
    );
  }

  return { tree: nodes.get(id) ?? null, fetchedAt: now() };
}

export async function getRecentComments(before?: number) {
  "use cache";
  cacheLife(POLL_CACHE);

  const live = `type = 'comment' AND NOT deleted AND NOT dead`;
  const rows = before
    ? await query<ItemRow>(
        `SELECT ${ITEM_COLS} FROM items
          WHERE ${live} AND id < $1 ORDER BY id DESC LIMIT $2`,
        [before, PAGE_SIZE],
      )
    : await query<ItemRow>(
        `SELECT ${ITEM_COLS} FROM items
          WHERE ${live} ORDER BY id DESC LIMIT $1`,
        [PAGE_SIZE],
      );

  const comments = rows.map(toItem);
  return {
    comments,
    next: comments.length === PAGE_SIZE ? comments.at(-1)!.id : undefined,
    fetchedAt: now(),
  };
}
