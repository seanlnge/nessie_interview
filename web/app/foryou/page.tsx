import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { OgThumb } from "../components/OgPreview";
import { getCurrentUser } from "../lib/auth";
import { domain, itemLink, timeAgo, toPositiveInt } from "../lib/format";
import { getForYouPage, MAX_PAGES } from "../lib/foryou";
import { PAGE_SIZE, type Item } from "../lib/hn";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PATH = "/foryou";

// Same markup as FeedPage's StoryRow (not exported from there).
function StoryRow({ story, rank, now }: { story: Item; rank: number; now: number }) {
  const host = domain(story.url);
  return (
    <li className="flex items-start gap-4 py-3">
      <span className="w-8 shrink-0 text-right font-mono text-sm text-zinc-400">
        {rank}
      </span>
      <div className="min-w-0 flex-1">
        <Link href={itemLink(story.id)} className="font-medium hover:underline">
          {story.title}
        </Link>
        {host && <span className="ml-2 text-sm text-zinc-500">({host})</span>}
        <div className="mt-1 text-sm text-zinc-500">
          {story.score ?? 0} points by {story.by} · {timeAgo(story.time, now)} ·{" "}
          <Link href={itemLink(story.id)} className="hover:underline">
            {story.descendants ?? 0} comments
          </Link>
        </div>
      </div>
      {story.url && (
        <div className="ml-auto shrink-0">
          <OgThumb url={story.url} />
        </div>
      )}
    </li>
  );
}

function Pager({ page, hasMore }: { page: number; hasMore: boolean }) {
  const href = (p: number) => (p === 1 ? PATH : `${PATH}?p=${p}`);
  const link = "rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-900";
  if (page === 1 && !hasMore) return null;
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

// Reads the session cookie and searchParams (request data), so with
// cacheComponents it renders inside <Suspense>. Not cached: per-user.
async function ForYouList({ searchParams }: { searchParams: SearchParams }) {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(PATH)}`);

  const page = Math.min(toPositiveInt((await searchParams).p) ?? 1, MAX_PAGES);
  const { stories, hasMore, fetchedAt } = await getForYouPage(user.username, page);

  if (stories.length === 0) {
    if (page > 1) {
      return (
        <>
          <p className="text-zinc-500">No more recommendations.</p>
          <Pager page={page} hasMore={false} />
        </>
      );
    }
    return (
      <p className="text-zinc-500">
        No history yet for <span className="font-semibold">{user.username}</span> — for-you
        recommendations use your HN posts and comments; check back in a few minutes.
      </p>
    );
  }

  const offset = (page - 1) * PAGE_SIZE;
  return (
    <>
      <ol className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {stories.map((s, i) => (
          <StoryRow key={s.id} story={s} rank={offset + i + 1} now={fetchedAt} />
        ))}
      </ol>
      <Pager page={page} hasMore={hasMore} />
    </>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">For You</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <ForYouList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
