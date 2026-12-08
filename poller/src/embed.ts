import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import type pg from "pg";

export const EMBED_MODEL_ID = "amazon.titan-embed-text-v2:0";
export const EMBED_DIMENSIONS = 512; // must match items.embedding vector(512)
const MAX_CHARS = 2000;
const MAX_ATTEMPTS = 5;

export interface EmbedRow {
  id: string;
  type: string | null;
  title: string | null;
  url: string | null;
  text: string | null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<p>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    // Keep link targets: HN shortens long hrefs in the visible text.
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>.*?<\/a>/gis, " $1 ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
      const lower = e.toLowerCase();
      if (lower.startsWith("#x")) return safeCodePoint(parseInt(lower.slice(2), 16), m);
      if (lower.startsWith("#")) return safeCodePoint(parseInt(lower.slice(1), 10), m);
      return NAMED_ENTITIES[lower] ?? m;
    })
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function safeCodePoint(n: number, fallback: string): string {
  try {
    return String.fromCodePoint(n);
  } catch {
    return fallback;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Text sent to the model, or "" when there is nothing to embed.
export function embedInput(row: EmbedRow): string {
  const parts: string[] = [];
  if (row.type === "story") {
    if (row.title) parts.push(htmlToText(row.title));
    if (row.url) {
      const host = hostOf(row.url);
      if (host) parts.push(`(${host})`);
    }
  }
  if (row.text) parts.push(htmlToText(row.text));
  return parts.join("\n").trim().slice(0, MAX_CHARS);
}

export class AccessDeniedError extends Error {}

export class Embedder {
  private readonly client: BedrockRuntimeClient;

  constructor(region: string) {
    // SDK-level retries off: we back off ourselves so throttles don't stall past the run budget.
    this.client = new BedrockRuntimeClient({ region, maxAttempts: 1 });
  }

  async embed(text: string, outOfTime: () => boolean): Promise<number[] | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await this.client.send(
          new InvokeModelCommand({
            modelId: EMBED_MODEL_ID,
            contentType: "application/json",
            accept: "application/json",
            body: JSON.stringify({ inputText: text, dimensions: EMBED_DIMENSIONS, normalize: true }),
          }),
        );
        const out = JSON.parse(new TextDecoder().decode(res.body)) as { embedding?: number[] };
        if (!out.embedding || out.embedding.length !== EMBED_DIMENSIONS) {
          throw new Error(`unexpected embedding length ${out.embedding?.length}`);
        }
        return out.embedding;
      } catch (err) {
        const name = (err as { name?: string }).name ?? "";
        if (name === "AccessDeniedException" || name === "UnrecognizedClientException") {
          throw new AccessDeniedError(String(err));
        }
        const retryable =
          name === "ThrottlingException" ||
          name === "ServiceUnavailableException" ||
          name === "ModelNotReadyException" ||
          name === "InternalServerException" ||
          name === "TimeoutError";
        if (!retryable || attempt >= MAX_ATTEMPTS || outOfTime()) throw err;
        const delay = Math.min(4000, 200 * 2 ** (attempt - 1)) * (0.5 + Math.random());
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
}

export function toVectorLiteral(v: readonly number[]): string {
  return `[${v.join(",")}]`;
}

const COLS = "i.id, i.type, i.title, i.url, i.text";
const TODO = "i.embedding IS NULL AND NOT i.deleted AND NOT i.dead";

// Next items to embed, in priority order:
//   1. items by local accounts' HN users (canonical HN ids, so the (by, time) index applies)
//   2. stories currently in any feed, by rank
//   3. newest stories
//   4. newest comments
export async function nextEmbedBatch(
  db: pg.Pool | pg.PoolClient,
  limit: number,
  accountHnIds: readonly string[],
  exclude: ReadonlySet<string>,
): Promise<EmbedRow[]> {
  const ex = [...exclude];
  const out: EmbedRow[] = [];
  const seen = new Set<string>();
  const take = (rows: EmbedRow[]) => {
    for (const r of rows) {
      if (out.length >= limit) break;
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r);
      }
    }
  };
  const tiers: [string, unknown[]][] = [
    [
      `SELECT ${COLS} FROM items i
       WHERE i.by = ANY($2::text[]) AND i.type IN ('story', 'comment') AND ${TODO}
         AND NOT (i.id = ANY($3::bigint[]))
       ORDER BY i.time DESC NULLS LAST LIMIT $1`,
      [accountHnIds],
    ],
    [
      `SELECT ${COLS} FROM (SELECT item_id, min(rank) AS r FROM feeds GROUP BY item_id) f
       JOIN items i ON i.id = f.item_id
       WHERE i.type = 'story' AND ${TODO} AND NOT (i.id = ANY($2::bigint[]))
       ORDER BY f.r LIMIT $1`,
      [],
    ],
    [
      `SELECT ${COLS} FROM items i
       WHERE i.type = 'story' AND ${TODO} AND NOT (i.id = ANY($2::bigint[]))
       ORDER BY i.id DESC LIMIT $1`,
      [],
    ],
    [
      `SELECT ${COLS} FROM items i
       WHERE i.type = 'comment' AND ${TODO} AND NOT (i.id = ANY($2::bigint[]))
       ORDER BY i.id DESC LIMIT $1`,
      [],
    ],
  ];
  for (const [sql, extra] of tiers) {
    if (out.length >= limit) break;
    if (sql.includes("$3") && accountHnIds.length === 0) continue;
    const params = [limit - out.length, ...extra, [...ex, ...seen]];
    const { rows } = await db.query<EmbedRow>(sql, params);
    take(rows);
  }
  return out;
}

export async function saveEmbeddings(
  db: pg.Pool | pg.PoolClient,
  rows: readonly { id: string; embedding: readonly number[] }[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.query(
    `UPDATE items SET embedding = v.e::vector
     FROM unnest($1::bigint[], $2::text[]) AS v(id, e)
     WHERE items.id = v.id`,
    [rows.map((r) => r.id), rows.map((r) => toVectorLiteral(r.embedding))],
  );
}

export interface EmbedStats {
  embedded: number;
  embedErrors: number;
  embedSkipped: number;
}

// Embeds until outOfTime(), or until there is nothing left and isDone() says no more
// items are coming. Never throws: embedding must not fail the poll.
export async function runEmbedLoop(opts: {
  db: pg.Pool;
  embedder: Embedder;
  concurrency: number;
  accountHnIds: () => readonly string[];
  outOfTime: () => boolean;
  isDone: () => boolean;
}): Promise<EmbedStats> {
  const stats: EmbedStats = { embedded: 0, embedErrors: 0, embedSkipped: 0 };
  const attempted = new Set<string>();
  const batchSize = opts.concurrency * 4;
  try {
    while (!opts.outOfTime()) {
      const batch = await nextEmbedBatch(opts.db, batchSize, opts.accountHnIds(), attempted);
      if (batch.length === 0) {
        if (opts.isDone()) break;
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      batch.forEach((r) => attempted.add(r.id));

      const done: { id: string; embedding: number[] }[] = [];
      let denied: AccessDeniedError | undefined;
      let next = 0;
      const worker = async () => {
        while (next < batch.length && !opts.outOfTime() && !denied) {
          const row = batch[next++]!;
          const input = embedInput(row);
          if (!input) {
            stats.embedSkipped++;
            continue;
          }
          try {
            const v = await opts.embedder.embed(input, opts.outOfTime);
            if (v) done.push({ id: row.id, embedding: v });
          } catch (err) {
            if (err instanceof AccessDeniedError) {
              denied = err;
              return;
            }
            stats.embedErrors++;
            console.warn(JSON.stringify({ msg: "embed failed", id: row.id, error: String(err) }));
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(opts.concurrency, batch.length) }, worker));
      await saveEmbeddings(opts.db, done);
      stats.embedded += done.length;
      if (denied) {
        console.error(JSON.stringify({ msg: "bedrock access denied; embedding disabled this run", error: String(denied) }));
        break;
      }
    }
  } catch (err) {
    stats.embedErrors++;
    console.error(JSON.stringify({ msg: "embed loop failed", error: err instanceof Error ? err.stack : String(err) }));
  }
  return stats;
}
