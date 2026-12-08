import type pg from "pg";
import type { Config } from "./config";
import * as db from "./db";
import { Embedder, runEmbedLoop, type EmbedStats } from "./embed";
import { FEEDS, fetchAll, HnClient, type FeedName, type HnItem, type HnUser } from "./hn";

const FIRST_RUN_BACKFILL = 1000;
const BATCH_PER_WORKER = 8;
// Local accounts mirror HN users: keep their recent submissions and comment context stored.
const ACCOUNT_SUBMITTED = 200;
const ACCOUNT_PRIORITY_SUBMITTED = 20;
const ACCOUNT_DIRECT_FETCH_CAP = 2000; // per run; the rest stays queued for the next run
const ANCESTOR_LEVELS_PER_RUN = 10;
const ANCESTORS_PER_LEVEL = 500;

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
  accountUsers: number;
  accountItemsFetched: number;
  embedded: number;
  embedErrors: number;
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

  // Embedding runs concurrently with fetching on its own pool connection (Bedrock and
  // HN are independent bottlenecks). It sees new items as soon as each batch commits.
  let fetchingDone = false;
  let accountHnIds: string[] = [];
  const embedPool = await db.getPool(config.databaseUrl);
  const embedding: Promise<EmbedStats> = runEmbedLoop({
    db: embedPool,
    embedder: new Embedder(config.bedrockRegion),
    concurrency: config.embedConcurrency,
    accountHnIds: () => accountHnIds,
    outOfTime,
    isDone: () => fetchingDone,
  });
  try {
    return await fetchPhase();
  } finally {
    fetchingDone = true;
    await embedding;
  }

  async function fetchPhase(): Promise<RunSummary> {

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
  const usernames = await db.accountUsernames(client);
  const profileNames = [...new Set([...usernames, ...updates.profiles])];
  const userResults = await fetchAll(profileNames, config.fetchConcurrency, (u) => hn.user(u), outOfTime);
  const users: HnUser[] = [];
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

  // Account users (usernames that don't exist on HN yield null and are skipped).
  // HN ids are case-sensitive; match accounts case-insensitively and use the canonical id.
  const wanted = new Set(usernames.map((u) => u.toLowerCase()));
  const accountUsers = users.filter((u) => wanted.has(u.id.toLowerCase()));
  accountHnIds = accountUsers.map((u) => u.id);
  const itemsBeforeAccounts = stats.itemsFetched;
  {
    // Newest 20 of every account first (they drive the "for you" vector), then the rest of the 200.
    const subs = accountUsers.map((u) => u.submitted ?? []);
    const ordered = [
      ...subs.flatMap((s) => s.slice(0, ACCOUNT_PRIORITY_SUBMITTED)),
      ...subs.flatMap((s) => s.slice(ACCOUNT_PRIORITY_SUBMITTED, ACCOUNT_SUBMITTED)),
    ];
    const missing = await db.missingItems(client, ordered);
    // Enqueue everything so failures and overflow are retried; fetch directly so the
    // generic queue order (feeds, then newest ids) can't starve old submissions.
    await db.enqueueMissing(client, missing);
    const direct = missing.filter((id) => !attempted.has(id)).slice(0, ACCOUNT_DIRECT_FETCH_CAP);
    for (let i = 0; i < direct.length && !outOfTime(); i += 500) {
      await fetchAndSave(direct.slice(i, i + 500));
    }
    // Walk up account users' comment chains so the root story ("on: <title>") is stored.
    for (let level = 0; level < ANCESTOR_LEVELS_PER_RUN && !outOfTime(); level++) {
      const parents = (await db.missingAncestors(client, accountHnIds, ANCESTORS_PER_LEVEL)).filter(
        (id) => !attempted.has(id),
      );
      if (parents.length === 0) break;
      await db.enqueueMissing(client, parents);
      await fetchAndSave(parents);
    }
  }
  const accountItemsFetched = stats.itemsFetched - itemsBeforeAccounts;

  const batchSize = config.fetchConcurrency * BATCH_PER_WORKER;
  while (!outOfTime()) {
    const ids = await db.nextQueueBatch(client, batchSize, [...attempted]);
    if (ids.length === 0) break;
    await fetchAndSave(ids);
  }

  // Fetching is over; give the embed loop the remaining budget to finish.
  fetchingDone = true;
  const embedStats = await embedding;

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
    accountUsers: accountUsers.length,
    accountItemsFetched,
    embedded: embedStats.embedded,
    embedErrors: embedStats.embedErrors,
  };
  await db.setState(client, "last_run", {
    at: summary.at,
    itemsFetched: summary.itemsFetched,
    usersFetched: summary.usersFetched,
    queueRemaining: summary.queueRemaining,
    ms: summary.ms,
    embedded: summary.embedded,
  });
  return summary;
  }
}

