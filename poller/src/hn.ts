export interface HnItem {
  id: number;
  type?: string;
  by?: string;
  time?: number;
  title?: string;
  url?: string;
  text?: string;
  score?: number;
  descendants?: number;
  parent?: number;
  poll?: number;
  kids?: number[];
  parts?: number[];
  deleted?: boolean;
  dead?: boolean;
}

export interface HnUser {
  id: string;
  created?: number;
  karma?: number;
  about?: string;
  submitted?: number[];
}

export interface HnUpdates {
  items: number[];
  profiles: string[];
}

export const FEEDS = {
  top: "topstories",
  new: "newstories",
  best: "beststories",
  ask: "askstories",
  show: "showstories",
  job: "jobstories",
} as const;
export type FeedName = keyof typeof FEEDS;

const REQUEST_TIMEOUT_MS = 10_000;

export class HnClient {
  constructor(private readonly base: string) {}

  async get<T>(path: string): Promise<T | null> {
    const res = await fetch(`${this.base}/${path}.json`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HN ${path}: HTTP ${res.status}`);
    return (await res.json()) as T | null;
  }

  async getRequired<T>(path: string): Promise<T> {
    const v = await this.get<T>(path);
    if (v === null) throw new Error(`HN ${path}: unexpected null`);
    return v;
  }

  updates(): Promise<HnUpdates> {
    return this.getRequired<HnUpdates>("updates");
  }
  maxItem(): Promise<number> {
    return this.getRequired<number>("maxitem");
  }
  feed(name: FeedName): Promise<number[]> {
    return this.getRequired<number[]>(FEEDS[name]);
  }
  item(id: number): Promise<HnItem | null> {
    return this.get<HnItem>(`item/${id}`);
  }
  user(id: string): Promise<HnUser | null> {
    return this.get<HnUser>(`user/${encodeURIComponent(id)}`);
  }
}

export type FetchResult<K, V> =
  | { key: K; ok: true; value: V | null }
  | { key: K; ok: false; error: unknown };

// Keys not started before shouldStop() is true are omitted from the result.
export async function fetchAll<K, V>(
  keys: readonly K[],
  concurrency: number,
  fn: (key: K) => Promise<V | null>,
  shouldStop: () => boolean = () => false,
): Promise<FetchResult<K, V>[]> {
  const results: FetchResult<K, V>[] = [];
  let next = 0;
  async function worker(): Promise<void> {
    while (next < keys.length && !shouldStop()) {
      const key = keys[next++]!;
      try {
        results.push({ key, ok: true, value: await fn(key) });
      } catch (error) {
        results.push({ key, ok: false, error });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, worker));
  return results;
}
