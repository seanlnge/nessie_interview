import type pg from "pg";
import type { Config } from "./config";
import * as db from "./db";
import { FEEDS, fetchAll, HnClient, type FeedName, type HnItem } from "./hn";

const FIRST_RUN_BACKFILL = 1000;
const BATCH_PER_WORKER = 8;

export interface RunSummary {
  at: string;
  itemsFetched: number;
  usersFetched: number;
  queueRemaining: number;
  ms: number;
  updatedItems: number;
  newIdsEnqueued: number;
  maxItem: number;
  fetchErrors: number;
  missing: number;
}

export type RunResult = RunSummary | { skipped: true; reason: string };

// One client for the whole run because the advisory lock is per-session.
export async function runPoll(config: Config): Promise<RunResult> {
  const p = await db.getPool(config.databaseUrl);
  const client = await p.connect();
  let broken: Error | undefined;
  try {
    if (!(await db.tryRunLock(client))) {
      return { skipped: true, reason: "another poll run holds the lock" };
    }
    try {
      return await pollWithClient(config, client);
    } finally {
      await db.releaseRunLock(client);
    }
  } catch (err) {
    broken = err instanceof Error ? err : new Error(String(err));
    throw err;
  } finally {
    // Destroying the connection on failure guarantees the lock is dropped.
    client.release(broken);
  }
}

async function pollWithClient(config: Config, client: pg.PoolClient): Promise<RunSummary> {
  const started = Date.now();
  const deadline = started + config.runBudgetMs;
  const outOfTime = () => Date.now() >= deadline;
  const hn = new HnClient(config.hnBase);

  const stats = { itemsFetched: 0, usersFetched: 0, fetchErrors: 0, missing: 0 };

  const feedNames = Object.keys(FEEDS) as FeedName[];
  const [updates, maxItem, ...feedLists] = await Promise.all([
    hn.updates(),
    hn.maxItem(),
    ...feedNames.map((f) => hn.feed(f)),
  ]);

  const lastMax = await db.getState<number>(client, "last_max_item");
  const from = lastMax === undefined ? Math.max(1, maxItem - FIRST_RUN_BACKFILL + 1) : lastMax + 1;
  const newIdsEnqueued = await db.withTransaction(client, async (c) => {
    const n = await db.enqueueRange(c, from, maxItem);
    await db.setState(c, "last_max_item", Math.max(maxItem, lastMax ?? 0));
    return n;
  });

  for (let i = 0; i < feedNames.length; i++) {
    await db.replaceFeed(client, feedNames[i]!, feedLists[i]!);
  }
  await db.enqueueMissing(client, feedLists.flat());

  const attempted = new Set<number>();
  async function fetchAndSave(ids: number[]): Promise<void> {
    ids.forEach((id) => attempted.add(id));
    const results = await fetchAll(ids, config.fetchConcurrency, (id) => hn.item(id), outOfTime);
    const items: HnItem[] = [];
    const resolved: number[] = [];
    for (const r of results) {
      if (!r.ok) {
        stats.fetchErrors++;
        console.warn(JSON.stringify({ msg: "item fetch failed", id: r.key, error: String(r.error) }));
        continue;
      }
      resolved.push(r.key);
      if (r.value) items.push(r.value);
      else stats.missing++;
    }
    await db.saveItems(client, items, resolved);
    stats.itemsFetched += items.length;
  }

  const updatedItems = [...new Set(updates.items)];
  await fetchAndSave(updatedItems);

  // Users before the open-ended queue drain so the budget can't starve them.
  const userResults = await fetchAll(updates.profiles, config.fetchConcurrency, (u) => hn.user(u), outOfTime);
  const users = [];
  for (const r of userResults) {
    if (!r.ok) {
      stats.fetchErrors++;
      console.warn(JSON.stringify({ msg: "user fetch failed", id: r.key, error: String(r.error) }));
    } else if (r.value) {
      users.push(r.value);
    }
  }
  await db.saveUsers(client, users);
  stats.usersFetched = users.length;

  const batchSize = config.fetchConcurrency * BATCH_PER_WORKER;
  while (!outOfTime()) {
    const ids = await db.nextQueueBatch(client, batchSize, [...attempted]);
    if (ids.length === 0) break;
    await fetchAndSave(ids);
  }

  const queueRemaining = await db.queueSize(client);
  const summary: RunSummary = {
    at: new Date(started).toISOString(),
    itemsFetched: stats.itemsFetched,
    usersFetched: stats.usersFetched,
    queueRemaining,
    ms: Date.now() - started,
    updatedItems: updatedItems.length,
    newIdsEnqueued,
    maxItem,
    fetchErrors: stats.fetchErrors,
    missing: stats.missing,
  };
  await db.setState(client, "last_run", {
    at: summary.at,
    itemsFetched: summary.itemsFetched,
    usersFetched: summary.usersFetched,
    queueRemaining: summary.queueRemaining,
    ms: summary.ms,
  });
  return summary;
}

