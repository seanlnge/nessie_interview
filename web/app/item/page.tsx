import { redirect } from "next/navigation";
import { Suspense } from "react";
import { toPositiveInt } from "../lib/format";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// HN-style /item?id=123 -> /item/123
async function Redirector({ searchParams }: { searchParams: SearchParams }) {
  const id = toPositiveInt((await searchParams).id);
  if (!id) return <p className="text-zinc-500">Bad item id.</p>;
  redirect(`/item/${id}`);
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Redirector searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
