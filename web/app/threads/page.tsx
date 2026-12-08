import Link from "next/link";
import { Suspense } from "react";
import { itemLink, timeAgo, toPositiveInt } from "../lib/format";
import { getThreads, toUserId } from "../lib/profile";
import { UserPager, userLink } from "../user/Pager";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// Reads searchParams (request data), so it renders inside <Suspense>; the
// query is cached per (id, page) in getThreads.
async function Threads({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const id = toUserId(sp.id);
  if (!id) return <p className="text-zinc-500">No such user.</p>;
  const page = toPositiveInt(sp.p) ?? 1;

  const { comments, hasMore, fetchedAt } = await getThreads(id, page);

  if (comments.length === 0) {
    return (
      <>
        <p className="text-zinc-500">{page > 1 ? "No more comments." : "No comments yet."}</p>
        <UserPager path="/threads" id={id} page={page} hasMore={false} />
      </>
    );
  }

  return (
    <>
      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {comments.map((c) => (
          <li key={c.id} className="py-3">
            <div className="mb-1 text-sm text-zinc-500">
              <Link href={userLink(c.by)} className="hover:underline">
                {c.by}
              </Link>{" "}
              ·{" "}
              <Link href={itemLink(c.id)} className="hover:underline">
                {timeAgo(c.time, fetchedAt)}
              </Link>
              {c.storyId ? (
                <>
                  {" · on: "}
                  <Link href={itemLink(c.storyId)} className="hover:underline">
                    {c.storyTitle ?? `item ${c.storyId}`}
                  </Link>
                </>
              ) : (
                c.parent && (
                  <>
                    {" · "}
                    <Link href={itemLink(c.parent)} className="hover:underline">
                      parent
                    </Link>
                  </>
                )
              )}
            </div>
            {/* HN serves comment text as HTML that it has already sanitized. */}
            <div
              className="text-sm leading-6 break-words [&_a]:underline [&_p]:mt-2 [&_pre]:overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: c.text ?? "" }}
            />
          </li>
        ))}
      </ul>
      <UserPager path="/threads" id={id} page={page} hasMore={hasMore} />
    </>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">Comments</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Threads searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
