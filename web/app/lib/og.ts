import { cacheLife } from "next/cache";

export type OgData = {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  favicon?: string;
};

// Many sites (news, paywalled, bot-protected) only serve full OG tags to known
// link-preview crawlers, so identify as Facebook's scraper, which is widely allowlisted.
const USER_AGENT = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const TIMEOUT_MS = 4000;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 5;
const MAX_DESCRIPTION = 300;

/** Fetches and parses OpenGraph metadata for a URL. Never throws; null on failure. */
export async function getOpenGraph(url: string): Promise<OgData | null> {
  "use cache";
  const data = await fetchOpenGraph(url).catch(() => null);
  // OG data rarely changes; failures are retried sooner in case they were transient.
  if (data) cacheLife("days");
  else cacheLife("minutes");
  return data;
}

// --- Fetching -------------------------------------------------------------

function isPublicHttpUrl(u: URL): boolean {
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || u.username || u.password) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (/\.(local|internal|lan|home|corp|intranet)$/.test(host)) return false;
  if (!host.includes(".") && !host.includes(":")) return false; // bare intranet names

  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  } else if (/^\d+$/.test(host) || /^0x/i.test(host)) {
    return false; // decimal/hex IPv4 shorthands
  }

  if (host.includes(":")) {
    if (host === "::" || host === "::1") return false;
    if (/^f[cd]/.test(host) || /^fe[89ab]/.test(host)) return false; // ULA, link-local
    if (host.startsWith("::ffff:")) return false; // IPv4-mapped
  }
  return true;
}

/** Follows redirects manually so every hop passes the SSRF guard. */
async function fetchHtml(
  start: string,
  signal: AbortSignal,
): Promise<{ res: Response; finalUrl: string } | null> {
  let current = new URL(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isPublicHttpUrl(current)) return null;
    const res = await fetch(current, {
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {});
      current = new URL(location, current);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return { res, finalUrl: current.href };
  }
  return null;
}

/** Reads up to MAX_BYTES of the body, stopping early once </head> has been seen. */
async function readHead(res: Response): Promise<string> {
  const charset = res.headers.get("content-type")?.match(/charset=["']?([\w-]+)/i)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset || "utf-8");
  } catch {
    decoder = new TextDecoder("utf-8");
  }

  const reader = res.body?.getReader();
  if (!reader) return "";
  let html = "";
  let bytes = 0;
  try {
    while (bytes < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      const from = Math.max(0, html.length - 16);
      html += decoder.decode(value, { stream: true });
      if (/<\/head\s*>/i.test(html.slice(from))) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return html;
}

async function fetchOpenGraph(url: string): Promise<OgData | null> {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (!isPublicHttpUrl(target)) return null;

  const fetched = await fetchHtml(target.href, AbortSignal.timeout(TIMEOUT_MS));
  if (!fetched) return null;
  const { res, finalUrl } = fetched;
  const type = res.headers.get("content-type") ?? "";
  if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
    await res.body?.cancel().catch(() => {});
    return null;
  }

  const html = await readHead(res);
  return parseOpenGraph(html, url, finalUrl);
}

// --- Parsing --------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", middot: "·", bull: "•", copy: "©", reg: "®", trade: "™",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m;
  });
}

const clean = (s: string | undefined) => {
  const out = s ? decodeEntities(s).replace(/\s+/g, " ").trim() : "";
  return out || undefined;
};

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  // Skip the tag name itself.
  const body = tag.replace(/^<\s*[a-z]+/i, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(re)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

function resolveHttp(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href, base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function truncate(s: string | undefined, max: number) {
  if (!s || s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
}

function parseOpenGraph(html: string, url: string, finalUrl: string): OgData | null {
  // Only look at the head when we have it; avoids picking up tags from body content.
  const headEnd = html.search(/<\/head\s*>/i);
  const head = (headEnd >= 0 ? html.slice(0, headEnd) : html).replace(/<!--[\s\S]*?-->/g, "");

  const meta = new Map<string, string>();
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = parseAttrs(tag);
    const key = (a.property || a.name || a.itemprop)?.toLowerCase();
    const content = a.content;
    if (key && content != null && !meta.has(key)) meta.set(key, content);
  }

  let icon: string | undefined;
  let touchIcon: string | undefined;
  for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = parseAttrs(tag);
    const rel = (a.rel ?? "").toLowerCase().split(/\s+/);
    if (!a.href) continue;
    if (rel.includes("icon") && !icon) icon = a.href;
    else if (rel.includes("apple-touch-icon") && !touchIcon) touchIcon = a.href;
  }

  const titleTag = head.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
  const get = (...keys: string[]) => {
    for (const k of keys) {
      const v = clean(meta.get(k));
      if (v) return v;
    }
    return undefined;
  };

  const origin = new URL(finalUrl).origin;
  const title = get("og:title", "twitter:title") ?? clean(titleTag);
  const image = resolveHttp(
    get("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"),
    finalUrl,
  );
  if (!title && !image) return null;

  return {
    url,
    title,
    description: truncate(get("og:description", "twitter:description", "description"), MAX_DESCRIPTION),
    image,
    siteName: get("og:site_name", "application-name"),
    favicon: resolveHttp(icon ?? touchIcon, finalUrl) ?? `${origin}/favicon.ico`,
  };
}
