import Link from "next/link";
import { Suspense } from "react";
import { getFeedPage, PAGE_SIZE, type Feed, type Item } from "../lib/hn";
import { domain, itemLink, timeAgo, toPositiveInt } from "../lib/format";
import { OgThumb } from "./OgPreview";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function StoryRow({ story, rank, now }: { story: Item; rank: number; now: number }) {
  const host = domain(story.url);
  const isJob = story.type === "job";

  return (
    <li className="flex items-start gap-4 py-3">
      <span className="w-8 shrink-0 text-right font-mono text-sm text-zinc-400">
        {rank}
      </span>
      <div className="min-w-0 flex-1">
        {story.url ? (
          <a
            href={story.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium hover:underline"
          >
            {story.title}
          </a>
        ) : (
          // Ask HN / text posts have no URL: open them locally.
          <Link href={itemLink(story.id)} className="font-medium hover:underline">
            {story.title}
          </Link>
        )}
        {host && <span className="ml-2 text-sm text-zinc-500">({host})</span>}
        <div className="mt-1 text-sm text-zinc-500">
          {isJob ? (
            timeAgo(story.time, now)
          ) : (
            <>
              {story.score ?? 0} points by {story.by} · {timeAgo(story.time, now)} ·{" "}
              <Link href={itemLink(story.id)} className="hover:underline">
                {story.descendants ?? 0} comments
              </Link>
            </>
          )}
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

function Pager({ path, page, totalPages }: { path: string; page: number; totalPages: number }) {
  const href = (p: number) => (p === 1 ? path : `${path}?p=${p}`);
  const link = "rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-900";

  return (
    <nav className="mt-6 flex items-center gap-1 text-sm">
      {page > 1 && (
        <Link href={href(page - 1)} className={link}>
          ← Prev
        </Link>
      )}
      {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
        <Link
          key={p}
          href={href(p)}
          aria-current={p === page ? "page" : undefined}
          className={
            p === page
              ? "rounded bg-orange-500 px-2 py-1 font-semibold text-black"
              : link
          }
        >
          {p}
        </Link>
      ))}
      {page < totalPages && (
        <Link href={href(page + 1)} className={link}>
          More →
        </Link>
      )}
    </nav>
  );
}

async function StoryList({
  feed,
  path,
  searchParams,
}: {
  feed: Feed;
  path: string;
  searchParams: SearchParams;
}) {
  const page = toPositiveInt((await searchParams).p) ?? 1;
  const { stories, totalPages, fetchedAt } = await getFeedPage(feed, page);

  if (stories.length === 0) {
    return (
      <>
        <p className="text-zinc-500">No stories on this page.</p>
        <Pager path={path} page={page} totalPages={totalPages} />
      </>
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
      <Pager path={path} page={page} totalPages={totalPages} />
    </>
  );
}

export default function FeedPage(props: {
  title: string;
  feed: Feed;
  path: string;
  searchParams: SearchParams;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">{props.title}</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <StoryList feed={props.feed} path={props.path} searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
