import Link from "next/link";
import { Suspense } from "react";
import { OgThumb } from "../components/OgPreview";
import { domain, itemLink, timeAgo, toPositiveInt } from "../lib/format";
import { PAGE_SIZE, type Item } from "../lib/hn";
import { getSubmissions, toUserId } from "../lib/profile";
import { UserPager, userLink } from "../user/Pager";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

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
          {story.type === "job" ? (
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

// Reads searchParams (request data), so it renders inside <Suspense>; the
// query is cached per (id, page) in getSubmissions.
async function Submissions({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const id = toUserId(sp.id);
  if (!id) return <p className="text-zinc-500">No such user.</p>;
  const page = toPositiveInt(sp.p) ?? 1;

  const { stories, hasMore, fetchedAt } = await getSubmissions(id, page);

  return (
    <>
      <p className="mb-4 text-sm text-zinc-500">
        by{" "}
        <Link href={userLink(id)} className="font-semibold text-zinc-700 hover:underline dark:text-zinc-300">
          {id}
        </Link>
      </p>
      {stories.length === 0 ? (
        <p className="text-zinc-500">{page > 1 ? "No more submissions." : "No submissions yet."}</p>
      ) : (
        <ol className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {stories.map((s, i) => (
            <StoryRow key={s.id} story={s} rank={(page - 1) * PAGE_SIZE + i + 1} now={fetchedAt} />
          ))}
        </ol>
      )}
      <UserPager path="/submitted" id={id} page={page} hasMore={hasMore} />
    </>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">Submissions</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Submissions searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
