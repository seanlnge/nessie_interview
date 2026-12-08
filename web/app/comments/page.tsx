import Link from "next/link";
import { Suspense } from "react";
import { getRecentComments } from "../lib/hn";
import { itemLink, timeAgo, toPositiveInt } from "../lib/format";

async function CommentList({ searchParams }: { searchParams: PageProps<"/comments">["searchParams"] }) {
  const before = toPositiveInt((await searchParams).next);
  const { comments, next, fetchedAt } = await getRecentComments(before);

  if (comments.length === 0) {
    return <p className="text-zinc-500">No comments found.</p>;
  }

  return (
    <>
      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {comments.map((c) => (
          <li key={c.id} className="py-3">
            <div className="mb-1 text-sm text-zinc-500">
              {c.by} · {timeAgo(c.time, fetchedAt)} ·{" "}
              <Link href={itemLink(c.id)} className="hover:underline">
                link
              </Link>
              {c.parent && (
                <>
                  {" · "}
                  <Link href={itemLink(c.parent)} className="hover:underline">
                    parent
                  </Link>
                </>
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
      <nav className="mt-6 flex gap-1 text-sm">
        {before && (
          <Link href="/comments" className="rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            ← Newest
          </Link>
        )}
        {next && (
          <Link href={`/comments?next=${next}`} className="rounded px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            More →
          </Link>
        )}
      </nav>
    </>
  );
}

export default function Page({ searchParams }: PageProps<"/comments">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">New Comments</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <CommentList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
