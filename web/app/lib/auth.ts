import "server-only";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { getPool, query } from "./db";

/**
 * Username/password auth backed by the `accounts` and `sessions` tables.
 *
 * Reading the session (`getCurrentUser`) works anywhere on the server,
 * including Server Components. `signup`, `login` and `logout` set or delete
 * the session cookie, which Next.js only allows in Server Functions (Server
 * Actions) and Route Handlers; calling them during Server Component rendering
 * throws.
 */

export type SessionUser = { id: number; username: string };

type AuthResult = { ok: true; user: SessionUser } | { ok: false; error: string };

const SESSION_COOKIE = "session";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const BCRYPT_ROUNDS = 12;
// Hacker News username rules: accounts mirror real HN users.
const USERNAME_RE = /^[a-zA-Z0-9_-]{2,15}$/;
const INVALID_LOGIN = "Invalid username or password";

// Identical to the accounts/sessions section of db/schema.sql. The poller
// applies schema.sql on cold start, but this lets auth work before the poller
// is redeployed against a database that predates these tables.
const AUTH_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS accounts (
  id            BIGSERIAL PRIMARY KEY,
  username      TEXT NOT NULL,
  salt          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_username_lower_idx ON accounts (lower(username));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account_id_idx ON sessions (account_id);
`;

const g = globalThis as typeof globalThis & { __authSchemaReady?: Promise<void> };

function ensureAuthSchema(): Promise<void> {
  if (!g.__authSchemaReady) {
    const p = getPool()
      .query(AUTH_SCHEMA_SQL)
      .then(
        () => undefined,
        (err: { code?: string }) => {
          // Two processes racing on CREATE ... IF NOT EXISTS can hit a
          // duplicate-object error; the objects exist either way.
          if (err?.code === "23505" || err?.code === "42P07" || err?.code === "42710") return;
          throw err;
        },
      );
    // Retry on the next call if it failed (e.g. DB briefly unreachable).
    p.catch(() => {
      if (g.__authSchemaReady === p) g.__authSchemaReady = undefined;
    });
    g.__authSchemaReady = p;
  }
  return g.__authSchemaReady;
}

function sha256Hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

// Hash compared against for unknown usernames so the response time doesn't
// reveal whether an account exists.
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash("dummy-password-for-timing", BCRYPT_ROUNDS);
  return dummyHash;
}

async function createSession(accountId: number): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await query(
    "INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)",
    [sha256Hex(token), accountId, expiresAt],
  );
  // Opportunistic cleanup of this account's expired sessions.
  await query("DELETE FROM sessions WHERE account_id = $1 AND expires_at <= now()", [accountId]);

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

/** Creates an account and logs it in. Server Action / Route Handler only. */
export async function signup(username: string, password: string): Promise<AuthResult> {
  username = username.trim();
  if (!USERNAME_RE.test(username)) {
    return { ok: false, error: "Username must be your Hacker News username (2-15 characters: letters, numbers, _ or -)" };
  }
  const pwBytes = Buffer.byteLength(password, "utf8");
  if (pwBytes < 8) return { ok: false, error: "Password must be at least 8 characters" };
  if (pwBytes > 72) return { ok: false, error: "Password must be at most 72 bytes" };

  await ensureAuthSchema();
  const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
  const passwordHash = await bcrypt.hash(password, salt);

  let user: SessionUser;
  try {
    const rows = await query<SessionUser>(
      "INSERT INTO accounts (username, salt, password_hash) VALUES ($1, $2, $3) RETURNING id, username",
      [username, salt, passwordHash],
    );
    user = rows[0]!;
  } catch (err) {
    if ((err as { code?: string })?.code === "23505") {
      return { ok: false, error: "Username is taken" };
    }
    throw err;
  }

  await createSession(user.id);
  return { ok: true, user };
}

/** Verifies credentials and logs in. Server Action / Route Handler only. */
export async function login(username: string, password: string): Promise<AuthResult> {
  username = username.trim();
  await ensureAuthSchema();
  const rows =
    USERNAME_RE.test(username) && Buffer.byteLength(password, "utf8") <= 72
      ? await query<SessionUser & { password_hash: string }>(
          "SELECT id, username, password_hash FROM accounts WHERE lower(username) = lower($1)",
          [username],
        )
      : [];
  const account = rows[0];

  if (!account) {
    await bcrypt.compare(password, await getDummyHash());
    return { ok: false, error: INVALID_LOGIN };
  }
  if (!(await bcrypt.compare(password, account.password_hash))) {
    return { ok: false, error: INVALID_LOGIN };
  }

  await createSession(account.id);
  return { ok: true, user: { id: account.id, username: account.username } };
}

/** Deletes the current session and clears the cookie. Server Action / Route Handler only. */
export async function logout(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    await ensureAuthSchema();
    await query("DELETE FROM sessions WHERE token_hash = $1", [sha256Hex(token)]);
  }
  cookieStore.delete(SESSION_COOKIE);
}

/** Returns the logged-in user, or null. Safe to call from Server Components. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  await ensureAuthSchema();
  const rows = await query<SessionUser>(
    `SELECT a.id, a.username
       FROM sessions s
       JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256Hex(token)],
  );
  return rows[0] ?? null;
}
