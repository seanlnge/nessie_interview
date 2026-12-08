import Link from "next/link";
import { Suspense } from "react";
import { ActiveNavLinks, NavLinks } from "./NavLinks";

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
      </nav>
    </header>
  );
}
