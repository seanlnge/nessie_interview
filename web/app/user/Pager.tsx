import Link from "next/link";

// Prev / current / More pager for the per-user lists (/submitted, /threads),
// which don't know their total page count.
export function UserPager({ path, id, page, hasMore }: { path: string; id: string; page: number; hasMore: boolean }) {
  if (page === 1 && !hasMore) return null;
  const href = (p: number) =>
    `${path}?id=${encodeURIComponent(id)}${p === 1 ? "" : `&p=${p}`}`;
  const link = "rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-900";
  return (
    <nav className="mt-6 flex items-center gap-1 text-sm">
      {page > 1 && (
        <Link href={href(page - 1)} className={link}>
          ← Prev
        </Link>
      )}
      <span className="rounded bg-orange-500 px-2 py-1 font-semibold text-black">{page}</span>
      {hasMore && (
        <Link href={href(page + 1)} className={link}>
          More →
        </Link>
      )}
    </nav>
  );
}

export const userLink = (id: string) => `/user?id=${encodeURIComponent(id)}`;
