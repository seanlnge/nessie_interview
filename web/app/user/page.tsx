import Link from "next/link";
import { Suspense } from "react";
import { timeAgo } from "../lib/format";
import { getProfile, toUserId } from "../lib/profile";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const html = "break-words leading-6 [&_a]:underline [&_p]:mt-2 [&_pre]:overflow-x-auto [&_pre]:text-xs";

// Reads searchParams (request data), so it renders inside <Suspense>; the
// profile query itself is cached per id in getProfile.
async function ProfileView({ searchParams }: { searchParams: SearchParams }) {
  const id = toUserId((await searchParams).id);
  if (!id) return <p className="text-zinc-500">No such user.</p>;

  const { user, fetchedAt } = await getProfile(id);
  if (!user) {
    return (
      <p className="text-zinc-500">
        No such user (yet) — profiles sync within a minute or two of signing up.
      </p>
    );
  }

  const q = encodeURIComponent(user.id);
  const label = "w-20 shrink-0 text-zinc-500";
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex gap-4">
        <dt className={label}>user:</dt>
        <dd className="font-semibold">{user.id}</dd>
      </div>
      {user.created != null && (
        <div className="flex gap-4">
          <dt className={label}>created:</dt>
          <dd>
            {new Date(user.created * 1000).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
              timeZone: "UTC",
            })}{" "}
            <span className="text-zinc-500">({timeAgo(user.created, fetchedAt)})</span>
          </dd>
        </div>
      )}
      <div className="flex gap-4">
        <dt className={label}>karma:</dt>
        <dd>{user.karma ?? 0}</dd>
      </div>
      {user.about && (
        <div className="flex gap-4">
          <dt className={label}>about:</dt>
          {/* HN serves `about` as HTML that it has already sanitized. */}
          <dd className={`min-w-0 ${html}`} dangerouslySetInnerHTML={{ __html: user.about }} />
        </div>
      )}
      <div className="flex gap-4">
        <dt className={label} />
        <dd className="flex flex-col gap-1">
          <Link href={`/submitted?id=${q}`} className="underline">
            submissions
          </Link>
          <Link href={`/threads?id=${q}`} className="underline">
            comments
          </Link>
        </dd>
      </div>
    </dl>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">Profile</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <ProfileView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
