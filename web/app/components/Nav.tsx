import Link from "next/link";
import { Suspense } from "react";
import { ActiveNavLinks, NavLinks } from "./NavLinks";
import { UserMenu, UserMenuFallback } from "./UserMenu";

export default function Nav() {
  return (
    <header className="bg-orange-500 text-black">
      <nav className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 px-6 py-2 text-sm">
        <Link href="/" className="mr-2 font-bold">
          Hacker News
        </Link>
        <Suspense fallback={<NavLinks />}>
          <ActiveNavLinks />
        </Suspense>
        {/* Session cookie is request data: keep it in its own boundary so the
            rest of the nav (and layout) stays in the static shell. */}
        <div className="ml-auto flex items-center">
          <Suspense fallback={<UserMenuFallback />}>
            <UserMenu />
          </Suspense>
        </div>
      </nav>
    </header>
  );
}
