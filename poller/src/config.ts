function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${raw}"`);
  return n;
}

export interface Config {
  databaseUrl: string;
  hnBase: string;
  fetchConcurrency: number;
  runBudgetMs: number;
  embedConcurrency: number;
  bedrockRegion: string;
}

export function loadConfig(): Config {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  return {
    databaseUrl,
    hnBase: (process.env.HN_BASE || "https://hacker-news.firebaseio.com/v0").replace(/\/+$/, ""),
    fetchConcurrency: intEnv("FETCH_CONCURRENCY", 32),
    runBudgetMs: intEnv("RUN_BUDGET_MS", 45_000),
    embedConcurrency: intEnv("EMBED_CONCURRENCY", 16),
    bedrockRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || "us-west-2",
  };
}
