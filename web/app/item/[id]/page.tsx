import Link from "next/link";
import { Suspense } from "react";
import { getItemTree, type ItemNode } from "../../lib/hn";
import { domain, timeAgo } from "../../lib/format";
import { OgCard } from "../../components/OgPreview";

const html = "break-words leading-6 [&_a]:underline [&_p]:mt-2 [&_pre]:overflow-x-auto [&_pre]:text-xs";

function countAll(nodes: ItemNode[]): number {
  return nodes.reduce((n, c) => n + 1 + countAll(c.children), 0);
}

function Comment({ node, now }: { node: ItemNode; now: number }) {
  const replies = countAll(node.children);
  return (
    <li className="mt-4">
      {/* Native <details> gives collapse/expand without client JS. */}
      <details open className="group">
        <summary className="cursor-pointer list-none text-sm text-zinc-500 select-none">
          <span className="font-medium text-zinc-700 dark:text-zinc-300">{node.by ?? "[deleted]"}</span>{" "}
          <Link href={`/item/${node.id}`} className="hover:underline">
            {timeAgo(node.time, now)}
          </Link>{" "}
          <span className="group-open:hidden">[+{replies + 1}]</span>
          <span className="hidden group-open:inline">[–]</span>
        </summary>
        {node.dead ? (
          <p className="mt-1 text-sm text-zinc-400 italic">[flagged]</p>
        ) : (
          // HN serves comment text as HTML that it has already sanitized.
          <div className={`mt-1 text-sm ${html}`} dangerouslySetInnerHTML={{ __html: node.text ?? "" }} />
        )}
        {node.children.length > 0 && (
          <ul className="ml-2 border-l border-zinc-200 pl-4 dark:border-zinc-800">
            {node.children.map((c) => (
              <Comment key={c.id} node={c} now={now} />
            ))}
          </ul>
        )}
      </details>
    </li>
  );
}

async function ItemView({ params }: { params: PageProps<"/item/[id]">["params"] }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return <p className="text-zinc-500">Bad item id.</p>;

  const { tree, fetchedAt } = await getItemTree(id);
  if (!tree) return <p className="text-zinc-500">Item not found.</p>;

  const host = domain(tree.url);
  const isComment = tree.type === "comment";

  return (
    <>
      {isComment ? (
        <div className="text-sm text-zinc-500">
          {tree.by} · {timeAgo(tree.time, fetchedAt)}
          {tree.parent && (
            <>
              {" · "}
              <Link href={`/item/${tree.parent}`} className="hover:underline">
                parent
              </Link>
            </>
          )}
          <div
            className={`mt-2 text-base text-zinc-900 dark:text-zinc-100 ${html}`}
            dangerouslySetInnerHTML={{ __html: tree.text ?? "" }}
          />
        </div>
      ) : (
        <div>
          {tree.url && (
            <div className="mb-4">
              <OgCard url={tree.url} />
            </div>
          )}
          <h1 className="text-xl font-semibold">
            {tree.url ? (
              <a href={tree.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {tree.title}
              </a>
            ) : (
              tree.title
            )}
            {host && <span className="ml-2 text-sm font-normal text-zinc-500">({host})</span>}
          </h1>
          <div className="mt-1 text-sm text-zinc-500">
            {tree.type !== "job" && <>{tree.score ?? 0} points by {tree.by} · </>}
            {timeAgo(tree.time, fetchedAt)}
            {tree.type !== "job" && <> · {tree.descendants ?? 0} comments</>}
          </div>
          {tree.text && <div className={`mt-4 text-sm ${html}`} dangerouslySetInnerHTML={{ __html: tree.text }} />}
        </div>
      )}

      <ul className="mt-4">
        {tree.children.map((c) => (
          <Comment key={c.id} node={c} now={fetchedAt} />
        ))}
      </ul>
      {tree.children.length === 0 && !isComment && tree.type !== "job" && (
        <p className="mt-6 text-sm text-zinc-500">No comments yet.</p>
      )}
    </>
  );
}

export default function Page({ params }: PageProps<"/item/[id]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <ItemView params={params} />
      </Suspense>
    </main>
  );
}
