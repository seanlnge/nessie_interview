import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import type pg from "pg";

// Titan Text Embeddings V2 on Bedrock: one text per request, 60 requests/min
// on-demand, so requests are serial and paced to ~1/s.
export const EMBED_MODEL_ID = "amazon.titan-embed-text-v2:0";
export const EMBED_DIMENSIONS = 1024; // must match items.embedding vector(1024)
export const EMBED_BATCH = 20;
const MIN_REQUEST_GAP_MS = 1050;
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

  private lastRequest = 0;

  // One vector (or null on failure) per text, in order.
  async embedBatch(texts: string[], outOfTime: () => boolean): Promise<(number[] | null)[]> {
    const out: (number[] | null)[] = [];
    for (const text of texts) {
      if (outOfTime()) {
        out.push(null);
        continue;
      }
      try {
        out.push(await this.embedOne(text, outOfTime));
      } catch (err) {
        if (err instanceof AccessDeniedError) throw err;
        console.warn(JSON.stringify({ msg: "embed failed", error: String(err) }));
        out.push(null);
      }
    }
    return out;
  }

  private async embedOne(text: string, outOfTime: () => boolean): Promise<number[]> {
    for (let attempt = 1; ; attempt++) {
      const wait = this.lastRequest + MIN_REQUEST_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastRequest = Date.now();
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
        await new Promise((r) => setTimeout(r, 2000 * attempt));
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
//   3. stories from the last 48 hours, newest first (no older backlog)
// Other users' comments are never embedded: /foryou ranks stories only.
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
         AND i.time > extract(epoch FROM now() - interval '48 hours')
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
// items are coming. Requests are paced by the Embedder to the per-minute quota.
// Never throws: embedding must not fail the poll.
export async function runEmbedLoop(opts: {
  db: pg.Pool;
  embedder: Embedder;
  accountHnIds: () => readonly string[];
  outOfTime: () => boolean;
  isDone: () => boolean;
}): Promise<EmbedStats> {
  const stats: EmbedStats = { embedded: 0, embedErrors: 0, embedSkipped: 0 };
  const attempted = new Set<string>();
  try {
    while (!opts.outOfTime()) {
      const batch = await nextEmbedBatch(opts.db, EMBED_BATCH, opts.accountHnIds(), attempted);
      if (batch.length === 0) {
        if (opts.isDone()) break;
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      batch.forEach((r) => attempted.add(r.id));

      const rows = batch.map((r) => ({ id: r.id, input: embedInput(r) })).filter((r) => {
        if (r.input) return true;
        stats.embedSkipped++;
        return false;
      });
      if (rows.length === 0) continue;

      try {
        const vecs = await opts.embedder.embedBatch(rows.map((r) => r.input), opts.outOfTime);
        const ok = rows.flatMap((r, i) => (vecs[i] ? [{ id: r.id, embedding: vecs[i]! }] : []));
        await saveEmbeddings(opts.db, ok);
        stats.embedded += ok.length;
        stats.embedErrors += rows.length - ok.length;
      } catch (err) {
        if (err instanceof AccessDeniedError) {
          console.error(JSON.stringify({ msg: "bedrock access denied; embedding disabled this run", error: String(err) }));
          break;
        }
        stats.embedErrors += rows.length;
        console.warn(JSON.stringify({ msg: "embed batch failed", count: rows.length, error: String(err) }));
      }
    }
  } catch (err) {
    stats.embedErrors++;
    console.error(JSON.stringify({ msg: "embed loop failed", error: err instanceof Error ? err.stack : String(err) }));
  }
  return stats;
}
