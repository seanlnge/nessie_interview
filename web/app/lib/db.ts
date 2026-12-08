import "server-only";
import { Pool, types } from "pg";

// Parse int8 / int8[] as numbers (HN values fit in 2^53).
type Oid = Parameters<typeof types.setTypeParser>[0];
const INT8 = 20 as Oid;
const INT4_ARRAY = 1007 as Oid;
const INT8_ARRAY = 1016 as Oid;
types.setTypeParser(INT8, (v) => Number.parseInt(v, 10));
types.setTypeParser(INT8_ARRAY, types.getTypeParser(INT4_ARRAY));

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. The app reads Hacker News data from Postgres " +
        "(populated by poller/). For local dev, put it in web/.env.local — get it " +
        "with `./tf.ps1 output -raw database_url` in infra/.",
    );
  }
  return new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // TODO: verify against the RDS CA bundle instead of disabling verification.
    ssl: { rejectUnauthorized: false },
  });
}

// Lazy, and cached on globalThis to survive dev HMR.
const g = globalThis as typeof globalThis & { __hnPgPool?: Pool };

export function getPool(): Pool {
  if (!g.__hnPgPool) {
    const pool = createPool();
    pool.on("error", (err) => console.error("pg pool error", err));
    g.__hnPgPool = pool;
  }
  return g.__hnPgPool;
}

export async function query<T extends object>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await getPool().query<T>(text, params);
  return res.rows;
}
