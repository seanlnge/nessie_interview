import { cacheLife } from "next/cache";

const BASE = "https://hacker-news.firebaseio.com/v0";
export const PAGE_SIZE = 30;

// Story-list endpoints from the API README ("Live Data").
export const FEEDS = {
  top: "topstories",
  new: "newstories",
  best: "beststories",
  show: "showstories",
  ask: "askstories",
  job: "jobstories",
} as const;
export type Feed = keyof typeof FEEDS;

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

async function getItem(id: number): Promise<Item | null> {
  const res = await fetch(`${BASE}/item/${id}.json`);
  if (!res.ok) return null;
  return res.json();
}

const live = (i: Item | null): i is Item => !!i && !i.deleted && !i.dead;

export async function getFeedPage(feed: Feed, page: number) {
  "use cache";
  cacheLife("minutes");

  const res = await fetch(`${BASE}/${FEEDS[feed]}.json`);
  if (!res.ok) throw new Error(`${FEEDS[feed]} failed: ${res.status}`);
  const ids: number[] = await res.json();

  const start = (page - 1) * PAGE_SIZE;
  const items = await Promise.all(
    ids.slice(start, start + PAGE_SIZE).map(getItem),
  );

  return {
    stories: items.filter(live),
    totalPages: Math.max(1, Math.ceil(ids.length / PAGE_SIZE)),
    // Taken inside the cache scope so ages line up with this snapshot.
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}

export type ItemNode = Item & { children: ItemNode[] };

// The README's advice: "Load the item and get their IDs, then load them."
// Fetches the whole comment tree for an item, each level in parallel.
async function loadTree(id: number): Promise<ItemNode | null> {
  const item = await getItem(id);
  if (!item || item.deleted) return null;
  const children = await Promise.all((item.kids ?? []).map(loadTree));
  return { ...item, children: children.filter((c): c is ItemNode => c !== null) };
}

export async function getItemTree(id: number) {
  "use cache";
  cacheLife("minutes");

  const tree = await loadTree(id);
  return { tree, fetchedAt: Math.floor(Date.now() / 1000) };
}

// There is no comments endpoint, so walk backward from maxitem (as the README
// suggests) and keep only comments. `before` is a cursor: the id to start at.
export async function getRecentComments(before?: number) {
  "use cache";
  cacheLife("minutes");

  let cursor = before;
  if (!cursor) {
    const res = await fetch(`${BASE}/maxitem.json`);
    if (!res.ok) throw new Error(`maxitem failed: ${res.status}`);
    cursor = (await res.json()) as number;
  }

  const BATCH = 60;
  const comments: Item[] = [];
  // Most new items are comments, so a few batches is plenty; cap it anyway.
  for (let round = 0; round < 5 && comments.length < PAGE_SIZE && cursor > 0; round++) {
    const ids = Array.from({ length: BATCH }, (_, i) => cursor! - i).filter(
      (id) => id > 0,
    );
    const items = await Promise.all(ids.map(getItem));
    for (const item of items) {
      if (comments.length === PAGE_SIZE) break;
      if (live(item) && item.type === "comment") comments.push(item);
    }
    cursor -= BATCH;
  }

  const last = comments.at(-1);
  return {
    comments,
    next: last ? last.id - 1 : undefined,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}
